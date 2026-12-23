#include "Inference.hpp"

namespace mv {
using namespace std;

Pipeline::Pipeline(File detector, File encoder, File pad)
    : state(make_unique<State>(detector,encoder,pad)) {}
Pipeline::~Pipeline() = default;

float cosine(const Vector& a, const Vector& b) {
    double dot = 0;
    for (size_t i=0; i<a.size(); ++i) dot += double(a[i])*b[i];
    return clamp(float(dot),-1.f,1.f);
}

const char* label(Issue reason) {
    switch(reason) {
    case Issue::Usable: return "usable";
    case Issue::Absent: return "absent";
    case Issue::Multiple: return "multiple";
    case Issue::Changed: return "changed";
    case Issue::Border: return "border";
    case Issue::Distance: return "distance";
    case Issue::Geometry: return "geometry";
    case Issue::Light: return "light";
    case Issue::Focus: return "focus";
    default: return "invalid";
    }
}

Observation Pipeline::inspect(Frame frame, Mode mode, Issue* overview) {
    if (overview) *overview = Issue::Invalid;
    Observation obs;
    if (!frame.valid()) return obs;
    obs.mode = mode;
    const bool enrollment = mode==Mode::Enrollment;
    auto& net = *state;
    if (net.busy.test_and_set()) return obs;
    struct Guard {
        State& net;
        ~Guard() {
            net.detector.clear(); net.detail.clear(); net.pad.clear(); net.sface.clear();
            net.busy.clear();
        }
    } clean{net};
    auto start = Time::now();
    auto list = net.detect(frame,View::overview(frame));
    obs.detectMs = since(start);
    obs.count = int(list.size());
    if (list.size() != 1) {
        obs.issue = list.empty() ? Issue::Absent : Issue::Multiple;
        if (overview) *overview = obs.issue;
        return obs;
    }
    const auto& coarse = list.front();
    if (overview) {
        // Same source pixels, distance test and quality thresholds in both
        // arms. No coarse crop is ever passed to a learned matcher.
        Observation control;
        control.face = coarse;
        *overview = net.align(frame,control,enrollment);
    }
    // Re-locate small landmarks from the original patch instead of
    // measuring them in the downscaled detector image. Never let this
    // local pass override a second face detected in the whole frame.
    start = Time::now();
    const float extent = max(100.f,coarse.width*2.4f);
    View view = View::around(coarse.centre,extent,224);
    auto refined = net.detect(frame,view,true);
    obs.refineMs = since(start);
    if (refined.size() != 1) {
        if (refined.size() > 1) obs.count = 2;
        obs.issue = refined.empty() ? Issue::Geometry : Issue::Multiple;
        return obs;
    }
    obs.face = refined.front();
    if (overlap(coarse,obs.face) < .4f ||
        distance(coarse.centre,obs.face.centre) > .32f*obs.face.width) {
        obs.issue = Issue::Changed;
        return obs;
    }
    obs.issue = net.align(frame,obs,enrollment);
    if (obs.issue == Issue::Geometry) {
        // A pose can bias one side of the five-point fit. Retry only the
        // landmark geometry before any template or identity score is read.
        // Include a small border of context to reduce sensitivity to the
        // coarse detector's rounding. No second try for a failed quality,
        // similarity or liveness test.
        auto wider = View::around(coarse.centre,extent*1.125f,224);
        auto reverse = net.detect(frame,wider,true,true);
        obs.refineMs = since(start);
        if (reverse.size() > 1) { obs.count = 2; obs.issue = Issue::Multiple; return obs; }
        if (reverse.size() == 1) {
            const auto& other = reverse.front();
            if (overlap(coarse,other) < .4f || distance(coarse.centre,other.centre) > .32f*other.width ||
                overlap(obs.face,other) < .65f ||
                distance(obs.face.centre,other.centre) > .16f*obs.face.width) {
                obs.issue = Issue::Changed;
                return obs;
            }
            for (size_t i=0; i<5; ++i) {
                if (distance(obs.face.marks[i],other.marks[i]) > .2f*obs.face.width) return obs;
            }
            obs.face = other;
            obs.issue = net.align(frame,obs,enrollment);
        }
    }
    if (obs.issue == Issue::Usable) net.encode(frame,obs);
    return obs;
}
} // namespace mv
