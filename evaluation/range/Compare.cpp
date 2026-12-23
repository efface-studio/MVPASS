#include "Fixture.h"
#include "Range.hpp"

#include <chrono>
#include <fstream>
#include <iostream>
#include <iomanip>
#include <stdexcept>
#include <string>

using namespace mv;

void checkRange(Pipeline&,File);
void checkTrial();
void stream(std::ostream&,Pipeline&,File,int);
namespace {
using Clock = std::chrono::steady_clock;
struct Bytes {
    std::vector<uint8_t> b;
    Bytes(std::string path) {
        std::ifstream f(path,std::ios::binary|std::ios::ate);
        if (!f || f.tellg() <= 0 || f.tellg() > 32*1024*1024) throw std::runtime_error("asset");
        b.resize(size_t(f.tellg()));
        f.seekg(0);
        if (!f.read(reinterpret_cast<char*>(b.data()),b.size())) throw std::runtime_error("read");
    }
    operator File() const { return File{b.data(),b.size()}; }
};

void compare(std::ostream& output, Pipeline& model, const Bytes& seed, int width, int height, int trials, bool controls) {
    using namespace std;
    vector<uint8_t> pixels(width*height*4);
    Frame frame{pixels.data(),pixels.size(),width,height,4*width};
    auto render = [&](int px,int n,Scene scene) {
        if (!renderRange(seed.b.data(),seed.b.size(),pixels.data(),pixels.size(),width,height,
                         4*width,px,n,scene)) throw runtime_error("render");
    };
    // Reference is fixed once at near range. The still is not evidence of
    // identity across people, poses, or sessions.
    Observation near;
    for (int i = 0; i < 3; ++i) {
        render(225,62+2*i,STANDARD);
        auto candidate = model.inspect(frame,Mode::Enrollment);
        if (candidate.vector && candidate.quality > near.quality) near = candidate;
    }
    if (!near.vector) throw runtime_error(label(near.issue));
    vector<int> sizes = width == 1080 ? vector<int>{50,55,60,75,92,132,200} :
                                       vector<int>{33,37,40,55,92};
    const vector<Scene> scenes = controls ? vector<Scene>{DIM,GLARE,BLUR,TWO,EMPTY,DARK,CLIPPED,OCCLUDED,WALK}
                                           : vector<Scene>{STANDARD};
    if (controls) sizes = {55,132};
    for (int n = -1; n < trials; ++n) for (int px:sizes) for (Scene scene:scenes) {
        render(px,abs(n),scene);
        const auto start = Clock::now();
        auto o = model.inspect(frame);
        double elapsed = chrono::duration<double,milli>(Clock::now()-start).count();
        if (n < 0) continue;
        float sim = o.vector ? cosine(*near.vector,*o.vector) : -1;
        output << width << ',' << height << ',' << px << ',' << n << ',' << o.count << ','
             << label(o.issue) << ',' << elapsed << ',' << scene << ',' << o.face.width << ','
             << o.eyeSpan << ',' << o.face.confidence << ',' << o.quality << ',' << o.passive << ','
             << sim << ',' << o.detectMs << ',' << o.refineMs << ',' << o.padMs << ',' << o.extractMs << '\n';
    }
}

void ablation(std::ostream& output, Pipeline& model, const Bytes& seed, int trials) {
    constexpr int w=1080, h=1920;
    std::vector<uint8_t> pixels(w*h*4);
    Frame frame{pixels.data(),pixels.size(),w,h,4*w};
    output << "px,sample,scene,overview,refined\n";
    for (int n=0; n<trials; ++n) for (int px:{50,55,60,92,132}) {
        for (Scene scene:{STANDARD,BLUR,OCCLUDED,TWO}) {
            if (scene!=STANDARD && px!=55 && px!=132) continue;
            if (!renderRange(seed.b.data(),seed.b.size(),pixels.data(),pixels.size(),w,h,4*w,px,n,scene))
                throw std::runtime_error("render");
            Issue overview;
            auto refined = model.inspect(frame,Mode::Track,&overview);
            if (refined.vector || overview==Issue::Invalid || refined.issue==Issue::Invalid)
                throw std::runtime_error("landmarks");
            output << px << ',' << n << ',' << scene << ',' << label(overview) << ',' << label(refined.issue) << '\n';
        }
    }
}

void measure(std::ostream& output, const std::string& base, const char* encoder,
             const std::string& mode, int count) {
    using namespace std;
    Bytes seed(base+"sample.bgra");
    Pipeline engine(Bytes(base+"yunet.onnx"),Bytes(base+encoder),Bytes(base+"pad.onnx"));
    if (mode == "stream") { stream(output,engine,seed,count); return; }
    if (mode == "ablation") { ablation(output,engine,seed,count); return; }
    if (mode == "checks") {
        checkRange(engine,seed);
        checkTrial();
        output << "Frame, geometry, quality, model and temporal checks passed\n";
        return;
    }
    output << fixed << setprecision(4)
           << "width,height,px,sample,count,reason,ms,scene,box,eyes,confidence,quality,passive,similarity,detect,refine,pad,extract\n";
    compare(output,engine,seed,1080,1920,count,mode=="controls");
    if (mode == "standard") compare(output,engine,seed,720,1280,count,false);
}
} // namespace

#if defined(MVPASS_RANGE_BENCH)
#include "RangeApp.h"
namespace {
// Delivery and cancellation occur between measured frames or trials.
class Lines final : public std::streambuf {
    MVWriteRow writeRow;
    void* user;
    std::string line;
public:
    Lines(MVWriteRow sink, void* context):writeRow(sink),user(context) {}
    int_type overflow(int_type c) override {
        if (traits_type::eq_int_type(c,traits_type::eof())) return traits_type::not_eof(c);
        if (c=='\n') {
            if (!writeRow(user,line.c_str())) return traits_type::eof();
            line.clear();
        } else line.push_back(traits_type::to_char_type(c));
        return c;
    }
};
}
bool measureRange(const char* folder, int stage, MVWriteRow writeRow, void* context) try {
    if (!folder || !writeRow || !context || stage<0 || stage>2) return false;
    Lines sink(writeRow,context);
    std::ostream output(&sink);
    output.exceptions(std::ios::badbit | std::ios::failbit);
    constexpr const char* modes[]{"standard","controls","stream"};
    measure(output,std::string(folder)+"/","face_recognition_sface_2021dec_int8.onnx",
            modes[stage],stage==2 ? 30 : 60);
    return true;
} catch (...) { return false; }
#else
int main(int argc,char** argv) try {
    using namespace std;
    if (argc<3 || argc>4) return 2;
    string base = string(argv[1]) + "/";
    const string mode = argc == 4 ? argv[3] : "standard";
    if (mode != "standard" && mode != "controls" && mode != "checks" &&
        mode != "stream" && mode != "ablation") return 2;
    const string amount = argv[2];
    if (amount.empty() || amount.size()>3 || amount.find_first_not_of("0123456789")!=string::npos)
        return 2;
    const int count = stoi(amount);
    if (count < 1 || count > 180) return 2;
    measure(cout,base,"sface.onnx",mode,count);
    return 0;
} catch(const std::exception& error) {
    std::cerr<<error.what()<<'\n';
    return 1;
}
#endif
