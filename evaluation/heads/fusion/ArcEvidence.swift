import Foundation

/// Veto an oblique candidate if agreement depends on removing facial detail.
/// These are correlations from the same frame, not additional liveness votes.
struct ArcEvidence {
    let interior: Double
    let partial: Double

    enum Verdict: Equatable {
        case consistent
        case inconclusive
        case incompatible
    }

    static func check(_ frames: [Self], floor: Double, margin: Double) -> Verdict {
        guard frames.count == 3, margin.isFinite, floor.isFinite,
            margin > 0, margin < floor, floor <= 1,
            frames.allSatisfy({
                $0.interior.isFinite && $0.partial.isFinite
                    && abs($0.interior) <= 1.00001 && abs($0.partial) <= 1.00001
            })
        else { return .inconclusive }
        // The interior and partial measurements each get their own uncertainty
        // margin. A weak interior alone is insufficient to reject a visitor.
        let deficits = frames.map { $0.partial - $0.interior }
        if frames.allSatisfy({ $0.interior < floor - margin })
            && deficits.allSatisfy({ $0 > 2 * margin })
        {
            return .incompatible
        }
        if deficits.reduce(0, +) / Double(frames.count) > 2 * margin {
            return .inconclusive
        }
        return .consistent
    }
}
