import Foundation

struct PairedTemplate {
    let originals: [Vector]
    private let references: [PairedView]
    private let centroidLength: Double

    // Concatenate the four unit vectors with equal weights. Compute the norm
    // of their five-pose mean from its Gram matrix, keeping Vector opaque.
    init(_ references: [PairedView]) throws {
        guard references.count == 5 else { throw Retry("incomplete") }
        var sum = 0.0
        for a in references {
            for b in references { sum += a.pairedCosine(b) }
        }
        let length = sqrt(sum) / Double(references.count)
        guard length.isFinite, length > 0 else { throw Retry("vector") }
        centroidLength = length
        self.references = references
        originals = references.map(\.direct)
    }

    func support(_ probe: PairedView) -> Double {
        var sum = 0.0
        var peak = -1.0
        for view in references {
            let cosine = probe.pairedCosine(view)
            peak = max(peak, cosine)
            sum += cosine
        }
        // The best pose contributes at most half. Similarity to the unit
        // centroid requires support across the other captured poses as well.
        let centroid = sum / (Double(references.count) * centroidLength)
        return (peak + min(1, max(-1, centroid))) / 2
    }
}

extension PairedView {
    fileprivate func pairedCosine(_ other: PairedView) -> Double {
        let native = direct.similarity(other.direct) + reflected.similarity(other.reflected)
        let low = lowDirect.similarity(other.lowDirect) + lowReflected.similarity(other.lowReflected)
        return (native + low) / 4
    }
}

struct PairedMatch {
    let reason: String
    let index: Int?
    let scores: [Double]

    static func assess(_ probes: [PairedView], against gallery: [PairedTemplate]) -> PairedMatch {
        guard probes.count == 3 else {
            return PairedMatch(reason: "incomplete", index: nil, scores: [])
        }
        guard !gallery.isEmpty else { return PairedMatch(reason: "empty", index: nil, scores: []) }
        let frames = probes.map { probe in gallery.map { $0.support(probe) } }
        let scores = gallery.indices.map { i in frames.map { $0[i] }.sorted()[1] }
        func reject(_ reason: String) -> PairedMatch {
            PairedMatch(reason: reason, index: nil, scores: scores)
        }
        for i in 1..<probes.count {
            for j in 0..<i {
                let a = probes[i]
                let b = probes[j]
                let width = min(a.width, b.width)
                let minimum = a.compact || b.compact ? 0.65 : LocalMatch.reference
                guard abs(a.width - b.width) <= width * 0.35,
                    hypot(a.center.x - b.center.x, a.center.y - b.center.y) <= width * 0.35,
                    a.direct.similarity(b.direct) >= minimum,
                    a.reflected.similarity(b.reflected) >= minimum,
                    a.lowDirect.similarity(b.lowDirect) >= minimum,
                    a.lowReflected.similarity(b.lowReflected) >= minimum
                else { return reject("changed") }
            }
        }
        // Stronger supplementary gate for this fixture study only. The
        // original direct-orientation matcher must still pass independently.
        let required = 0.75
        guard let best = scores.indices.max(by: { scores[$0] < scores[$1] }) else {
            return reject("empty")
        }
        if scores[best] < required {
            let conflicting = frames.contains { frame in frame.contains { $0 >= required } }
            return reject(conflicting ? "ambiguous" : "unknown")
        }
        let candidate = LocalMatch.identify(probes.map(\.direct), gallery: gallery.map(\.originals))
        guard candidate.index == best else { return reject("ambiguous") }
        for frame in frames {
            guard frame[best] >= required - LocalMatch.separation,
                frame.indices.allSatisfy({ $0 == best || frame[best] - frame[$0] >= LocalMatch.separation })
            else { return reject("ambiguous") }
        }
        return PairedMatch(reason: "match", index: best, scores: scores)
    }
}
