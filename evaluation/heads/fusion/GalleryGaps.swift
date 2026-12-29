import Foundation

/// Diagnostic only. Inspect all frames after a separate arm has already
/// selected a candidate. A single member has no runner-up to compare.
struct GalleryGaps {
    let peak: Double?
    let majority: Double?

    init(
        rows: [[(majority: Double, peak: Double)]], winner: Int?
    ) {
        guard let winner, let first = rows.first, first.count > 1 else {
            peak = nil
            majority = nil
            return
        }
        let rivals = first.indices.filter { $0 != winner }
        peak = rows.flatMap { row in rivals.map { row[winner].majority - row[$0].peak } }.min()
        majority = rows.flatMap { row in rivals.map { row[winner].majority - row[$0].majority } }.min()
    }

    static func record(
        _ probes: [PairedView], gallery: [PairedTemplate], result: PairedMatch
    ) throws {
        guard let winner = result.index else {
            evidence("W", "unselected", "-", "-")
            return
        }
        guard gallery.indices.contains(winner), probes.count == 3 else { throw Retry("missing-support") }
        if gallery.count == 1 {
            evidence("W", "single", "-", "-")
            return
        }
        let rows = probes.map { probe in
            gallery.map { LocalMatch.support(probe.direct, against: $0.originals) }
        }
        let gaps = Self(rows: rows, winner: winner)
        guard let peak = gaps.peak, let majority = gaps.majority,
            peak.isFinite, majority.isFinite, majority >= LocalMatch.separation, peak <= majority
        else { throw Retry("invalid-margin") }
        evidence("W", peak >= LocalMatch.separation ? "preserved" : "narrow", peak, majority)
    }
}
