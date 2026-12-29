import Foundation

struct PairedTemplate {
    static let minimumSupport = 0.75
    let originals: [Vector]
    private let references: [PairedView]
    private let centroidLength: Double
    let requiredSupport: Double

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
        // The mean cosine to the unit centroid is its pre-normalization
        // length r. Use cos(2 acos(r)) as a conservative, label-independent
        // veto for tight templates. Never widen the original acceptance cone.
        requiredSupport = max(Self.minimumSupport, min(1, 2 * length * length - 1))
        self.references = references
        originals = references.map(\.direct)
    }

    private func support(_ cosines: [Double]) -> Double {
        // The best pose contributes at most half. Similarity to the unit
        // centroid requires support across the other captured poses as well.
        let centroid = cosines.reduce(0, +) / (Double(references.count) * centroidLength)
        return (min(1, cosines.max() ?? -1) + min(1, max(-1, centroid))) / 2
    }

    // Sum each pose's dot products before normalization. This is the unit
    // mean of the visit measured against the same reference pose in all
    // frames, not the mean of three independently maximized scores.
    fileprivate func evaluate(_ probes: [PairedView], norm: Double) -> (frames: [Double], visit: Double) {
        let comparisons = probes.map { probe in references.map { probe.pairedCosine($0) } }
        let pooled = references.indices.map { i in
            comparisons.reduce(0.0) { $0 + $1[i] } / norm
        }
        return (comparisons.map(support), support(pooled))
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
        var squared = 0.0
        for a in probes {
            for b in probes { squared += a.pairedCosine(b) }
        }
        guard squared.isFinite, squared > .ulpOfOne else {
            return PairedMatch(
                reason: "changed", index: nil, scores: Array(repeating: 0, count: gallery.count))
        }
        let norm = sqrt(squared)
        let comparison = gallery.map { $0.evaluate(probes, norm: norm) }
        let frames = probes.indices.map { i in comparison.map { $0.frames[i] } }
        let scores = comparison.map(\.visit)
        func reject(_ reason: String) -> PairedMatch {
            PairedMatch(reason: reason, index: nil, scores: scores)
        }
        for i in 1..<probes.count {
            for j in 0..<i {
                let a = probes[i]
                let b = probes[j]
                let width = min(a.width, b.width)
                let minimum = a.compact || b.compact ? 0.65 : LocalMatch.reference
                guard width.isFinite, width > 0, abs(a.width - b.width) <= width * 0.35,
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
        guard let best = scores.indices.max(by: { scores[$0] < scores[$1] }) else {
            return reject("empty")
        }
        if scores[best] < gallery[best].requiredSupport {
            // Do not fall through to a lower-scoring identity with a wider
            // cone. A conflict with any credible frame remains unresolved.
            let conflicting = gallery.indices.contains { i in
                let required = gallery[i].requiredSupport
                return scores[i] >= required || frames.contains { $0[i] >= required }
            }
            return reject(conflicting ? "ambiguous" : "unknown")
        }
        let candidate = LocalMatch.identify(probes.map(\.direct), gallery: gallery.map(\.originals))
        guard candidate.index == best else { return reject("ambiguous") }
        for frame in frames {
            guard frame[best] >= PairedTemplate.minimumSupport - LocalMatch.separation,
                frame.indices.allSatisfy({ $0 == best || frame[best] - frame[$0] >= LocalMatch.separation })
            else { return reject("ambiguous") }
        }
        return PairedMatch(reason: "match", index: best, scores: scores)
    }
}
