import Foundation

/// Identity continuity of three observations. Evaluate each pair, including
/// first-to-last. Angles are in descriptor space, not estimates of head pose.
enum RegionTrack {
    private static func angle(_ a: PairedView, _ b: PairedView) -> Double? {
        let x = a.regions
        let y = b.regions
        let central = x.oval.similarity(y.oval) + x.balanced.similarity(y.balanced)
        let blocked = a.eyeAttenuated.similarity(b.eyeAttenuated) + x.broad.similarity(y.broad)
        let partial = x.balancedBroad.similarity(y.balancedBroad) + x.translucent.similarity(y.translucent)
        // Equal weight for the unchanged four-view feature and the entire
        // group of six supplemental features. No texture score or identity
        // from a roster participates in the continuity test.
        let cosine = (a.pairedCosine(b) + (central + blocked + partial) / 6) / 2
        guard cosine.isFinite, cosine >= 0.80 else { return nil }
        return acos(min(1, cosine))
    }

    #if MVPASS_ARC_REPLAY
        /// Rotation has a known change in viewpoint. Compare both neighbours
        /// to the existing absolute continuity floor, including endpoints.
        /// Do not use a stationary track's equal-angle test while turning.
        static func continuousTurn(_ frames: [PairedView]) -> Bool {
            guard frames.count == 6 else { return false }
            for i in 1..<frames.count {
                guard angle(frames[i - 1], frames[i]) != nil else { return false }
                if i >= 2, angle(frames[i - 2], frames[i]) == nil { return false }
            }
            return true
        }
    #endif

    static func consistent(_ views: [PairedView]) -> Bool {
        guard views.count == 3,
            let first = angle(views[0], views[1]),
            let second = angle(views[1], views[2]),
            let ends = angle(views[0], views[2])
        else { return false }
        // A short track may contain an abrupt identity change even when
        // every individual frame clears the single-person match threshold.
        return max(first, second, ends) - min(first, second, ends) <= Double.pi / 18
    }
}
