import Foundation

/// One measurement has two orientations. They share a timestamp and cannot
/// count as two votes, two people, or an additional liveness observation.
struct PairedView {
    #if MVPASS_ARC_REPLAY
        let turn: Double
    #endif
    let direct: Vector
    let reflected: Vector
    let lowDirect: Vector
    let lowReflected: Vector
    let eyeAttenuated: Vector
    #if MVPASS_SUPPORT_REPLAY
        let regions: RegionView
    #endif
    let center: Point
    let width: Double
    let compact: Bool
}

extension PairedView {
    init(face: Face, pixels: [Float], model: Embedder, compact: Bool, trackingWidth: Double? = nil) throws {
        guard pixels.count == pixelCount else { throw Retry("vector") }
        #if MVPASS_ARC_REPLAY
            guard let offset = face.noseOffset else { throw Retry("landmarks") }
            turn = offset
        #endif
        self.width = trackingWidth ?? face.width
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
        var band = try AlignedBand.lowPass(pixels)
        defer {
            _ = band.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
        }
        lowDirect = try model.extract(band)
        var mirroredBand = try AlignedBand.lowPass(flipped)
        defer {
            _ = mirroredBand.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
        }
        lowReflected = try model.extract(mirroredBand)
        #if MVPASS_SUPPORT_REPLAY
            regions = try RegionView(band: band, model: model)
        #endif
        // The auxiliary view shares the same crop, timestamp, and model.
        // Reuse the aligned band only after keeping its unaltered embedding.
        try AlignedBand.attenuateEyewear(&band)
        eyeAttenuated = try model.extract(band)
    }
}
