import Foundation

/// One continuous foreground track only. Called after image quality, exposure
/// de-duplication and identity consistency, before any template can be used.
struct PresentationCheck {
    private var last: Int64?
    private var initial = 0
    private var recent: [Float] = []
    private var count = 0
    private var positive = 0
    private var turned = 0

    enum Phase { case front, action, turn, capture }

    // No inference result is ever reused for a template or identity probe.
    // During the prompt cap inference cadence to keep Vision responsive.
    mutating func observe(at now: Int64, phase: Phase,
                          score: () throws -> Float) throws -> Bool {
        if let last {
            guard now > last, now-last <= 620 else { throw Retry("presentation") }
            if (phase == .action || phase == .front) && now-last < 75 { return false }
        }
        let value = try score()
        guard (0...1).contains(value) else { throw Retry("model") }
        last = now
        count += 1
        if value >= 0.70 {
            positive += 1
            if phase == .front { initial += 1 }
            if phase == .turn { turned += 1 }
        }
        if recent.count == 9 { recent.removeFirst() }
        recent.append(value)
        // Sustained low evidence cannot be erased by a later high score.
        if recent.count >= 5 && recent.suffix(5).allSatisfy({ $0 < 0.45 }) {
            throw Retry("presentation")
        }
        return value >= 0.60
    }

    // Provisional, fail-closed policy for the approved RGB pilot. Scores are
    // not probabilities of successful identification. They do not replace
    // the timed prompts, multi-view depth, or the independent SFace match.
    var supported: Bool {
        guard count >= 6, initial >= 1, turned >= 2, positive*3 >= count*2,
              recent.suffix(3).filter({ $0 >= 0.70 }).count >= 2 else { return false }
        return recent.sorted()[(recent.count-1)/2] >= 0.78
    }
}

/// RGB tablet attendance only. Scores belong to the same unwarped exposure.
/// A still subject needs strong agreement from both independent networks.
/// Lower-confidence motion needs consistent non-planar relief on two views.
struct TabletPresence {
    private struct Exposure {
        let vector: Vector
        let context: Float
        let crop: Float
        let pose: RGBPresence.Reading?
        var strong: Bool { context >= 0.90 && crop >= 0.90 }
    }
    private var frames: [Exposure] = []
    private var failures = 0
    private var last: Int64?
    var percent: Int { min(90,frames.count*33) }

    func due(_ now: Int64) -> Bool {
        guard let last else { return true }
        return now-last >= AttendanceScan.probeSpacing
    }

    mutating func observe(_ face: Face, vector: Vector, at now: Int64,
                          context: Float, crop: Float) throws -> [Vector]? {
        guard (0...1).contains(context), (0...1).contains(crop) else { throw Retry("model") }
        if let last, now <= last || now-last > 520 { self = TabletPresence() }
        guard due(now) else { return nil }
        last = now
        guard context >= 0.70, crop > 0.50 else {
            frames.removeAll()
            failures += 1
            if failures >= 3 { throw Retry("presentation") }
            return nil
        }
        failures = 0
        if frames.count == 3 { frames.removeFirst() }
        frames.append(Exposure(vector:vector,context:context,crop:crop,pose:RGBPresence.Reading(face)))
        guard frames.count == 3 else { return nil }
        let probes = frames.map(\.vector)
        if frames.allSatisfy({ $0.context >= 0.78 && $0.crop >= 0.80 }),
           frames.filter(\.strong).count >= 2 { return probes }
        guard frames.filter({ $0.context >= 0.78 && $0.crop >= 0.80 }).count >= 2,
              let origin = frames[0].pose, let middle = frames[1].pose, let end = frames[2].pose
        else { return nil }
        for side in [RGBPresence.Cue.left,.right] {
            if let a = RelativeDepth(front:origin,turned:middle,side:side),
               let b = RelativeDepth(front:origin,turned:end,side:side), a.agrees(with:b) { return probes }
        }
        return nil
    }
}
