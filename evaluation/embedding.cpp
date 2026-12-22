// CPU timing only. Deterministic non-face pixels cannot measure recognition rates.
#include "SFace.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <numeric>
#include <vector>

using Clock = std::chrono::steady_clock;
using Batch = std::array<float, 112 * 112 * 3>;
using Features = std::array<float, 128>;

static double ms(Clock::time_point t) {
    return std::chrono::duration<double, std::milli>(Clock::now()-t).count();
}

static void measure(const char *name, std::vector<double> samples) {
    std::sort(samples.begin(),samples.end());
    size_t rank = static_cast<size_t>(std::ceil(samples.size()*0.95))-1;
    auto avg = std::accumulate(samples.begin(),samples.end(),0.0)/samples.size();
    std::printf("\"%s\":{\"n\":%zu,\"mean_ms\":%.3f,\"p95_ms\":%.3f}",name,samples.size(),avg,samples[rank]);
}

static Features run(FPSession *model, const Batch &data) {
    Features out;
    if (!model || !FPEmbed(model,data.data(),data.size(),out.data(),out.size())) std::exit(2);
    return out;
}

int main(int argc, char **argv) {
    if (argc!=2) return 1;
    Batch pixels;
    for (size_t i=0; i<pixels.size(); ++i) pixels[i]=std::sin(float(i)/199.f);
    std::vector<double> create, cold, warm, three;
    auto *model = FPCreate(argv[1]);
    auto reference = run(model,pixels);
    double error = 0;
    for(int n=0; n<30; ++n) {
        auto start = Clock::now();
        auto *fresh=FPCreate(argv[1]);
        create.push_back(ms(start));
        for(int j=0; j<3; ++j) {
            auto out = run(fresh, pixels);
            for(size_t k=0; k<out.size(); ++k)
                error=std::max(error,std::abs(double(out[k])-reference[k]));
        }
        cold.push_back(ms(start));
        FPDestroy(fresh);
    }
    for(int n=0; n<100; ++n) {
        auto group = Clock::now();
        for(int j=0; j<3; ++j) {
            auto start = Clock::now();
            auto out = run(model,pixels);
            warm.push_back(ms(start));
            for(size_t k=0; k<out.size(); ++k)
                error=std::max(error,std::abs(double(out[k])-reference[k]));
        }
        three.push_back(ms(group));
    }
    FPDestroy(model);
    if(error>1e-5) return 3;
    std::printf("{\"source\":\"SFace INT8 CPU, synthetic input, two threads\",\"max_delta\":%.9f,",error);
    measure("create",create);
    std::printf(",");
    measure("create_and_three",cold);
    std::printf(",");
    measure("one_reused",warm);
    std::printf(",");
    measure("three_reused",three);
    std::puts("}");
}
