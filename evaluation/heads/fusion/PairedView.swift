import Foundation

/// One measurement has two orientations. They share a timestamp and cannot
/// count as two votes, two people, or an additional liveness observation.
struct PairedView {
    let direct: Vector
    let reflected: Vector
    let center: Point
    let width: Double
    let compact: Bool
}

extension PairedView {
    init(face: Face, pixels: [Float], model: Embedder, compact: Bool) throws {
        self.width = face.width
        self.center = face.center
        self.compact = compact
        direct = try model.extract(pixels)
        var flipped = [Float](repeating: 0, count: pixelCount)
        defer {
            _ = flipped.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
        }
        for y in 0..<side {
            for x in 0..<side {
                let a = (y * side + x) * 3
                let b = (y * side + side - 1 - x) * 3
                flipped[a] = pixels[b]
                flipped[a + 1] = pixels[b + 1]
                flipped[a + 2] = pixels[b + 2]
            }
        }
        reflected = try model.extract(flipped)
    }
}
