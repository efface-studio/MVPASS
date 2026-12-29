import Foundation

/// Purely diagnostic. LocalMatch, RegionMatch and the review veto run first.
/// Count *all* competitors instead of blaming whichever one is stored first.
struct GalleryReasons {
    let causes: String
    let firstPeaks: Int
    let firstMajorities: Int
    let pooled: Int
    let single: Int
    let peakMargin: Double?
    let majorityMargin: Double?

    init(
        frames: [PairedView], gallery: [PairedTemplate], direct: LocalMatch, supported: PairedMatch
    ) throws {
        guard frames.count == 3, !gallery.isEmpty else { throw Retry("missing-track") }
        let raw = frames.map { probe in
            gallery.map { LocalMatch.support(probe.direct, against: $0.originals) }
        }
        let joint = try RegionSupport.Group(frames)
        pooled =
            gallery.filter { template in
                let value = RegionSupport(probes: joint, template: template)
                return value.score >= value.minimum
            }.count
        single = gallery.filter { RegionMatch.assess(frames, against: [$0]).index == 0 }.count

        // Attribute the first raw conflict without depending on identity,
        // expected labels or roster order. Never use it to return a match.
        var peaks = 0
        var majorities = 0
        var reason = String(describing: direct.reason)
        if direct.reason == .ambiguous {
            for row in raw {
                peaks = row.filter { $0.peak >= LocalMatch.reference }.count
                majorities = row.filter { $0.majority >= LocalMatch.reference }.count
                if peaks != 1 || majorities != 1 {
                    reason = majorities > 1 ? "several-majorities" : "unconfirmed-peak"
                    break
                }
                guard let winner = row.firstIndex(where: { $0.majority >= LocalMatch.reference }) else {
                    throw Retry("missing-winner")
                }
                let nearest = row.indices.filter { $0 != winner }.map { row[$0].peak }.max() ?? -1
                if row[winner].majority - nearest < LocalMatch.separation {
                    reason = "raw-margin"
                    break
                }
            }
            guard reason != "ambiguous" else { throw Retry("unexplained-conflict") }
        }
        causes = reason
        firstPeaks = peaks
        firstMajorities = majorities

        // Quantify whether *every* frame still has the original 0.05 gap
        // against the largest rival peak, not just the rival median.
        guard let winner = supported.index, gallery.count > 1 else {
            peakMargin = nil
            majorityMargin = nil
            return
        }
        let rivals = gallery.indices.filter { $0 != winner }
        peakMargin = raw.flatMap { row in rivals.map { row[winner].majority - row[$0].peak } }.min()
        majorityMargin = raw.flatMap { row in rivals.map { row[winner].majority - row[$0].majority } }.min()
    }
}
