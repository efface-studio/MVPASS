import AVFoundation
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

extension Sampler {
    func paired(_ e: Exposure) throws -> PairedView? {
        let enrolling = e.task == "reference"
        let image = try decoder.decode(e)
        var n = 0
        var width = 0
        var center = -1
        var ready = false
        var result: PairedView?
        var score = "-"
        var phase = "ok"
        let started = DispatchTime.now().uptimeNanoseconds
        do {
            try withTrialFrame(image, enrollment: enrolling, motionCheck: true) { primary, rgb in
                let tiled = primary.isEmpty && !enrolling
                let faces = tiled ? try NativeDetail.search(image) : primary
                n = faces.count
                guard let i = RGBSession.foreground(faces), !tiled || n == 1
                else { throw Retry(n == 0 ? "none" : "crowd") }
                var face = faces[i]
                center = Int(face.center.x.rounded())
                width = Int(face.width.rounded())
                let quality = TrialAlignment()
                let compact = !enrolling && (tiled || quality.distance(face, width: rgb.width) == "closer")
                if compact {
                    guard n == 1 else { throw Retry("crowd") }
                    face = try NativeDetail.measured(face, image: image)
                } else if let issue = quality.distance(face, width: rgb.width) {
                    throw Retry(issue)
                }
                let pose = try TrialPose(face)
                if !face.yaw.isFinite { face.yaw = pose.offset * 65 }
                var pixels =
                    compact
                    ? try rgb.align(face, NativeDetail(), border: .sfaceContext)
                    : try rgb.align(face, quality, border: enrolling ? .sfaceEnrollment : .sfaceContext)
                defer {
                    _ = pixels.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
                }
                _ = try TrialQuality.score(pixels)
                result = try PairedView(face: face, pixels: pixels, model: embedder, compact: compact)
                ready = RGBPresence.Reading(faces[i])?.atRest == true
                score = decimal(Double(try pad.score(face, rgb)))
            }
        } catch let issue as Retry {
            guard issue.reason != "model" else { throw issue }
            phase = issue.reason
        }
        let ms = Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6
        evidence(
            "F", e.dataset, e.key, n, width, center, phase, result == nil ? 0 : 1,
            ready ? 1 : 0, score, decimal(ms))
        return result
    }
}
