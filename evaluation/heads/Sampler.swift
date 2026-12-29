import AVFoundation
import Foundation

final class Sampler {
    let decoder = Decoder()
    let embedder: Embedder
    let pad: PresentationModel

    init() throws {
        embedder = try Embedder()
        pad = try PresentationModel()
    }

    func sample(_ e: Exposure) throws -> Vector? {
        let enrolling = e.task == "reference"
        let image = try decoder.decode(e)
        var n = 0
        var ready = false
        var width = 0
        var center = -1
        var result: Vector?
        var score = "-"
        var phase = "ok"
        let started = DispatchTime.now().uptimeNanoseconds
        do {
            try withTrialFrame(image, enrollment: enrolling, motionCheck: true) { faces, rgb in
                n = faces.count
                guard let i = RGBSession.foreground(faces) else { throw Retry(n == 0 ? "none" : "crowd") }
                var face = faces[i]
                center = Int(face.center.x.rounded())
                width = Int(face.width.rounded())
                let quality = TrialAlignment()
                if let issue = quality.distance(face, width: rgb.width) { throw Retry(issue) }
                let pose = try TrialPose(face)
                if !face.yaw.isFinite { face.yaw = pose.offset * 65 }
                var pixels = try rgb.align(face, quality, border: enrolling ? .sfaceEnrollment : .sfaceContext)
                defer {
                    _ = pixels.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
                }
                _ = try TrialQuality.score(pixels)
                result = try embedder.extract(pixels)
                ready = RGBPresence.Reading(faces[i])?.atRest == true
                score = decimal(Double(try pad.score(face, rgb)))
            }
        } catch let issue as Retry {
            guard issue.reason != "model" else { throw issue }
            phase = issue.reason
        }
        let ms = Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6
        evidence(
            "F", e.dataset, e.key, n, width, center, phase, result == nil ? 0 : 1, ready ? 1 : 0, score,
            decimal(ms))
        return result
    }
}
