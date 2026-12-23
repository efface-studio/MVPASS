#include "Inference.hpp"

namespace mv {
using namespace std;

namespace {
const vector<Output> layout{
    {"cls_8",{1,-1,1}}, {"cls_16",{1,-1,1}}, {"cls_32",{1,-1,1}},
    {"obj_8",{1,-1,1}}, {"obj_16",{1,-1,1}}, {"obj_32",{1,-1,1}},
    {"bbox_8",{1,-1,4}}, {"bbox_16",{1,-1,4}}, {"bbox_32",{1,-1,4}},
    {"kps_8",{1,-1,10}}, {"kps_16",{1,-1,10}}, {"kps_32",{1,-1,10}}};
}

Pipeline::State::State(File finder, File encoder, File classifier)
    : detector(env,finder,"input",-1,layout), detail(env,finder,"input",-1,layout),
      sface(env,encoder,"data",112,{{"fc1",{1,128}}}),
      pad(env,classifier,"actual_input_1",128,{{"output1",{1,2}}}) {}

namespace {

// Integer box decimation at 1920/1280 avoids sampling every third sensor
// pixel. Keep fractional mapping for other formats and the second pass.
void project(Frame f, View view, int w, int h, float* dst) {
    const int plane = w*h;
    const int scale = int(view.step);
    if ((scale == 2 || scale == 3) && view.step == scale &&
        view.left == int(view.left) && view.top == int(view.top)) {
        fill_n(dst,plane*3,0.f);
        int left = max(0,(-int(view.left)+scale-1)/scale);
        int right = min(w,(f.width-int(view.left))/scale);
        int top = max(0,(-int(view.top)+scale-1)/scale);
        int bottom = min(h,(f.height-int(view.top))/scale);
        for (int y=top; y<bottom; ++y) for (int x=left; x<right; ++x) {
            const auto* base = f.bgra + (int(view.top)+y*scale)*f.stride + (int(view.left)+x*scale)*4;
            int b = 0, g = 0, r = 0;
            for (int v=0; v<scale; ++v) for (int u=0; u<scale; ++u) {
                const auto* p = base + v*f.stride + u*4;
                b += p[0]; g += p[1]; r += p[2];
            }
            const int i = y*w+x;
            float inv = 1.f/(scale*scale);
            dst[i] = b*inv; dst[i+plane] = g*inv; dst[i+plane*2] = r*inv;
        }
        return;
    }
    for (int y=0; y<h; ++y) for (int x=0; x<w; ++x) {
        const int i = y*w+x;
        Colour c = sample(f,view.source(float(x),float(y)));
        dst[i] = c.b; dst[i+plane] = c.g; dst[i+2*plane] = c.r;
    }
}
} // namespace

// Decode the three strides in the pinned YuNet 2026may graph in source
// coordinates. Never select just the largest face in a crowded frame.
vector<Face> Pipeline::State::detect(Frame frame, View view, bool crop, bool mirror) {
    // Keep both axes at the same scale. Remove unnecessary letterbox
    // rows/columns, to the next supported multiple of the largest stride.
    auto dimension = [&](int d) { return crop ? 224 : min(640,32*int(ceil(d/(32*view.step)))); };
    const int w=dimension(frame.width), h=dimension(frame.height);
    if (!crop) {
        view.left += (640-w)*.5f*view.step;
        view.top += (640-h)*.5f*view.step;
    }
    auto& network = crop ? detail : detector;
    network.reshape(w,h);
    project(frame,view,w,h,network.input.data());
    if (mirror) {
        for (int y=0; y<3*h; ++y) {
            auto row = network.input.begin()+y*w;
            reverse(row,row+w);
        }
    }
    network.run();
    vector<Face> proposals;
    for (int level=0; level<3; ++level) {
        const int stride = 8 << level;
        const int n = w/stride;
        const auto* cls = network.output(level);
        const auto* obj = network.output(level+3);
        const auto* box = network.output(level+6);
        const auto* marks = network.output(level+9);
        for (int i=0; i<n*(h/stride); ++i) {
            const float score = sqrt(clamp(cls[i],0.f,1.f)*clamp(obj[i],0.f,1.f));
            if (!(score >= .55f)) continue;
            float x = float(i%n), y = float(i/n);
            Face f;
            auto source = [&](float u,float v) {
                return view.source(mirror ? w-1-u : u,v);
            };
            f.centre = source((x+box[4*i])*stride,(y+box[4*i+1])*stride);
            f.width = exp(box[4*i+2])*stride*view.step;
            f.height = exp(box[4*i+3])*stride*view.step;
            if (!inside(frame,f.centre) || !(f.width > 0 && f.height > 0) ||
                f.width > frame.width*2 || f.height > frame.height*2) continue;
            f.confidence = score;
            for (int j=0; j<5; ++j) {
                auto* p = marks+10*i+2*j;
                f.marks[j] = source((x+p[0])*stride,(y+p[1])*stride);
            }
            if (mirror) {
                swap(f.marks[0],f.marks[1]);
                swap(f.marks[3],f.marks[4]);
            }
            proposals.push_back(f);
        }
    }
    sort(proposals.begin(),proposals.end(),[](const Face& a,const Face& b){
        return a.confidence > b.confidence;
    });
    vector<Face> faces;
    for (const auto& candidate:proposals) {
        if (!faces.empty() && overlap(faces.front(),candidate) >= .30f) continue;
        faces.push_back(candidate);
        if (faces.size() == 2) break;
    }
    return faces;
}
} // namespace mv
