import CryptoKit
import Foundation
import LiteRT

extension Data {
    var sha256: String { SHA256.hash(data: self).map { String(format: "%02x", $0) }.joined() }
}

private final class TensorModel {
    let runtime: CompiledModel
    let inputs, results: [TensorBuffer]
    let outputs: Int

    init(_ weights: Data, hash: String, shape: [Int], outputs: Int) throws {
        guard weights.sha256 == hash else { throw Retry("model") }
        let options = try LiteRT.Options()
        try options.setHardwareAccelerators([.cpu])
        let cpu = try CpuOptions()
        try cpu.setNumThreads(2)
        try options.addConcreteOptions(cpu)
        runtime = try CompiledModel(data: weights, environment: LiteRT.Environment(), options: options)
        let input = try runtime.inputTensorType(inputIndex: 0)
        let output = try runtime.outputTensorType(outputIndex: 0)
        guard try runtime.inputCount() == 1, try runtime.outputCount() == 1,
              input.elementType == .float32, output.elementType == .float32,
              input.layout.dimensions == shape, output.layout.dimensions == [1, outputs]
        else { throw Retry("model") }
        inputs = try runtime.createInputBuffers()
        results = try runtime.createOutputBuffers()
        self.outputs = outputs
    }

    func run(_ frames: [[Float]]) throws -> [Float] {
        var data = Data(capacity: pixelCount * frames.count * 4)
        defer { data.resetBytes(in: data.startIndex..<data.endIndex) }
        for frame in frames {
            guard frame.count == pixelCount else { throw Retry("model") }
            frame.withUnsafeBytes { data.append(contentsOf: $0) }
        }
        try inputs[0].write(data)
        try runtime.run(inputs: inputs, outputs: results)
        let result: [Float] = try results[0].read()
        guard result.count == outputs else { throw Retry("model") }
        return result
    }
}

final class LiteModels: Models {
    private let temporal, encoder: TensorModel
    init(_ profile: Profile, embedding: Data, pad: Data) throws {
        temporal = try TensorModel(pad, hash: profile.padHash, shape: [1, profile.frames, side, side, 3], outputs: 1)
        encoder = try TensorModel(embedding, hash: profile.embeddingHash, shape: [1, side, side, 3], outputs: dim)
    }
    func live(_ frames: [[Float]]) throws -> Double { Double(try temporal.run(frames)[0]) }
    func extract(_ rgb: [Float]) throws -> Vector { try Vector(encoder.run([rgb])) }
}
