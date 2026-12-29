import Foundation

/// Additional vetoes for an instrumented clip. The regular enrollment and
/// attendance engines remain the only owners of liveness, sample selection,
/// deduplication, and the original decision. This class knows no labels.
final class CaptureProof {
    private var available: [(time: Int64, view: PairedView)] = []
    private var pending: PairedView?
    private var invalid = false

    func extract(_ pixels: [Float], faces: [Face], model: Embedder) throws -> Vector {
        guard pending == nil, faces.count == 1, let face = faces.first else {
            invalid = true
            return try model.extract(pixels)
        }
        let sample = try PairedView(face: face, pixels: pixels, model: model, compact: false)
        pending = sample
        return sample.direct
    }

    /// Called after one frame. The RGB engine also extracts during prompts.
    /// A probe must advance the engine's own accepted count before it can vote.
    func finishFrame(at time: Int64, enrolling: Bool, verified: Bool, accepted: Int) {
        defer { pending = nil }
        guard verified else {
            if !enrolling { available.removeAll() }
            return
        }
        guard let pending else { return }
        if !enrolling {
            if accepted == 0 { available.removeAll() }
            if accepted == 1, available.count != 1 || time - (available.last?.time ?? time) > 550 {
                available.removeAll()
            }
            guard accepted == available.count + 1 else { return }
        }
        available.append((time, pending))
    }

    // Reattach features only to the exact five frames picked by the engine.
    // Do not substitute neighboring frames, averaged vectors or failed takes.
    func registration(_ selected: [Vector]) throws -> PairedTemplate {
        guard !invalid, selected.count == 5 else { throw Retry("incomplete") }
        var pool = available
        let records = try selected.map { sample in
            let key = sample.encoded
            guard let i = pool.firstIndex(where: { $0.view.direct.encoded == key }) else {
                throw Retry("incomplete")
            }
            return pool.remove(at: i).view
        }
        return try PairedTemplate(records)
    }

    private func verify(_ gallery: [PairedTemplate]) -> PairedMatch? {
        guard !invalid, available.count >= 3 else { return nil }
        let votes = Array(available.suffix(3))
        guard votes[2].time - votes[0].time <= 1200,
            zip(votes, votes.dropFirst()).allSatisfy({ (1...550).contains($1.time - $0.time) })
        else { return nil }
        #if MVPASS_SUPPORT_REPLAY
            return RegionMatch.assess(votes.map(\.view), against: gallery)
        #else
            return PairedMatch.assess(votes.map(\.view), against: gallery)
        #endif
    }

    /// A conflict can keep registration blocked without telling a new visitor
    /// that their face is already enrolled.
    func hasDuplicateEvidence(_ gallery: [PairedTemplate]) -> Bool {
        verify(gallery)?.index != nil
    }

    #if MVPASS_GALLERY_AUDIT
        #if MVPASS_GALLERY_CAUSES
            func explain(
                _ gallery: [PairedTemplate], direct: LocalMatch, supported: PairedMatch
            ) throws -> GalleryReasons {
                try GalleryReasons(
                    frames: available.map(\.view), gallery: gallery, direct: direct, supported: supported)
            }
        #endif

        // The replay client only asks for this after the production guide
        // increments its frontal count, never on a rejected extraction.
        func frontalSample(at time: Int64) throws -> PairedView {
            guard !invalid, let item = available.last, item.time == time else {
                throw Retry("missing-frontal-measurement")
            }
            return item.view
        }

        func auditScan(_ gallery: [PairedTemplate]) -> (LocalMatch, PairedMatch, LocalMatch)? {
            guard available.count == 3, let supported = verify(gallery) else { return nil }
            // Match only the three frames which actually reached the
            // original scan decision. Recheck the full gallery every time.
            let raw = LocalMatch.identify(
                available.map { $0.view.direct }, gallery: gallery.map(\.originals))
            return (raw, supported, review(raw, gallery: gallery))
        }
    #endif

    func review(_ original: LocalMatch, gallery: [PairedTemplate]) -> LocalMatch {
        guard original.reason == .match || original.reason == .unknown else { return original }
        guard available.count == 3, let paired = verify(gallery)
        else { return LocalMatch(reason: .ambiguous, index: nil) }
        if original.reason == .match, let index = original.index, paired.index == index { return original }
        switch paired.reason {
        case "changed": return LocalMatch(reason: .changed, index: nil)
        case "unknown": return LocalMatch(reason: .unknown, index: nil)
        default: return LocalMatch(reason: .ambiguous, index: nil)
        }
    }
}
