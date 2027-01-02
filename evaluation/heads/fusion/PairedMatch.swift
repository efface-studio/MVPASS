import Foundation

struct PairedTemplate {
    static let minimumSupport = 0.75
    let originals: [Vector]
    private let references: [PairedView]
    #if MVPASS_ENROLLMENT_AUDIT
        var recordedPoses: [PairedView] { references }
    #endif
    private let centroidLength: Double
    private let auxiliaryLength: Double
    let requiredSupport: Double
    #if MVPASS_SUPPORT_REPLAY
        let regions: RegionSupport.Group
    #endif

    // Concatenate the four unit vectors with equal weights. Compute the norm
    // of their five-pose mean from its Gram matrix, keeping Vector opaque.
    init(_ references: [PairedView]) throws {
        guard references.count == 5 else { throw Retry("incomplete") }
        #if MVPASS_SUPPORT_REPLAY
            regions = try RegionSupport.Group(references)
        #endif
        var sum = 0.0
        var auxiliary = 0.0
        for a in references {
            for b in references {
                sum += a.pairedCosine(b)
                auxiliary += a.eyeAttenuated.similarity(b.eyeAttenuated)
            }
        }
        let length = sqrt(sum) / Double(references.count)
        let otherLength = sqrt(auxiliary) / Double(references.count)
        guard length.isFinite, length > 0, otherLength.isFinite, otherLength > 0 else {
            throw Retry("vector")
        }
        centroidLength = length
        auxiliaryLength = otherLength
        // The mean cosine to the unit centroid is its pre-normalization
        // length r. Use cos(2 acos(r)) as a conservative, label-independent
        // veto for tight templates. Never widen the original acceptance cone.
        requiredSupport = max(Self.minimumSupport, min(1, 2 * length * length - 1))
        self.references = references
        originals = references.map(\.direct)
    }

    private func support(_ cosines: [Double], length: Double) -> Double {
        // The best pose contributes at most half. Similarity to the unit
        // centroid requires support across the other captured poses as well.
        let centroid = cosines.reduce(0, +) / (Double(references.count) * length)
        return (min(1, cosines.max() ?? -1) + min(1, max(-1, centroid))) / 2
    }

    // Sum each pose's dot products before normalization. This is the unit
    // mean of the visit measured against the same reference pose in all
    // frames, not the mean of three independently maximized scores.
    private func evidence(_ comparisons: [[Double]], norm: Double, length: Double)
        -> (frames: [Double], visit: Double)
    {
        let pooled = references.indices.map { i in
            comparisons.reduce(0.0) { $0 + $1[i] } / norm
        }
        return (comparisons.map { support($0, length: length) }, support(pooled, length: length))
    }

    fileprivate func evaluate(_ probes: [PairedView], norm: Double, auxiliaryNorm: Double)
        -> (frames: [Double], visit: Double, original: Double)
    {
        let primary = evidence(
            probes.map { probe in references.map { probe.pairedCosine($0) } },
            norm: norm, length: centroidLength)
        let unchanged = (primary.frames, primary.visit, primary.visit)
        guard primary.frames.allSatisfy({ $0 >= Self.minimumSupport - LocalMatch.separation }) else {
            return unchanged
        }
        let auxiliary = evidence(
            probes.map { probe in references.map { probe.eyeAttenuated.similarity($0.eyeAttenuated) } },
            norm: auxiliaryNorm, length: auxiliaryLength)
        // Avoid raising the score of every similar face. The view without
        // eyewear must halve the pooled cosine deficit while independently
        // meeting a stricter per-visit and per-frame level of agreement.
        let corroboration = max(0.90, auxiliaryLength * auxiliaryLength)
        guard auxiliary.visit >= corroboration, 2 * (1 - auxiliary.visit) <= 1 - primary.visit,
            auxiliary.frames.allSatisfy({ $0 >= corroboration - LocalMatch.separation })
        else { return unchanged }
        let frames = zip(primary.frames, auxiliary.frames).map { (2 * $0 + $1) / 3 }
        return (frames, (2 * primary.visit + auxiliary.visit) / 3, primary.visit)
    }
}

extension PairedView {
    func pairedCosine(_ other: PairedView) -> Double {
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
        var auxiliarySquared = 0.0
        for a in probes {
            for b in probes {
                squared += a.pairedCosine(b)
                auxiliarySquared += a.eyeAttenuated.similarity(b.eyeAttenuated)
            }
        }
        guard squared.isFinite, squared > .ulpOfOne, auxiliarySquared.isFinite, auxiliarySquared > .ulpOfOne
        else {
            return PairedMatch(
                reason: "changed", index: nil, scores: Array(repeating: 0, count: gallery.count))
        }
        let norm = sqrt(squared)
        let auxiliaryNorm = sqrt(auxiliarySquared)
        let comparison = gallery.map { $0.evaluate(probes, norm: norm, auxiliaryNorm: auxiliaryNorm) }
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
                    a.lowReflected.similarity(b.lowReflected) >= minimum,
                    a.eyeAttenuated.similarity(b.eyeAttenuated) >= minimum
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
        guard candidate.index == best,
            comparison.indices.allSatisfy({
                $0 == best || comparison[best].original - comparison[$0].original >= LocalMatch.separation
            })
        else { return reject("ambiguous") }
        for frame in frames {
            guard frame[best] >= PairedTemplate.minimumSupport - LocalMatch.separation,
                frame.indices.allSatisfy({ $0 == best || frame[best] - frame[$0] >= LocalMatch.separation })
            else { return reject("ambiguous") }
        }
        return PairedMatch(reason: "match", index: best, scores: scores)
    }
}
