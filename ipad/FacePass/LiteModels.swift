import CryptoKit
import Foundation
import TensorFlowLite

extension Data {
    var sha256: String { SHA256.hash(data: self).map { String(format: "%02x", $0) }.joined() }
}

private final class TensorModel {
    let runtime: Interpreter
    let outputs: Int

    init(_ weights: Data, hash: String, shape: [Int], outputs: Int) throws {
        guard weights.sha256 == hash else { throw Retry("model") }
        var options = Interpreter.Options()
        options.threadCount = 2
        runtime = try Interpreter(modelData: weights, options: options)
        try runtime.allocateTensors()
        let input = try runtime.input(at: 0)
        let output = try runtime.output(at: 0)
        guard runtime.inputTensorCount == 1, runtime.outputTensorCount == 1,
              input.dataType == .float32, output.dataType == .float32,
              input.shape.dimensions == shape, output.shape.dimensions == [1, outputs]
        else { throw Retry("model") }
        self.outputs = outputs
    }

    func run(_ frames: [[Float]]) throws -> [Float] {
        var data = Data(capacity: pixelCount * frames.count * 4)
        defer { data.resetBytes(in: data.startIndex..<data.endIndex) }
        for frame in frames {
            guard frame.count == pixelCount else { throw Retry("model") }
            frame.withUnsafeBytes { data.append(contentsOf: $0) }
        }
        try runtime.copy(data, toInputAt: 0)
        try runtime.invoke()
        let result = try runtime.output(at: 0).data
        guard result.count == outputs * 4 else { throw Retry("model") }
        return result.withUnsafeBytes { raw in
            (0..<outputs).map { raw.loadUnaligned(fromByteOffset: $0*4, as: Float.self) }
        }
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
