import Foundation

/// Correlated checks on one aligned observation. These projections never
/// count as additional frames or substitute for measured liveness.
struct RegionView {
    let upper: [Double]
    let nose: [Double]
    let oval: Vector
    let broad: Vector
    let translucent: Vector
    let balanced: Vector
    let balancedBroad: Vector
    let reflectedBand: Vector
    let eyePair: (direct: Vector, reversed: Vector)
    let lowerPair: (direct: Vector, reversed: Vector)

    #if MVPASS_SUPPORT_TEST
        init(texture: [Double], inner: Vector, suppressed: Vector, translucent: Vector) {
            upper = texture
            nose = texture
            oval = inner
            balanced = inner
            broad = suppressed
            balancedBroad = suppressed
            reflectedBand = suppressed
            eyePair = (suppressed, suppressed)
            lowerPair = (suppressed, suppressed)
            self.translucent = translucent
        }
    #endif

    init(band: [Float], model: Embedder) throws {
        guard side == 112, band.count == pixelCount, band.allSatisfy(\.isFinite) else {
            throw Retry("vector")
        }
        func luma(_ x: Int, _ y: Int) -> Double {
            let i = (y * side + x) * 3
            return Double(0.3 * band[i] + 0.6 * band[i + 1] + 0.1 * band[i + 2])
        }
        // Normalized gradient orientation in the eye and nose strips.
        // The small denominator floor damps noise on nearly flat patches.
        func texture(x0: Int, y0: Int, width: Int, height: Int) throws -> [Double] {
            var values = [Double]()
            values.reserveCapacity(width * height / 8)
            for y in stride(from: y0, to: y0 + height, by: 4) {
                for x in stride(from: x0, to: x0 + width, by: 4) {
                    let dx = luma(x + 3, y) - luma(x - 3, y)
                    let dy = luma(x, y + 3) - luma(x, y - 3)
                    let length = sqrt(0.005 + dx * dx + dy * dy)
                    values.append(dx / length)
                    values.append(dy / length)
                }
            }
            let norm = sqrt(values.reduce(0) { $0 + $1 * $1 })
            guard norm.isFinite, norm > 1e-6 else { throw Retry("vector") }
            for i in values.indices { values[i] /= norm }
            return values
        }
        upper = try texture(x0: 20, y0: 32, width: 72, height: 28)
        nose = try texture(x0: 32, y0: 60, width: 48, height: 24)

        var pixels = [Float](repeating: 0, count: pixelCount)
        defer { _ = pixels.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        func project(_ input: [Float], weight: (Int, Int) -> Float) throws -> Vector {
            for y in 0..<side {
                for x in 0..<side {
                    let w = weight(x, y)
                    let i = (y * side + x) * 3
                    for c in 0..<3 { pixels[i + c] = input[i + c] * w }
                }
            }
            return try model.extract(pixels)
        }
        // Suppress the outer background, hairline and extreme jaw line.
        oval = try project(band) { x, y in
            let dx = (Double(x) - 56) / 40
            let dy = (Double(y) - 62) / 47
            return Float(min(1, max(0, (1.10 - sqrt(dx * dx + dy * dy)) * 5)))
        }
        func attenuation(_ input: [Float], radius: Int, halfWidth: Int, feather: Int, amount: Float)
            throws -> Vector
        {
            try project(input) { x, y in
                let v = Float(max(0, abs(y - 52) - radius)) / Float(feather)
                let u = Float(max(0, abs(x - 56) - halfWidth)) / Float(feather)
                return 1 - amount * (1 - min(1, max(u, v)))
            }
        }
        broad = try attenuation(band, radius: 14, halfWidth: 36, feather: 8, amount: 1)
        translucent = try attenuation(band, radius: 12, halfWidth: 35, feather: 5, amount: 0.5)

        // The other orientation is still the same measured frame. Compute
        // each projection in both orientations, always from the low-pass
        // crop, without storing any image after feature extraction.
        var reversed = [Float](repeating: 0, count: pixelCount)
        defer {
            _ = reversed.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
        }
        for y in 0..<side {
            for x in 0..<side {
                let i = (y * side + x) * 3
                let j = (y * side + side - 1 - x) * 3
                for c in 0..<3 { reversed[i + c] = band[j + c] }
            }
        }
        func projectRows(_ input: [Float], _ signedDistance: (Int) -> Int) throws -> Vector {
            try project(input) { _, y in Float(max(0, min(8, signedDistance(y)))) / 8 }
        }
        func pair(_ signedDistance: (Int) -> Int) throws -> (Vector, Vector) {
            (try projectRows(band, signedDistance), try projectRows(reversed, signedDistance))
        }
        reflectedBand = try projectRows(reversed) { abs($0 - 49) - 10 }
        eyePair = try pair { abs($0 - 52) - 16 }
        lowerPair = try pair { $0 - 62 }

        // Sample exposure in the central face only. Bound the correction so
        // flat backgrounds or clipped highlights cannot create new detail.
        var sum = 0.0
        var squared = 0.0
        var count = 0.0
        for y in stride(from: 28, to: 97, by: 2) {
            for x in stride(from: 24, to: 89, by: 2) {
                let value = luma(x, y)
                sum += value
                squared += value * value
                count += 1
            }
        }
        let mean = sum / count
        let sigma = sqrt(max(0.0001, squared / count - mean * mean))
        let gain = min(2.5, max(0.75, 0.30 / sigma))
        var normalized = band
        defer { _ = normalized.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        for i in band.indices {
            normalized[i] = Float(max(-1, min(1, (Double(band[i]) - mean) * gain + 0.05)))
        }
        balanced = try model.extract(normalized)
        balancedBroad = try attenuation(normalized, radius: 13, halfWidth: 38, feather: 8, amount: 1)
    }
}
