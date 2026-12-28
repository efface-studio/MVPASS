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
