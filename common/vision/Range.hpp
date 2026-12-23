#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <vector>

// On-device RGB trial. The native core has no camera, storage, network,
// terminal credentials or authority to open a door or record attendance.
namespace mv {
struct Frame {
    const uint8_t* bgra;
    size_t bytes;
    int width, height, stride;
    bool valid() const {
        return bgra && width >= 320 && height >= 320 && width <= 4096 && height <= 4096 &&
               stride >= width*4 && stride <= 32768 && bytes >= size_t(stride)*height;
    }
};

struct Point { float x, y; };
struct Face {
    Point centre{};
    float width{}, height{}, confidence{};
    std::array<Point,5> marks{};
};

// Normalized by the eye line. Signs refer to an upright unmirrored sensor,
// independently of the mirrored camera preview. Positive turn = subject's left.
struct Pose {
    float turn, incline, roll, breadth;
    static std::optional<Pose> measure(const Face&);
};

using Vector = std::array<float,128>;
enum class Mode { Enrollment, Probe, Track };
enum class Issue { Usable, Absent, Multiple, Changed, Border, Distance, Geometry, Light, Focus, Invalid };
const char* label(Issue);
struct Observation {
    Issue issue = Issue::Invalid;
    // 2 means at least two faces, including the landmark refinement pass.
    int count = 0;
    Mode mode = Mode::Probe;
    Face face{};
    float eyeSpan = 0, quality = 0, passive = 0;
    float detectMs = 0, refineMs = 0, padMs = 0, extractMs = 0;
    std::optional<Vector> vector;
};

struct File { const void* data; size_t length; };
class Pipeline {
    struct State;
    std::unique_ptr<State> state;
public:
    Pipeline(File detector, File sface, File pad);
    ~Pipeline();
    Pipeline(const Pipeline&) = delete;
    Pipeline& operator=(const Pipeline&) = delete;
    // Only one in-flight call per camera. No stale asynchronous result reuse.
    // Track keeps the same geometry, quality and passive checks but never
    // computes an embedding for an intervening, ineligible frame.
    // The optional control measures quality on the overview landmarks alone.
    // It never produces a template or influences the refined observation.
    Observation inspect(Frame frame, Mode mode = Mode::Probe, Issue* overview = nullptr);
};
float cosine(const Vector& a, const Vector& b);
} // namespace mv
