#include "Fixture.h"
#include "Trial.hpp"
#include <chrono>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <thread>

namespace {
using namespace std;
using namespace mv;
using namespace mv::trial;
using Clock=chrono::steady_clock;
constexpr int w=1080,h=1920,margin=8,pitch=(w+2*margin)*4,hz=60;
enum class Case { Shift, Still, Missing, Ambiguous, Multiple };

// One pre-rendered sensor plane. Moving the view within its guard pixels
// changes integer translation but cannot change the face's actual pose.
class Clip {
    vector<uint8_t> bytes=vector<uint8_t>(pitch*(h+2*margin));
    File seed;
public:
    explicit Clip(File sample) : seed(sample) {}
    void render(int px, int index, Case scenario) {
        if (!renderRange(static_cast<const uint8_t*>(seed.data),seed.length,bytes.data(),bytes.size(),
                         w+2*margin,h+2*margin,pitch,px,index,
                         scenario==Case::Multiple ? TWO : STANDARD)) throw runtime_error("clip");
    }
    Frame view(int tick) const {
        int x=margin+int(round(6*sin(tick*.21)));
        int y=margin+int(round(5*sin(tick*.09)));
        const int offset=y*pitch+x*4;
        return {bytes.data()+offset,bytes.size()-offset,w,h,pitch};
    }
};

// Five near captures from the same demo picture plus 31 synthetic basis
// vectors. This exercises search work, not an independent-people population.
Gallery reference(Pipeline& model, Clip& clip) {
    Gallery items(maxGallery);
    auto& record=items.front();
    for (int i=0; i<30 && record.count<5; ++i) {
        clip.render(200,62+2*i,Case::Shift);
        auto near=model.inspect(clip.view(0),Mode::Enrollment);
        if (near.vector) record.values[record.count++]=*near.vector;
    }
    if (record.count<5) throw runtime_error("incomplete reference");
    for (size_t i=1; i<items.size(); ++i) {
        items[i].count=5;
        for (auto& v:items[i].values) v[i]=1;
    }
    return items;
}

double elapsed(Clock::time_point t) {
    return chrono::duration<double,milli>(Clock::now()-t).count();
}

void sequence(ostream& output, Pipeline& model, Clip& clip, const Gallery& items, int px, int n, Case scenario, bool full) {
    Gallery current=items;
    if (scenario==Case::Missing) current.erase(current.begin());
    if (scenario==Case::Ambiguous) current[1]=current[0];
    Scan session(current);
    clip.render(px,abs(n),scenario);
    double workMS=0, first=-1, searchMS=0;
    int tick=-1,processed=0,probes=0,retries=0;
    Finding outcome{Result::More};
    auto started=Clock::now();
    while (tick<2*hz-1 && outcome.result==Result::More) {
        // No queued or duplicated ticks. If computation took too long the
        // latest available frame wins. There is no camera connected here.
        auto next=started+chrono::nanoseconds(((tick+1)*1000000000LL+hz-1)/hz);
        this_thread::sleep_until(next);
        const auto before=Clock::now();
        const int newest=int(chrono::duration<double>(before-started).count()*hz);
        if (newest>=2*hz) break;
        if (newest<=tick) continue;
        tick=newest;
        int64_t sampleMS=tick*1000/hz;
        Mode mode=full ? Mode::Probe : session.nextMode(sampleMS);
        auto shot=model.inspect(clip.view(scenario==Case::Still ? 0 : tick),mode);
        if (shot.vector) {
            ++probes;
            if (first<0) first=chrono::duration<double,milli>(before-started).count();
        }
        const auto comparison=Clock::now();
        outcome=session.feed(shot,sampleMS);
        // A quality dropout erases the complete track. A fresh attempt
        // can still fit in this trial, without extending the time limit.
        if (outcome.result==Result::Quality && shot.issue!=Issue::Changed) {
            ++retries;
            outcome={Result::More};
        }
        searchMS+=elapsed(comparison);
        workMS+=elapsed(before);
        ++processed;
    }
    const double total=elapsed(started);
    if (n<0) return;
    int offered=min(2*hz,int(total*hz/1000)+1);
    if (total>2000) outcome={Result::Clock};
    int candidate=!outcome.candidate ? 0 : *outcome.candidate==0 && scenario==Case::Shift ? 1 : -1;
    if (candidate<0) throw runtime_error("unexpected candidate");
    output<<px<<','<<n<<','<<int(scenario)<<','<<int(full)<<','<<offered<<','<<processed<<','
        <<probes<<','<<retries<<','<<name(outcome.result)<<','<<candidate<<','<<total<<','
        <<(first<0 ? -1 : total-first)<<','<<workMS<<','<<searchMS<<'\n';
}
} // namespace

void stream(ostream& output, mv::Pipeline& model, mv::File seed, int trials) {
    Clip clip(seed);
    auto items=reference(model,clip);
    output << fixed << setprecision(4)
         << "px,sample,scene,full,offered,processed,embeddings,retries,result,candidate,ms,from_usable,work,search\n";
    sequence(output,model,clip,items,132,-1,Case::Shift,false);
    for (int n=0; n<trials; ++n) {
        for (int px:{50,55,60,92,132}) {
            // Alternate order for a paired comparison with full inference.
            sequence(output,model,clip,items,px,n,Case::Shift,n%2);
            sequence(output,model,clip,items,px,n,Case::Shift,!(n%2));
        }
        for (auto control:{Case::Still,Case::Missing,Case::Ambiguous,Case::Multiple})
            sequence(output,model,clip,items,n%2==0 ? 55 : 132,n,control,false);
    }
}
