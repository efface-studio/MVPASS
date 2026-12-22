#include "SFace.h"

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

struct FPSession {
    Ort::Env env{ORT_LOGGING_LEVEL_FATAL, "FacePassLab"};
    Ort::Session net{nullptr};

    explicit FPSession(const char *file) {
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(2);
        options.SetInterOpNumThreads(1);
        options.DisableCpuMemArena();
        net = Ort::Session(env, file, options);
        if (net.GetInputCount() != 1 || net.GetOutputCount() != 1 ||
            net.GetInputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape() !=
                std::vector<int64_t>{1, 3, 112, 112} ||
            net.GetOutputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape() !=
                std::vector<int64_t>{1, 128}) {
            throw std::invalid_argument("SFace shape");
        }
    }
};

FPSession *FPCreate(const char *file) {
    try {
        return file ? new FPSession(file) : nullptr;
    } catch (...) {
        return nullptr;
    }
}

void FPDestroy(FPSession *session) { delete session; }

bool FPEmbed(FPSession *session, const float *alignedRGB, size_t count,
             float *embedding, size_t dimensions) {
    constexpr size_t pixels = 112 * 112;
    if (!session || !alignedRGB || !embedding || count != 3 * pixels || dimensions != 128)
        return false;
    try {
        // The iOS pipeline produces normalized HWC RGB. SFace takes raw CHW RGB.
        std::vector<float> rgb(count);
        for (size_t i = 0; i < pixels; ++i) {
            for (size_t c = 0; c < 3; ++c) {
                const float value = alignedRGB[i * 3 + c];
                if (!std::isfinite(value) || value < -1 || value > 1) return false;
                rgb[c * pixels + i] = (value + 1.0f) * 127.5f;
            }
        }
        const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
        constexpr int64_t shape[] = {1, 3, 112, 112};
        constexpr int64_t vectorShape[] = {1, 128};
        auto input = Ort::Value::CreateTensor<float>(memory, rgb.data(), count, shape, 4);
        auto output = Ort::Value::CreateTensor<float>(memory, embedding, 128, vectorShape, 2);
        const char *inputs[] = {"data"}, *outputs[] = {"fc1"};
        session->net.Run(Ort::RunOptions{nullptr}, inputs, &input, 1, outputs, &output, 1);
        return std::all_of(embedding, embedding + dimensions, [](float v) { return std::isfinite(v); });
    } catch (...) {
        return false;
    }
}
