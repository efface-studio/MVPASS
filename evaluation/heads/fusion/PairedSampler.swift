import AVFoundation
import Foundation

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
                var windows = NativeDetail.Windows(image)
                var face = faces[i]
                center = Int(face.center.x.rounded())
                width = Int(face.width.rounded())
                let quality = TrialAlignment()
                var trackingWidth = face.width
                let compact = !enrolling && (tiled || quality.distance(face, width: rgb.width) == "closer")
                func record(_ pixels: inout [Float], compact: Bool) throws {
                    defer {
                        _ = pixels.withUnsafeMutableBytes {
                            $0.initializeMemory(as: UInt8.self, repeating: 0)
                        }
                    }
                    _ = try TrialQuality.score(pixels)
                    result = try PairedView(
                        face: face, pixels: pixels, model: embedder, compact: compact,
                        trackingWidth: trackingWidth)
                    ready = RGBPresence.Reading(faces[i])?.atRest == true
                    score = decimal(Double(try pad.score(face, rgb)))
                }
                #if MVPASS_ARC_REPLAY
                    // The extra reference stream is an explicit part of capture.
                    // Never infer the probe's direction from its test label.
                    if compact && n == 1 {
                        face = try NativeDetail.recenter(face, windows: &windows)
                    }
                    let extra = enrolling && e.dataset.hasPrefix("arc-")
                    if extra && n != 1 { throw Retry("crowd") }
                    if !enrolling || extra, n == 1,
                        var turn = try ObliqueProjection.proposed(image, face: face, compact: compact)
                    {
                        let context =
                            abs(turn.degrees) > 35
                            && NativeDetail.eyeSpan(face) >= TrialAlignment.minimumEyeSpan
                        (face, trackingWidth) = try NativeDetail.measured(
                            face, windows: &windows, includeContext: context,
                            verifyPair: turn.verifyPair, ratios: turn.comparisonRatios)
                        try turn.refine(face, imageWidth: rgb.width)
                        if enrolling && turn.compact { throw Retry("closer") }
                        face.yaw = turn.degrees
                        var pixels = try rgb.align(face, turn, border: .sfaceContext)
                        try record(&pixels, compact: turn.compact)
                        return
                    }
                #endif
                if compact {
                    guard n == 1 else { throw Retry("crowd") }
                    (face, trackingWidth) = try NativeDetail.measured(face, windows: &windows)
                } else if let issue = quality.distance(face, width: rgb.width) {
                    throw Retry(issue)
                }
                let pose = try TrialPose(face)
                if !face.yaw.isFinite { face.yaw = pose.offset * 65 }
                #if MVPASS_ARC_REPLAY
                    if !enrolling, n == 1,
                        let smooth = ObliqueProjection.transition(face, pose: pose, compact: compact)
                    {
                        var pixels = try rgb.align(face, smooth, border: .sfaceContext)
                        try record(&pixels, compact: compact)
                        return
                    }
                #endif
                var pixels =
                    compact
                    ? try rgb.align(face, NativeDetail(), border: .sfaceContext)
                    : try rgb.align(face, quality, border: enrolling ? .sfaceEnrollment : .sfaceContext)
                try record(&pixels, compact: compact)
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
