#include "Fixture.h"
#include "Image.hpp"
#include <limits>
#include <stdexcept>

namespace {
void require(bool ok, const char* description) {
    if (!ok) throw std::runtime_error(description);
}
}

void checkRange(mv::Pipeline& engine, mv::File seed) {
    using namespace mv;
    constexpr int w = 1080, h = 1920, pitch = w*4+16;
    std::vector<uint8_t> pixels(h*pitch,31);
    const auto* bgra = static_cast<const uint8_t*>(seed.data);
    Frame f{pixels.data(),pixels.size(),w,h,pitch};
    require(engine.inspect({}).issue==Issue::Invalid,"empty frame");
    Frame partial = f;
    --partial.bytes;
    require(!partial.valid() && engine.inspect(partial).issue==Issue::Invalid,"short frame");
    Frame bad = f;
    bad.width = std::numeric_limits<int>::max();
    require(!bad.valid(),"width overflow");
    bad = f;
    bad.stride = -1;
    require(!bad.valid(),"negative stride");
    require(!renderRange(bgra,seed.length-1,pixels.data(),f.bytes,w,h,pitch,55,0,STANDARD),"short seed");
    require(!renderRange(bgra,seed.length,pixels.data(),f.bytes-1,w,h,pitch,55,0,STANDARD),"short image");
    auto fill = [&](int px, int n, Scene scene) {
        require(renderRange(bgra,seed.length,pixels.data(),f.bytes,w,h,pitch,px,n,scene),"render");
        require(pixels.at(w*4)==31 && pixels.back()==31,"wrote to row padding");
    };
    for (int side = 0; side < 2; ++side) {
        fill(55,side,STANDARD);
        auto enrolled = engine.inspect(f,Mode::Enrollment);
        require(!enrolled.vector && enrolled.issue==Issue::Distance,"allowed tiny enrollment");
        auto observation = engine.inspect(f);
        require(observation.issue==Issue::Usable && observation.vector &&
                observation.eyeSpan>=14 && observation.count==1,"small probe");
        auto tracked = engine.inspect(f,Mode::Track);
        require(!tracked.vector && tracked.issue==Issue::Usable && tracked.extractMs==0 &&
                std::abs(tracked.passive-observation.passive)<.001f,"intervening inference");
        auto pose = Pose::measure(observation.face);
        require(pose && std::abs(pose->turn)>.1f,"oblique pose");
        require(std::abs(cosine(*observation.vector,*observation.vector)-1)<1e-5,"normalization");
        Face invalid = observation.face;
        invalid.marks[1] = invalid.marks[0];
        require(!Pose::measure(invalid),"invisible eye");
        invalid = observation.face;
        invalid.marks[2].y = std::numeric_limits<float>::quiet_NaN();
        require(!Pose::measure(invalid),"nonfinite pose");
        for (auto scene : {BLUR,TWO,EMPTY,DARK,CLIPPED,OCCLUDED}) {
            fill(55,side,scene);
            auto control = engine.inspect(f);
            require(!control.vector && control.issue!=Issue::Usable,"invalid evidence");
            if (scene == TWO) require(control.count==2 && control.issue==Issue::Multiple,"two faces");
            if (scene == EMPTY) require(control.count==0 && control.issue==Issue::Absent,"no face");
        }
    }
    // Same engine, different orientation, resolution and stride.
    for (auto width : {1920,1280,1080}) {
        int height = width==1920 ? 1080 : width==1280 ? 720 : 1920;
        require(renderRange(bgra,seed.length,pixels.data(),f.bytes,width,height,width*4,132,2,STANDARD),
                "landscape");
        auto shot = engine.inspect({pixels.data(),f.bytes,width,height,width*4},Mode::Enrollment);
        require(shot.mode==Mode::Enrollment && shot.vector && shot.count==1,"orientation change");
    }
}
