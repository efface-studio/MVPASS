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
    const bool crop;
    explicit FPPresentation(const char *path, bool tight = false) : crop(tight) {
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(1);
        options.SetInterOpNumThreads(1);
        options.DisableCpuMemArena();
        net = Ort::Session(env, path, options);
        const int64_t n = crop ? 1 : -1, side = crop ? 128 : 80;
        if (net.GetInputCount() != 1 || net.GetOutputCount() != 1 ||
            net.GetInputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape() !=
                std::vector<int64_t>{n, 3, side, side} ||
            net.GetOutputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape() !=
                std::vector<int64_t>{n, crop ? 2 : 3}) {
            throw std::invalid_argument("Presentation model shape");
        }
    }
};

FPPresentation *FPPresentationCreate(const char *path) {
    try { return path ? new FPPresentation(path) : nullptr; }
    catch (...) { return nullptr; }
}

FPPresentation *FPCropCreate(const char *path) {
    try { return path ? new FPPresentation(path, true) : nullptr; }
    catch (...) { return nullptr; }
}

// Open Model Zoo anti-spoof-mn3 emits two normalized probabilities.
bool FPCropScore(FPPresentation *session, const float *rgb, size_t count, float *live) {
    if (!session || !session->crop || !rgb || !live || count != 3 * 128 * 128) return false;
    if (!std::all_of(rgb, rgb + count, [](float v) { return std::isfinite(v); })) return false;
    try {
        const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
        constexpr int64_t shape[]{1,3,128,128}, result[]{1,2};
        std::array<float,2> p{};
        auto input = Ort::Value::CreateTensor<float>(memory,const_cast<float *>(rgb),count,shape,4);
        auto output = Ort::Value::CreateTensor<float>(memory,p.data(),p.size(),result,2);
        const char *inputs[]{"actual_input_1"}, *outputs[]{"output1"};
        session->net.Run(Ort::RunOptions{nullptr},inputs,&input,1,outputs,&output,1);
        if (!(p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1) ||
            std::abs(p[0]+p[1]-1.0f) > 0.001f) return false;
        *live = p[0];
        return true;
    } catch (...) { return false; }
}

void FPPresentationDestroy(FPPresentation *session) { delete session; }

bool FPPresentationScore(FPPresentation *session, const float *bgr, size_t count, float *live) {
    if (!session || session->crop || !bgr || !live || count != 3 * 80 * 80) return false;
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
