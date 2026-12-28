#include "FaceModels.h"
#if defined(__APPLE__) && __has_include(<onnxruntime/onnxruntime_cxx_api.h>)
#include <onnxruntime/onnxruntime_cxx_api.h>
#else
#include <onnxruntime_cxx_api.h>
#endif
#include <algorithm>
#include <array>
#include <cmath>
#include <stdexcept>
#include <vector>

// The app verifies the immutable MiniFASNet V2 artifact before loading.
// It is separate from SFace. It cannot return a template or choose a member.
struct FPPresentation {
    Ort::Env env{ORT_LOGGING_LEVEL_FATAL, "Presentation"};
    Ort::Session net{nullptr};
    explicit FPPresentation(const char *path) {
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(1);
        options.SetInterOpNumThreads(1);
        options.DisableCpuMemArena();
        net = Ort::Session(env, path, options);
        if (net.GetInputCount() != 1 || net.GetOutputCount() != 1 ||
            net.GetInputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape() !=
                std::vector<int64_t>{-1, 3, 80, 80} ||
            net.GetOutputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape() !=
                std::vector<int64_t>{-1, 3}) {
            throw std::invalid_argument("MiniFASNet shape");
        }
    }
};

FPPresentation *FPPresentationCreate(const char *path) {
    try { return path ? new FPPresentation(path) : nullptr; }
    catch (...) { return nullptr; }
}

void FPPresentationDestroy(FPPresentation *session) { delete session; }

bool FPPresentationScore(FPPresentation *session, const float *bgr, size_t count, float *live) {
    if (!session || !bgr || !live || count != 3 * 80 * 80) return false;
    if (!std::all_of(bgr, bgr + count, [](float v) { return v >= 0 && v <= 255; })) return false;
    try {
        const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
        constexpr int64_t shape[]{1, 3, 80, 80}, result[]{1, 3};
        std::array<float, 3> logits{};
        // Ort borrows the input buffer only for the synchronous inference call.
        auto input = Ort::Value::CreateTensor<float>(memory, const_cast<float *>(bgr), count, shape, 4);
        auto output = Ort::Value::CreateTensor<float>(memory, logits.data(), logits.size(), result, 2);
        const char *inputs[]{"input"}, *outputs[]{"output"};
        session->net.Run(Ort::RunOptions{nullptr}, inputs, &input, 1, outputs, &output, 1);
        if (!std::all_of(logits.begin(), logits.end(), [](float v) { return std::isfinite(v); })) return false;
        const float peak = *std::max_element(logits.begin(), logits.end());
        for (auto &v : logits) v = std::exp(v - peak);
        // Original MiniVision test.py class 1 is bona fide. Both other
        // classes are negative. This is a model score, not a calibrated FAR.
        *live = logits[1] / (logits[0] + logits[1] + logits[2]);
        return std::isfinite(*live);
    } catch (...) { return false; }
}
