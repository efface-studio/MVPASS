#include "Trial.hpp"
#include <cmath>
#include <limits>
#include <stdexcept>

// Generated unit vectors and landmarks exercise comparisons and chronology.
// These are not samples of document, display, attack or subject accuracy.
namespace {
using namespace mv;
using namespace mv::trial;
using namespace std;

void check(bool valid, const char* text) {
    if (!valid) throw runtime_error(text);
}

Vector direction(float component, int axis=1) {
    Vector v{};
    v[0]=component;
    v.at(axis)=sqrt(1-component*component);
    return v;
}

Views references(float component=1, size_t n=5) {
    Views set;
    set.count=n;
    set.values.fill(direction(component));
    return set;
}

Observation sample(int index, Turn head=Turn::Front) {
    Observation o;
    o.issue=Issue::Usable;
    o.count=1;
    o.face.centre={540,960};
    o.face.width=140;
    o.face.height=150;
    o.face.confidence=.92f;
    o.eyeSpan=50;
    float x=540, y=950;
    if (head==Turn::Left) x+=14;
    if (head==Turn::Right) x-=14;
    if (head==Turn::Up) y-=7;
    if (head==Turn::Down) y+=7;
    o.face.marks={{{515,920},{565,920},{x,y},{520,980},{560,980}}};
    o.quality=.75f;
    o.passive=.97f;
    o.vector=direction(.996f,index+2);
    return o;
}

Finding attempt(const Gallery& gallery) {
    Scan scan(gallery);
    for (int i=0; i<2; ++i) check(scan.feed(sample(i),180*i).result==Result::More,"premature");
    auto result=scan.feed(sample(2),360);
    check(!scan.count(),"trial retained");
    return result;
}

void verify() {
    for (auto n:{3,5}) {
        auto single=references(1,n);
        auto result=attempt({single});
        check(result.candidate==0 && result.result==Result::NeedsIndependentPad,"single sensor");
        check(attempt({}).result==Result::Unknown,"missing");
        check(attempt({references(0,n)}).result==Result::Unknown,"unknown");
        check(attempt({single,single}).result==Result::Ambiguous,"twins");
        check(attempt({references(.386f,n),references(.35f,n)}).result==Result::Ambiguous,"margin");
        // A competing view in another record counts even without majority support.
        auto stray=references(.25f,n);
        stray.values[0]=direction(.55f);
        check(attempt({single,stray}).result==Result::Ambiguous,"other view");
        check(attempt({stray}).result==Result::Ambiguous,"one strong view");
    }
    auto bad=references();
    bad.values[0][0]=numeric_limits<float>::quiet_NaN();
    for (const Gallery& list:{Gallery{bad},Gallery{references(1,4)},Gallery(maxGallery+1,references())}) {
        bool refused=false;
        try { (void)attempt(list); } catch (const invalid_argument&) { refused=true; }
        check(refused,"invalid gallery");
    }
    Gallery changing{references()};
    Scan s(changing);
    changing.clear();
    auto a=sample(0),b=sample(1),c=sample(2);
    auto reset=[&](Observation test, Result expected, int64_t next=200) {
        check(s.feed(a,0).result==Result::More,"start");
        auto result=s.feed(test,next);
        check(result.result==expected && !result.candidate && !s.count(),"unsafe continuation");
    };
    reset(a,Result::Duplicate);
    reset(b,Result::Clock,0);
    reset(b,Result::Clock,551);
    reset(b,Result::Clock,numeric_limits<int64_t>::min());
    auto other=b;
    other.vector=direction(0);
    reset(other,Result::Changed);
    other=b;
    other.face.centre.x+=85;
    reset(other,Result::Changed);
    other=b;
    other.count=2;
    reset(other,Result::Multiple);
    other=b;
    other.issue=Issue::Focus;
    reset(other,Result::Quality);
    other=b;
    other.vector=Vector{};
    reset(other,Result::Quality);
    other=b;
    other.mode=Mode::Track;
    other.vector.reset();
    reset(other,Result::Quality);
    other.passive=.1f;
    check(s.feed(a,0).result==Result::More && s.feed(other,100).result==Result::More &&
          s.count()==1 && s.feed(b,180).result==Result::More &&
          s.feed(c,360).result==Result::PassiveRisk,"passive risk on intervening frame");
    for (int i=0; i<2; ++i) {
        check(s.feed(a,0).result==Result::More && s.feed(b,180).result==Result::More &&
              s.feed(c,360).result==Result::NeedsIndependentPad,"no live evidence");
    }
}

Result fill(Registration& reg) {
    int step=0;
    auto push=[&](Turn pose) {
        auto shot=sample(step,pose);
        shot.mode=Mode::Enrollment;
        return reg.feed(shot,160*step++);
    };
    for (auto turn:{Turn::Front,Turn::Left,Turn::Right,Turn::Up,Turn::Down}) {
        if (turn==Turn::Right || turn==Turn::Up || turn==Turn::Down) {
            check(reg.target()==Turn::Return,"missing return");
            for (int k=0; k<2; ++k) check(push(Turn::Front)==Result::More,"return");
        }
        if (turn==Turn::Right) {
            for (int k=0; k<4; ++k) check(push(Turn::Left)==Result::More,"same side");
            check(reg.target()==Turn::Right,"opposite orientation skipped");
        }
        check(reg.target()==turn,"order");
        for (int n=0; n<3; ++n) {
            auto status=push(turn);
            if (n==2 && turn==Turn::Down) return status;
            check(status==Result::More && !reg.draft(),"incomplete draft");
        }
    }
    throw runtime_error("missing draft");
}
} // namespace

void checkTrial() {
    verify();
    Registration draft({});
    check(fill(draft)==Result::NeedsIndependentPad && draft.draft() && draft.draft()->count==5,"five directions");
    Registration duplicate({*draft.draft()});
    check(fill(duplicate)==Result::Ambiguous && !duplicate.draft(),"existing reference");
    Registration invalid({});
    auto shot=sample(0);
    check(invalid.feed(shot,0)==Result::Quality,"probe enrollment");
    shot.mode=Mode::Enrollment;
    shot.eyeSpan=14;
    check(invalid.feed(shot,0)==Result::Quality,"tiny enrollment");
    shot.eyeSpan=50;
    shot.passive=.01f;
    check(invalid.feed(shot,0)==Result::PassiveRisk,"screen enrollment");
    shot.passive=.97f;
    check(invalid.feed(shot,0)==Result::More && invalid.feed(shot,160)==Result::Duplicate,"still enrollment");
}
