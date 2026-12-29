import Foundation

/// Independent time history for one clip in one sensor mode. Only successful
/// engine output is eligible for insertion in a capture gallery.
struct HeadSession {
    let channel: Observation
    let enrolling: Bool
    private var rgbFlow: RGBSession
    private var capture: CircularEnrollment
    private var scan: AttendanceScan
    private(set) var samples: [Vector] = []
    private(set) var result: LocalMatch?
    private(set) var status = "unfinished"

    init(_ mode: Observation, enrolling: Bool, roster: Roster) {
        channel = mode
        self.enrolling = enrolling
        rgbFlow = RGBSession(enrolling: enrolling, gallery: roster.views)
        capture = CircularEnrollment(gallery: roster.views)
        scan = AttendanceScan(gallery: roster.views)
    }

    var directionCounts: [Int] {
        let progress = channel == .rgb ? rgbFlow.guide : capture.guide
        return [progress.front] + RotationGuide.turns.map { progress.counts[$0] ?? 0 }
    }

    mutating func observe(_ frame: Exposure, source: String, sampler: Sampler) throws {
        let image = try sampler.decoder.decode(frame)
        let grid = channel == .rgb ? [] : try channel.load(frame)
        let now = frame.ms + 1000
        let started = DispatchTime.now().uptimeNanoseconds
        var count = 0
        do {
            try withTrialFrame(image, enrollment: enrolling, motionCheck: channel == .rgb) { faces, rgb in
                count = faces.count
                if channel == .rgb {
                    result = try rgbFlow.frame(
                        faces, rgb: rgb, now: now, assess: sampler.pad.score,
                        extract: sampler.embedder.extract)
                    if rgbFlow.status.step == .registered { samples = rgbFlow.samples }
                } else {
                    try withVirtualSurface(grid) { surface in
                        if enrolling {
                            try capture.frame(
                                faces, rgb: rgb, surface: surface, now: now,
                                extract: sampler.embedder.extract)
                            if capture.status.step == .registered { samples = capture.samples }
                        } else {
                            result = try scan.frame(
                                faces, rgb: rgb, surface: surface, now: now,
                                extract: sampler.embedder.extract)
                        }
                    }
                }
            }
            if let result { status = String(describing: result.reason) }
            if !samples.isEmpty { status = "registered" }
        } catch let issue as Retry {
            guard ["enrolled", "similar", "inconsistent", "presentation"].contains(issue.reason) else {
                throw issue
            }
            status = issue.reason
        }
        let elapsed = Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6
        let color = channel == .rgb
        let guide = color ? rgbFlow.guide : capture.guide
        let hint =
            color
            ? rgbFlow.status.instruction : (enrolling ? capture.status.instruction : scan.status.instruction)
        let front = color ? rgbFlow.preparation?.percent ?? guide.frontPercent : guide.frontPercent
        let detail =
            color
            ? (rgbFlow.challenge != nil ? "prompt" : "-")
            : (enrolling
                ? capture.status.captureCheck ?? "-" : scan.depthCheck.map { String(describing: $0) } ?? "-")
        evidence(
            "T", frame.dataset, frame.key, channel.rawValue, source, frame.ms, count,
            enrolling ? front : -1, enrolling ? guide.percent : -1, detail, hint, decimal(elapsed))
    }
}
