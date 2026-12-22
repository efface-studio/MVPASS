import Foundation
import CryptoKit

final class Embedder {
    private let model: OpaquePointer

    init() throws {
        guard let url = Bundle.main.url(forResource: "face_recognition_sface_2021dec_int8", withExtension: "onnx"),
              let bytes = try? Data(contentsOf: url, options: .mappedIfSafe),
              SHA256.hash(data: bytes).map({ String(format: "%02x", $0) }).joined()
                == "2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a",
              let handle = url.path.withCString({ FPCreate($0) }) else { throw Retry("model") }
        model = handle
    }

    deinit { FPDestroy(model) }

    func extract(_ rgb: [Float]) throws -> Vector {
        var output = [Float](repeating: 0, count: dim)
        guard FPEmbed(model, rgb, rgb.count, &output, dim) else { throw Retry("model") }
        return try Vector(output)
    }
}
