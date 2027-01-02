import Foundation

/// Synthetic comparison arm only. The direct arm records LocalMatch's result
/// unchanged. In a timed session CaptureProof also requires that direct match.
enum RegionMatch {
    static func assess(_ probes: [PairedView], against gallery: [PairedTemplate]) -> PairedMatch {
        // Reuse the same continuity and measurement guards as the paired arm.
        let paired = PairedMatch.assess(probes, against: gallery)
        switch paired.reason {
        case "match", "ambiguous", "unknown": break
        default: return paired
        }
        guard RegionTrack.consistent(probes), let group = try? RegionSupport.Group(probes) else {
            return PairedMatch(reason: "changed", index: nil, scores: paired.scores)
        }
        let values = gallery.map { RegionSupport(probes: group, template: $0) }
        let scores = values.map(\.score)
        func reject(_ reason: String) -> PairedMatch {
            PairedMatch(reason: reason, index: nil, scores: scores)
        }
        let inputs = probes.map(\.direct)
        let direct = LocalMatch.identify(inputs, gallery: gallery.map(\.originals))
        guard direct.reason != .changed else { return reject("changed") }
        guard let best = scores.indices.max(by: { scores[$0] < scores[$1] }) else {
            return reject("empty")
        }

        // No nearest-neighbour fallback. A credible conflict in one frame,
        // or a lower-ranked template which also qualifies, needs review.
        let winner = values[best]
        if winner.score < winner.minimum {
            let conflict = values.contains { value in
                value.score >= value.minimum || value.frames.contains { $0 >= value.minimum }
            }
            return reject(conflict ? "ambiguous" : "unknown")
        }
        let margin = LocalMatch.separation
        let floor = PairedTemplate.minimumSupport - margin
        guard direct.reason != .unknown, direct.index == nil || direct.index == best,
            LocalMatch.identify(inputs, gallery: [gallery[best].originals]).index == 0,
            winner.frames.allSatisfy({ $0 >= floor })
        else { return reject("ambiguous") }

        let support = inputs.map { LocalMatch.support($0, against: gallery[best].originals).majority }
        for i in values.indices where i != best {
            let rival = values[i]
            // Explicit diagnostic difference: compare like-for-like direct
            // majorities, then require the pooled and frame-wise primary and
            // projected gaps as well. Competing passes are never tie-broken.
            guard rival.score < rival.minimum,
                winner.primary - rival.primary >= margin,
                winner.score - rival.score >= margin
            else { return reject("ambiguous") }
            for j in inputs.indices {
                let other = LocalMatch.support(inputs[j], against: gallery[i].originals)
                guard support[j] - other.majority >= margin,
                    winner.rawFrames[j] - rival.rawFrames[j] >= margin,
                    winner.frames[j] - rival.frames[j] >= margin
                else { return reject("ambiguous") }
            }
        }
        #if MVPASS_ARC_REPLAY
            if ArcReference.usesTurn(probes) {
                switch ArcEvidence.check(
                    winner.arcEvidence, floor: PairedTemplate.minimumSupport, margin: margin)
                {
                case .incompatible: return reject("unknown")
                case .inconclusive: return reject("ambiguous")
                case .consistent: break
                }
            }
        #endif
        return PairedMatch(reason: "match", index: best, scores: scores)
    }
}
