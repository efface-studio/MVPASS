import Foundation

/// A fixed band of the same aligned crop. Reducing high-frequency sensor and
/// resampling differences here must not rescue a frame that failed quality.
enum AlignedBand {
    static func lowPass(_ pixels: [Float]) throws -> [Float] {
        guard pixels.count == pixelCount else { throw Retry("vector") }
        // Separable binomial kernel (1, 4, 6, 4, 1) / 16 in each color channel.
        // Keep the outer two pixels intact instead of synthesizing context.
        func filter(_ source: [Float], into target: inout [Float], stride: Int) {
            for row in 2..<(side - 2) {
                let start = (row * side + 2) * 3
                let end = ((row + 1) * side - 2) * 3
                for i in start..<end {
                    let outer = source[i - 2 * stride] + source[i + 2 * stride]
                    let inner = source[i - stride] + source[i + stride]
                    target[i] = (outer + 4 * inner + 6 * source[i]) / 16
                }
            }
        }
        var horizontal = pixels
        defer {
            _ = horizontal.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
        }
        var result = pixels
        filter(pixels, into: &horizontal, stride: 3)
        filter(horizontal, into: &result, stride: side * 3)
        return result
    }

    /// Additional comparison only. The untouched channels still carry both
    /// eyes, and this crop cannot enter detection, quality or anti-spoofing.
    static func attenuateEyewear(_ pixels: inout [Float]) throws {
        guard pixels.count == pixelCount else { throw Retry("vector") }
        // SFace's 112 px crop places both eyes near row 52. Bias the band
        // slightly up to include the upper rim. In normalized RGB, zero is
        // middle gray. Blend into unchanged rows rather than drawing edges.
        for y in 0..<side {
            let offset = abs(y - 49)
            if offset >= 18 { continue }
            let intensity = Float(max(0, offset - 10)) / 8
            for i in (y * side * 3)..<((y + 1) * side * 3) {
                pixels[i] *= intensity
            }
        }
    }
}
