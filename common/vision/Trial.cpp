#include "Trial.hpp"
#include "Image.hpp"
#include <algorithm>
#include <stdexcept>

namespace mv::trial {
using namespace std;
namespace {
// OpenCV's published SFace verification reference. The extra margin is a
// research rejection condition. Neither is a calibrated 1:N operating point.
constexpr float reference = .363f, margin = .05f;
constexpr float passiveScreen = .90f;

bool unit(const Vector& v) {
    double norm = 0;
    for (auto x:v) norm += double(x)*x;
    return abs(norm-1) < 1e-4;
}

bool valid(const Observation& shot, Mode mode) {
    const bool enrolling=mode==Mode::Enrollment;
    if (mode!=Mode::Track && (!shot.vector || !unit(*shot.vector))) return false;
    return shot.issue==Issue::Usable && shot.mode==mode && shot.count==1 &&
           shot.quality>0 && shot.quality<=1 &&
           shot.passive>=0 && shot.passive<=1 && shot.face.confidence>=.8f &&
           shot.face.confidence<=1 && shot.face.width>=(enrolling ? 100.f : 32.f) &&
           isfinite(shot.face.width) && isfinite(shot.face.centre.x) && isfinite(shot.face.centre.y) &&
           shot.eyeSpan>=(enrolling ? 36.f : 14.f) && isfinite(shot.eyeSpan);
}

bool follows(const Face& a, const Face& b) {
    return distance(a.centre,b.centre) <= a.width*.28f && abs(a.width-b.width) <= a.width*.28f;
}

bool consistent(const Views& views) {
    if (views.count!=3 && views.count!=5) return false;
    for (size_t i=0; i<views.count; ++i) {
        if (!unit(views.values[i])) return false;
        if (cosine(views.values.front(),views.values[i])<reference) return false;
        int peers = 0;
        for (size_t j=0; j<views.count; ++j)
            if (i!=j && cosine(views.values[i],views.values[j])>=reference) ++peers;
        if (peers<2) return false;
    }
    return true;
}

bool available(const Gallery& gallery) {
    return gallery.size()<=maxGallery && all_of(gallery.begin(),gallery.end(),consistent);
}

Gallery freeze(const Gallery& input) {
    if (!available(input)) throw invalid_argument("Invalid trial gallery");
    return input;
}

struct Scores {
    float peak=-1,second=-1,third=-1;
    void add(float s) {
        if (s>peak) { third=second; second=peak; peak=s; }
        else if (s>second) { third=second; second=s; }
        else third=max(third,s);
    }
};

Finding compare(const Views& probes, const Gallery& gallery, bool passive) {
    if (gallery.empty()) return {Result::Unknown};
    optional<size_t> selected;
    for (size_t i=0; i<probes.count; ++i) {
        optional<size_t> candidate;
        float support=-1, runner=-1;
        for (size_t k=0; k<gallery.size(); ++k) {
            const auto& views=gallery[k];
            Scores scores;
            for (size_t j=0; j<views.count; ++j) scores.add(cosine(probes.values[i],views.values[j]));
            if (scores.peak<reference) { runner=max(runner,scores.peak); continue; }
            support=views.count==3 ? scores.second : scores.third;
            if (candidate || support<reference) return {Result::Ambiguous};
            candidate=k;
        }
        if (!candidate) return {Result::Unknown};
        if (support-runner<margin) return {Result::Ambiguous};
        if (selected && *selected!=*candidate) return {Result::Changed};
        selected=candidate;
    }
    // A high score on the still-image classifier is not live evidence.
    return {passive ? Result::NeedsIndependentPad : Result::PassiveRisk,selected};
}

bool frontal(Pose p) {
    return abs(p.turn)<.08f && p.incline>=.32f && p.incline<=.68f;
}
bool reached(Turn step, Pose p, Pose base) {
    switch (step) {
    case Turn::Front: return frontal(p);
    case Turn::Return: return frontal(p) && abs(p.incline-base.incline)<.048f;
    case Turn::Left: case Turn::Right: {
        float sign = step==Turn::Left ? 1.f : -1.f;
        return min(p.turn*sign,(p.turn-base.turn)*sign)>=.175f &&
               abs(p.incline-base.incline)<.14f;
    }
    case Turn::Up: case Turn::Down: {
        float sign = step==Turn::Up ? -1.f : 1.f;
        return (p.incline-base.incline)*sign>=.075f && abs(p.turn-base.turn)<.1f;
    }
    default: return false;
    }
}

bool stable(Pose p, Pose other) {
    return abs(p.turn-other.turn)<=.095f && abs(p.incline-other.incline)<=.075f &&
           abs(p.breadth-other.breadth)<=.19f && abs(p.roll-other.roll)<=.14f;
}
} // namespace

void Views::clear() noexcept {
    for (auto& v:values) {
        volatile float* p = v.data();
        for (size_t i=0; i<v.size(); ++i) p[i]=0;
    }
    count=0;
}
Views::~Views() { clear(); }

const char* name(Result result) {
    switch (result) {
    case Result::More: return "more";
    case Result::Quality: return "quality";
    case Result::Multiple: return "multiple";
    case Result::Clock: return "clock";
    case Result::Changed: return "changed";
    case Result::Duplicate: return "duplicate";
    case Result::Unknown: return "unknown";
    case Result::Ambiguous: return "ambiguous";
    case Result::PassiveRisk: return "passive_risk";
    case Result::NeedsIndependentPad: return "independent_pad_required";
    default: return "invalid";
    }
}

Scan::Scan(const Gallery& input) : gallery(freeze(input)) {}

void Scan::reset() {
    samples.clear();
    first=previous=lastProbe=nullopt;
    last={};
    passive=true;
}

Mode Scan::nextMode(int64_t ms) const {
    return lastProbe && ms>=*lastProbe && ms-*lastProbe<180 ? Mode::Track : Mode::Probe;
}

Finding Scan::feed(const Observation& shot, int64_t ms) {
    auto end = [&](Result r) { reset(); return Finding{r}; };
    if (ms<0 || (previous && (ms<=*previous || ms-*previous>550)) ||
        (first && ms-*first>1200)) return end(Result::Clock);
    if (shot.count>1) return end(Result::Multiple);
    const bool intervening=nextMode(ms)==Mode::Track;
    const Mode expected=intervening && shot.mode==Mode::Track ? Mode::Track : Mode::Probe;
    if (!valid(shot,expected) || !Pose::measure(shot.face)) return end(Result::Quality);
    if (previous && !follows(last,shot.face)) return end(Result::Changed);
    last=shot.face;
    previous=ms;
    passive=passive && shot.passive>=passiveScreen;
    if (intervening) return {Result::More};
    if (lastProbe && ms-*lastProbe>550) return end(Result::Clock);
    if (!first) first=ms;
    for (size_t i=0; i<samples.count; ++i) {
        if (*shot.vector==samples.values[i]) return end(Result::Duplicate);
        if (cosine(*shot.vector,samples.values[i])<reference) return end(Result::Changed);
    }
    lastProbe=ms;
    samples.values[samples.count++]=*shot.vector;
    if (samples.count<3) return {Result::More};
    auto result=compare(samples,gallery,passive);
    reset();
    return result;
}

Registration::Registration(const Gallery& input) : gallery(freeze(input)) {}

Turn Registration::target() const {
    static constexpr Turn order[]{Turn::Front,Turn::Left,Turn::Right,Turn::Up,Turn::Down,Turn::Done};
    return returning ? Turn::Return : order[selected.count];
}

void Registration::resetHold() {
    take.clear();
    lastKept=nullopt;
    centered=0;
}

void Registration::restart() {
    resetHold();
    selected.clear();
    started=previous=nullopt;
    last=nullopt;
    returning=false;
    neutral={};
}

Result Registration::feed(const Observation& shot, int64_t ms) {
    auto stop = [&](Result r) { restart(); return r; };
    if (target()==Turn::Done) return stop(Result::Invalid);
    if (ms<0 || (previous && (ms<=*previous || ms-*previous>550)) ||
        (started && ms-*started>90000)) return stop(Result::Clock);
    if (shot.count>1) return stop(Result::Multiple);
    if (!started) started=ms;
    previous=ms;
    if (!valid(shot,Mode::Enrollment)) return stop(Result::Quality);
    if (last && !follows(*last,shot.face)) return stop(Result::Changed);
    last=shot.face;
    if (shot.passive<passiveScreen) return stop(Result::PassiveRisk);
    auto pose=Pose::measure(shot.face);
    if (!pose || !reached(target(),*pose,neutral)) { resetHold(); return Result::More; }
    if (lastKept && ms-*lastKept<160) return Result::More;
    if (selected.count && cosine(selected.values.front(),*shot.vector)<reference) return stop(Result::Changed);
    if (returning) {
        lastKept=ms;
        if (++centered==2) { returning=false; resetHold(); }
        return Result::More;
    }
    if (take.count && !stable(poses[take.count-1],*pose)) resetHold();
    for (size_t i=0; i<take.count; ++i) {
        if (*shot.vector==take.values[i]) return stop(Result::Duplicate);
        if (cosine(*shot.vector,take.values[i])<reference) return stop(Result::Changed);
    }
    lastKept=ms;
    poses[take.count]=*pose;
    quality[take.count]=shot.quality;
    take.values[take.count++]=*shot.vector;
    if (take.count<3) return Result::More;
    // Select an actual, stable capture rather than a generated orientation.
    size_t best=0;
    float peak=-1;
    for (size_t i=0; i<3; ++i) {
        float value=.3f*quality[i];
        for (size_t j=0; j<3; ++j) value+=(.7f/3)*cosine(take.values[i],take.values[j]);
        if (value>peak) { best=i; peak=value; }
    }
    for (size_t i=0; i<selected.count; ++i) {
        if (take.values[best]==selected.values[i]) return stop(Result::Duplicate);
    }
    if (!selected.count) neutral=poses[best];
    selected.values[selected.count++]=take.values[best];
    resetHold();
    if (selected.count<5) { returning=selected.count>=2; return Result::More; }
    if (!consistent(selected)) return stop(Result::Changed);
    if (gallery.size()>=maxGallery) return stop(Result::Invalid);
    for (const auto& record:gallery)
        for (const auto& probe:selected.values)
            for (size_t i=0; i<record.count; ++i)
                if (cosine(probe,record.values[i])>=reference) return stop(Result::Ambiguous);
    return Result::NeedsIndependentPad;
}
} // namespace mv::trial
