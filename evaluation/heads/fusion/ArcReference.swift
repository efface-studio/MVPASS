import Foundation

/// An additional, measured reference bank. It may be used only for a
/// three-frame oblique track. Standard enrollment is still necessary.
struct ArcReference {
    let oblique: PairedTemplate?
    let reason: String

    static func bank(
        base: [PairedView], first: [PairedView], second: [PairedView]
    ) -> (String, [PairedView]?) {
        guard first.count == 5, second.count == 5 else { return ("incomplete", nil) }
        guard base.count == 5 else { return ("missing-base", nil) }
        guard !first.contains(where: \.compact), !second.contains(where: \.compact),
            LocalMatch.consistent(base.map(\.direct)),
            LocalMatch.consistent(first.map(\.direct)), LocalMatch.consistent(second.map(\.direct))
        else { return ("inconsistent", nil) }

        // Use signed observations and temporal positions, never the requested
        // direction, expected name, or likelihood of matching a probe.
        let (a, b) = first[4].turn < second[4].turn ? (first, second) : (second, first)
        guard a.suffix(2).allSatisfy({ $0.turn < -0.28 }),
            b.suffix(2).allSatisfy({ $0.turn > 0.28 }),
            a.allSatisfy({ $0.turn < 0 }), b.allSatisfy({ $0.turn > 0 })
        else { return ("direction", nil) }

        func continuous(_ track: [PairedView], anchor: PairedView) -> Bool {
            // Endpoints need two supporting observations, too. A single
            // plausible transition at the beginning or end is insufficient.
            let chain = [anchor] + track
            guard RegionTrack.continuousTurn(chain) else { return false }
            return zip(chain, track).allSatisfy { previous, current in
                previous.pairedCosine(current) >= PairedTemplate.minimumSupport
                    && previous.direct.similarity(current.direct) >= LocalMatch.reference
            }
        }
        guard continuous(a, anchor: base[1]), continuous(b, anchor: base[2])
        else { return ("changed", nil) }

        // The two independent angles in each direction replace, not append
        // to, the frontal bank's directional votes. Its tilt views remain
        // available to ordinary probes. Never score both banks and pick one.
        let views = [base[0], a[2], b[2], a[4], b[4]]
        guard LocalMatch.consistent(views.map(\.direct)) else { return ("anchor", nil) }
        return ("confirmed", views)
    }

    init(_ base: [PairedView], sweeps: [[PairedView]]) throws {
        guard sweeps.count <= 2 else { throw Retry("duplicate-sweep") }
        guard sweeps.count == 2 else {
            reason = "missing"
            oblique = nil
            return
        }
        let (why, observations) = Self.bank(base: base, first: sweeps[0], second: sweeps[1])
        reason = why
        oblique = try observations.map(PairedTemplate.init)
    }

    static func usesTurn(_ probes: [PairedView]) -> Bool {
        probes.count == 3
            && (probes.allSatisfy({ $0.turn < -0.32 })
                || probes.allSatisfy({ $0.turn > 0.32 }))
    }
}
