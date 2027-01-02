import Foundation

extension NeutralCadence {
    /// Run exactly one enrollment transition on the live state. A frame
    /// rejected by the engine always takes effect, including loss of track,
    /// insufficient depth, identity conflicts and interrupted progress.
    mutating func advance(
        _ enrollment: inout CircularEnrollment, faces: [Face], rgb: RgbFrame,
        surface: DepthSurface?, now: Int64, extract: ([Float], Bool) throws -> Vector
    ) throws -> Bool {
        if enrollment.guide.ready {
            try enrollment.frame(faces, rgb: rgb, surface: surface, now: now) {
                try extract($0, false)
            }
            return true
        }
        let pose = faces.count == 1 ? try? TrialPose(faces[0]) : nil
        let admit = allows(pose.map { ($0.offset, $0.vertical) }, at: now)
        let before = enrollment.guide.front
        var next = enrollment
        do {
            try next.frame(faces, rgb: rgb, surface: surface, now: now) {
                try extract($0, !admit)
            }
        } catch {
            enrollment = next
            throw error
        }
        if next.guide.front > before {
            guard next.guide.front == before + 1, next.status.step == .register else {
                throw Retry("unexpected-front-transition")
            }
            // An additional veto only. A held measurement contributes no
            // features or previous depth evidence to the next observation.
            guard admit else { return false }
            record(at: now)
        }
        enrollment = next
        return true
    }
}
