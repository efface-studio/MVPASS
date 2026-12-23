#include "Inference.hpp"

namespace mv {
using namespace std;
namespace {
constexpr int side = 112, area = side*side;
constexpr Point target[] = {{38.2946f,51.6963f},{73.5318f,51.5014f},{56.0252f,71.7366f},
                            {41.5493f,92.3655f},{70.7299f,92.2041f}};

struct Fit {
    float a, b, x, y;
    Point operator()(Point p) const { return {x + a*p.x - b*p.y,y + b*p.x + a*p.y}; }
};

// Least-squares inverse similarity transform, sampled only once from
// original sensor values. No inferred, sharpened or invented landmarks.
Fit transform(const Face& f) {
    Point src{}, dst{};
    for (int i=0; i<5; ++i) {
        src.x += f.marks[i].x/5; src.y += f.marks[i].y/5;
        dst.x += target[i].x/5; dst.y += target[i].y/5;
    }
    float den = 0, dot = 0, cross = 0;
    for (int i=0; i<5; ++i) {
        float x=target[i].x-dst.x, y=target[i].y-dst.y;
        float u=f.marks[i].x-src.x, v=f.marks[i].y-src.y;
        den += x*x + y*y;
        dot += x*u + y*v;
        cross += x*v - y*u;
    }
    float a = dot/den, b = cross/den;
    return {a,b,src.x-a*dst.x+b*dst.y,src.y-b*dst.x-a*dst.y};
}

Issue assess(const array<float,area>& gray, float& quality) {
    quality = 0;
    double xx = 0, yy = 0, xy = 0;
    constexpr Point regions[] = {{38,52},{74,52},{56,72},{56,92}};
    for (auto region:regions) {
        double sum=0, square=0, laplacian=0;
        int clipped=0;
        for (int y=int(region.y)-8; y<=int(region.y)+8; ++y) {
            for (int x=int(region.x)-10; x<=int(region.x)+10; ++x) {
                const int i = y*side+x;
                const float l = gray[i];
                if (l < 6 || l > 249) ++clipped;
                sum += l; square += l*l;
                double d = gray[i-1]+gray[i+1]+gray[i-side]+gray[i+side]-4*l;
                laplacian += d*d;
                double dx = gray[i+1]-gray[i-1], dy = gray[i+side]-gray[i-side];
                xx += dx*dx; yy += dy*dy; xy += dx*dy;
            }
        }
        constexpr double count=17*21;
        const double mean = sum/count;
        const double variance = square/count-mean*mean;
        const double energy = laplacian/count;
        if (mean < 18 || mean > 241 || clipped >= .45*count) return Issue::Light;
        if (!(variance >= 9 && energy >= 1.5)) return Issue::Focus;
        quality += float((min(1.,sqrt(variance)/40)+1-abs(mean-128)/128+2*min(1.,sqrt(energy)/28))/16);
    }
    // With directional motion blur the Laplacian can still respond to
    // horizontal edges. Require evidence along both principal directions.
    double trace = xx+yy, spread = hypot(xx-yy,2*xy);
    if (!(trace > 0 && 6*(trace-spread) >= trace+spread)) return Issue::Focus;
    return Issue::Usable;
}
} // namespace

optional<Pose> Pose::measure(const Face& face) {
    const auto& p = face.marks;
    const float x = p[1].x-p[0].x, y = p[1].y-p[0].y;
    const float norm = x*x+y*y;
    if (!(x > 0 && norm > 0 && isfinite(norm))) return nullopt;
    auto along = [&](int i) { return ((p[i].x-p[0].x)*x+(p[i].y-p[0].y)*y)/norm; };
    auto across = [&](int i) { return ((p[i].y-p[0].y)*x-(p[i].x-p[0].x)*y)/norm; };
    const float mouth = (across(3)+across(4))/2;
    if (!(mouth >= .65f && mouth <= 1.95f && abs(across(3)-across(4)) < .42f))
        return nullopt;
    const Pose result{along(2)-.5f,across(2)/mouth,atan2(y,x),along(4)-along(3)};
    if (!(abs(result.turn) <= .55f && result.incline >= .18f && result.incline <= .82f &&
          abs(result.roll) <= .61f && result.breadth >= .35f && result.breadth <= 1.55f))
        return nullopt;
    return result;
}

Issue Pipeline::State::align(Frame image, Observation& obs, bool enrollment) {
    const auto& face = obs.face;
    const auto& p = face.marks;
    obs.eyeSpan = distance(p[0],p[1]);
    if (face.centre.x-face.width/2 < 0 || face.centre.y-face.height/2 < 0 ||
        face.centre.x+face.width/2 >= image.width || face.centre.y+face.height/2 >= image.height)
        return Issue::Border;
    for (auto mark:p) if (!inside(image,mark)) return Issue::Border;
    // Thresholds are in ORIGINAL RGB pixels. Registration always uses a
    // well-resolved face. The smaller probe is never itself a new template.
    if (face.width < (enrollment ? 100.f : 32.f) ||
        obs.eyeSpan < (enrollment ? 36.f : 14.f)) return Issue::Distance;
    if (!Pose::measure(face) || face.confidence < .8f || p[3].x >= p[4].x ||
        obs.eyeSpan < face.width*.23f || obs.eyeSpan > face.width*.66f ||
        distance(p[3],p[4]) < obs.eyeSpan*.35f) return Issue::Geometry;
    const Fit fit = transform(face);
    if (!(fit.a > 0 && abs(fit.b) < fit.a*.8f)) return Issue::Geometry;
    for (int i=0; i<5; ++i) {
        if (!(distance(fit(target[i]),p[i]) < .15f*face.width)) return Issue::Geometry;
    }
    // Reject frames that lose eyes, nose or mouth when projected back.
    for (Point mark: {Point{26,42},Point{86,42},Point{26,102},Point{86,102}}) {
        if (!inside(image,fit(mark))) return Issue::Border;
    }
    array<float,area> gray{};
    for (int y=0; y<side; ++y) for (int x=0; x<side; ++x) {
        auto c = sample(image,fit({float(x),float(y)}));
        const int i = y*side+x;
        sface.input[i] = c.r;
        sface.input[i+area] = c.g;
        sface.input[i+2*area] = c.b;
        gray[i] = c.r*.299f + c.g*.587f + c.b*.114f;
    }
    return assess(gray,obs.quality);
}

void Pipeline::State::encode(Frame frame, Observation& obs) {
    const Face& f = obs.face;
    auto start = Time::now();
    // anti-spoof-mn3 consumes the original RGB face box, not the aligned tensor.
    constexpr int n=128, k=n*n;
    for (int y=0; y<n; ++y) for (int x=0; x<n; ++x) {
        const auto p = sample(frame,{f.centre.x+((x+.5f)/n-.5f)*f.width,
                                     f.centre.y+((y+.5f)/n-.5f)*f.height});
        int i=y*n+x;
        pad.input[i] = (p.r-151.2405f)/63.0105f;
        pad.input[i+k] = (p.g-119.5950f)/56.4570f;
        pad.input[i+2*k] = (p.b-107.8395f)/55.0035f;
    }
    pad.run();
    auto scores = pad.output();
    if (!(scores[0]>=0 && scores[0]<=1 && scores[1]>=0 && scores[1]<=1 &&
          abs(scores[0]+scores[1]-1) < .001f)) throw runtime_error("Invalid PAD output");
    obs.passive = scores[0];
    obs.padMs = since(start);
    if (obs.mode==Mode::Track) return;
    // Extraction here is diagnostic only, even on a still-image control.
    // Field evidence and a positive PAD decision must be checked separately.
    start = Time::now();
    sface.run();
    const auto* values = sface.output();
    double sum = 0;
    for (int i=0; i<128; ++i) sum += double(values[i])*values[i];
    if (!(sum > 0 && isfinite(sum))) throw runtime_error("Invalid SFace output");
    const double norm = sqrt(sum);
    auto& v = obs.vector.emplace();
    for (int i=0; i<128; ++i) v[i] = float(values[i]/norm);
    obs.extractMs = since(start);
}
} // namespace mv
