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
void stream(Pipeline&,File,int);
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

void compare(Pipeline& model, const Bytes& seed, int width, int height, int trials, bool controls) {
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
        cout << width << ',' << height << ',' << px << ',' << n << ',' << o.count << ','
             << label(o.issue) << ',' << elapsed << ',' << scene << ',' << o.face.width << ','
             << o.eyeSpan << ',' << o.face.confidence << ',' << o.quality << ',' << o.passive << ','
             << sim << ',' << o.detectMs << ',' << o.refineMs << ',' << o.padMs << ',' << o.extractMs << '\n';
    }
}
} // namespace

int main(int argc,char** argv) try {
    using namespace std;
    if (argc<3 || argc>4) return 2;
    string base = string(argv[1]) + "/";
    const string mode = argc == 4 ? argv[3] : "standard";
    if (mode != "standard" && mode != "controls" && mode != "checks" && mode != "stream") return 2;
    const string amount = argv[2];
    if (amount.empty() || amount.size()>3 || amount.find_first_not_of("0123456789")!=string::npos)
        return 2;
    const int count = stoi(amount);
    if (count < 1 || count > 180) return 2;
    Bytes seed(base+"sample.bgra");
    Pipeline engine(Bytes(base+"yunet.onnx"),Bytes(base+"sface.onnx"),Bytes(base+"pad.onnx"));
    if (mode == "stream") {
        stream(engine,seed,count);
        return 0;
    }
    if (mode == "checks") {
        checkRange(engine,seed);
        checkTrial();
        cout << "Frame, geometry, quality, model and temporal checks passed\n";
        return 0;
    }
    cout << fixed << setprecision(4)
         << "width,height,px,sample,count,reason,ms,scene,box,eyes,confidence,quality,passive,similarity,detect,refine,pad,extract\n";
    compare(engine,seed,1080,1920,count,mode=="controls");
    if (mode == "standard") compare(engine,seed,720,1280,count,false);
    return 0;
} catch(const std::exception& error) {
    std::cerr<<error.what()<<'\n';
    return 1;
}
