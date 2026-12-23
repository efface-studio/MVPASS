#pragma once
#include "Range.hpp"

// Diagnostic scores only. There is deliberately no approval, persistence or
// attendance API here. A classifier on one RGB frame cannot establish liveness.
namespace mv::trial {
constexpr size_t maxGallery = 32;
struct Views {
    std::array<Vector,5> values{};
    size_t count = 0;
    ~Views();
    void clear() noexcept;
};
using Gallery = std::vector<Views>;

enum class Result {
    More, Clock, Quality, Multiple, Changed, Duplicate, Unknown, Ambiguous, Invalid,
    PassiveRisk, NeedsIndependentPad
};
const char* name(Result);

struct Finding {
    Result result;
    // This index exists only for computing candidate statistics in a
    // controlled local comparison. Both possible outcomes still withhold.
    std::optional<size_t> candidate = std::nullopt;
};

class Scan {
    const Gallery gallery;
    Views samples;
    std::optional<int64_t> first, previous, lastProbe;
    Face last{};
    bool passive = true;
    void reset();
public:
    explicit Scan(const Gallery&);
    // Require timestamps from a single monotonic capture clock in ms.
    // The gallery for a trial is held fixed throughout that trial.
    Mode nextMode(int64_t ms) const;
    Finding feed(const Observation&, int64_t ms);
    size_t count() const { return samples.count; }
};

enum class Turn { Front, Left, Right, Up, Down, Return, Done };
class Registration {
    const Gallery gallery;
    // Three independently timed captures for each of five actual directions.
    Views take, selected;
    std::array<float,3> quality{};
    std::array<Pose,3> poses{};
    std::optional<int64_t> started, previous, lastKept;
    std::optional<Face> last;
    Pose neutral{};
    int centered = 0;
    bool returning = false;
    void resetHold();
    void restart();
public:
    explicit Registration(const Gallery&);
    // For measurement only. This never writes an account template.
    Turn target() const;
    Result feed(const Observation&, int64_t ms);
    const Views* draft() const { return target()==Turn::Done ? &selected : nullptr; }
};
} // namespace mv::trial
