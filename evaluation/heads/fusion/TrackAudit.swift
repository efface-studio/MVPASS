import Foundation

/// Separate controls for the diagnostic CLI. Fixture labels are only used
/// here to schedule distinct visitors. The matcher receives views and
/// templates, never participant labels, track origins or expected outcomes.
struct TrackAudit {
    typealias Gallery = (String, [String], [PairedTemplate])

    private struct Key: Hashable {
        let dataset: String
        let distance: Int
        let condition: String
        let times: [Int64]
    }

    private struct Sample {
        let event: Exposure
        let views: [PairedView]
    }

    private let resolve: ([PairedView], [Gallery]) -> [Gallery]
    private var seen: [Key: [Sample]] = [:]
    private(set) var orderChecks = 0
    private(set) var replacements = 0
    private(set) var comparisons = 0

    init(resolve: @escaping ([PairedView], [Gallery]) -> [Gallery] = { _, galleries in galleries }) {
        self.resolve = resolve
    }

    mutating func reverse(
        _ probes: [PairedView], ids: [String], gallery: [PairedTemplate], original: PairedMatch
    ) throws {
        guard gallery.count >= 2 else { return }
        let reverse = RegionMatch.assess(probes, against: Array(gallery.reversed()))
        guard reverse.reason == original.reason,
            original.index.map({ ids[$0] }) == reverse.index.map({ ids[ids.count - 1 - $0] }),
            original.scores.elementsEqual(reverse.scores.reversed())
        else { throw Retry("order-dependent") }
        orderChecks += 1
    }

    mutating func insert(_ batch: [Exposure], probes: [PairedView], galleries: [Gallery]) throws {
        guard let event = batch.first, batch.count == 3 else { throw Retry("schedule") }
        let key = Key(
            dataset: event.dataset, distance: event.range,
            condition: event.condition, times: batch.map(\.ms))
        let sample = Sample(event: event, views: probes)
        let local = galleries.filter { name, _, _ in
            name.split(separator: "-").dropLast().last == Substring(event.camera)
        }
        guard !local.isEmpty else { throw Retry("missing-reference") }
        // Emit both orders once per visitor pair. Only exchange observations
        // at the same index, time, distance, scene and camera.
        for other in seen[key] ?? [] where event.subject != other.event.subject {
            replace(sample, with: other, galleries: local)
            replace(other, with: sample, galleries: local)
        }
        seen[key, default: []].append(sample)
    }

    private mutating func replace(_ recipient: Sample, with donor: Sample, galleries: [Gallery]) {
        for frame in 0..<3 {
            var mixed = [PairedView]()
            if recipient.views.count == 3, donor.views.count == 3 {
                mixed = recipient.views
                mixed[frame] = donor.views[frame]
            }
            replacements += 1
            let vectors = mixed.map(\.direct)
            let track = RegionTrack.consistent(mixed)
            // Resolve the bank from the mixed observations themselves.
            // Inheriting a recipient's turn would skip a route change.
            for (name, ids, templates) in resolve(mixed, galleries) {
                comparisons += 1
                func record(_ type: String, _ reason: String, _ index: Int?) {
                    evidence(
                        type, recipient.event.dataset, recipient.event.visit, donor.event.visit, frame, name,
                        ids.isEmpty ? "-" : ids.joined(), reason, index.map { ids[$0] } ?? "-")
                }
                if mixed.isEmpty || ids.isEmpty {
                    let reason = mixed.isEmpty ? "incomplete" : "empty"
                    record("X", reason, nil)
                    record("Y", reason, nil)
                    continue
                }
                if track {
                    let result = RegionMatch.assess(mixed, against: templates)
                    record("X", result.reason, result.index)
                } else {
                    // The same unconditional rejection as RegionMatch.
                    // No need to repeat every dot product in a failed track.
                    record("X", "changed", nil)
                }
                let direct = LocalMatch.identify(vectors, gallery: templates.map(\.originals))
                record("Y", String(describing: direct.reason), direct.index)
            }
        }
    }
}
