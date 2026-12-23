#pragma once
#include "Image.hpp"
#if defined(__APPLE__) && __has_include(<onnxruntime/onnxruntime_cxx_api.h>)
#include <onnxruntime/onnxruntime_cxx_api.h>
#else
#include <onnxruntime_cxx_api.h>
#endif
#include <atomic>
#include <chrono>
#include <stdexcept>
#include <string>

namespace mv {
using Time = std::chrono::steady_clock;
inline float since(Time::time_point t) {
    return std::chrono::duration<float,std::milli>(Time::now()-t).count();
}

struct Output {
    const char* name;
    std::vector<int64_t> shape;
};

// CPU default supports offline low-end hardware. Sessions and input/output
// tensors are allocated once, not once per face. The embedding ABI never
// leaves the trial process. Validate every graph binding before inference.
class Network {
    Ort::Session session{nullptr};
    Ort::MemoryInfo memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator,OrtMemTypeDefault);
    const char* key;
    std::vector<const char*> names;
    std::vector<Ort::Value> outputs;
    std::vector<std::pair<float*,size_t>> rawOutputs;
    Ort::Value tensor{nullptr};
    std::vector<Output> schema;
    int width = 0, height = 0;

    void check(const Ort::TypeInfo& type, const char* name, const Output& node) {
        auto info = type.GetTensorTypeAndShapeInfo();
        if (info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT ||
            info.GetShape() != node.shape || std::string(name) != node.name)
            throw std::invalid_argument("Unexpected model schema");
    }

public:
    std::vector<float> input;
    Network(Ort::Env& env, File model, const char* name, int size, const std::vector<Output>& layout)
        : key(name), schema(layout) {
        if (!model.data || model.length < 1024 || model.length > 32*1024*1024)
            throw std::invalid_argument("Model length");
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(2);
        options.SetInterOpNumThreads(1);
        options.AddConfigEntry("session.intra_op.allow_spinning","0");
        session = Ort::Session(env,model.data,model.length,options);
        if (session.GetInputCount() != 1 || session.GetOutputCount() != layout.size())
            throw std::invalid_argument("Model binding count");
        Ort::AllocatorWithDefaultOptions alloc;
        Output in{name,{1,3,size,size}};
        check(session.GetInputTypeInfo(0),session.GetInputNameAllocated(0,alloc).get(),in);
        for (size_t i = 0; i < layout.size(); ++i) {
            const auto& node = layout[i];
            check(session.GetOutputTypeInfo(i),session.GetOutputNameAllocated(i,alloc).get(),node);
            names.push_back(node.name);
        }
        if (size > 0) reshape(size,size);
    }
    void reshape(int w, int h) {
        if (w == width && h == height) return;
        if (w < 1 || h < 1 || w > 640 || h > 640)
            throw std::invalid_argument("Frame shape");
        width = height = 0;
        tensor = Ort::Value{nullptr};
        input.resize(w*h*3);
        const int64_t dims[] = {1,3,h,w};
        tensor = Ort::Value::CreateTensor<float>(memory,input.data(),input.size(),dims,4);
        Ort::AllocatorWithDefaultOptions alloc;
        rawOutputs.clear();
        outputs.clear();
        for (size_t i = 0; i < schema.size(); ++i) {
            auto shape = schema[i].shape;
            if (shape[1] < 0) {
                int stride = 8 << (i%3);
                shape[1] = (w/stride)*(h/stride);
            }
            outputs.emplace_back(Ort::Value::CreateTensor<float>(alloc,shape.data(),shape.size()));
            auto& out = outputs.back();
            rawOutputs.emplace_back(out.GetTensorMutableData<float>(),
                                    out.GetTensorTypeAndShapeInfo().GetElementCount());
        }
        width = w;
        height = h;
    }
    void run() {
        session.Run(Ort::RunOptions{nullptr},&key,&tensor,1,names.data(),outputs.data(),outputs.size());
    }
    const float* output(size_t i = 0) const { return rawOutputs.at(i).first; }
    // No ORT calls in failure cleanup: a session exception must never cause
    // another exception during stack unwinding.
    void clear() noexcept {
        std::fill(input.begin(),input.end(),0.f);
        for (auto [buffer,count]:rawOutputs) std::fill_n(buffer,count,0.f);
    }
};

struct Pipeline::State {
    Ort::Env env{ORT_LOGGING_LEVEL_FATAL,"MovePassRange"};
    Network detector, detail, sface, pad;
    std::atomic_flag busy = ATOMIC_FLAG_INIT;
    State(File finder, File encoder, File classifier);
    std::vector<Face> detect(Frame, View, bool crop = false, bool mirror = false);
    Issue align(Frame, Observation&, bool enrollment);
    void encode(Frame, Observation&);
};
} // namespace mv
