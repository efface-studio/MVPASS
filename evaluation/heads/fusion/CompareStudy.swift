import Foundation

/// Diagnostic experiment using static synthetic input only. Gallery admission
/// reuses the unchanged single-orientation rules and all ordering controls.
#if !MVPASS_REPLAY_APP
@main
#endif
struct CompareStudy {
    static func main() throws {
        try run(Array(CommandLine.arguments.dropFirst()))
    }

    static func run(_ paths: [String]) throws {
        let sampler = try Sampler()
        let visits = try paths.flatMap {
            try Exposure.schedule(URL(fileURLWithPath: $0))
        }
        var rosters: [String: Roster] = [:]
        var orders: [String: Order] = [:]
        var observations: [String: [String: [PairedView]]] = [:]
        func sample(_ visit: [Exposure]) throws -> [PairedView] {
            try visit.compactMap { frame in try autoreleasepool { try sampler.paired(frame) } }
        }
        for batch in visits where batch[0].task == "reference" {
            let e = batch[0]
            let name = "\(e.camera)-\(e.range)"
            guard observations[name]?[e.subject] == nil else { throw Retry("duplicate-reference") }
            let paired = try sample(batch)
            let vectors = paired.map(\.direct)
            observations[name, default: [:]][e.subject] = paired
            orders[name, default: Order()].candidates[e.subject] = vectors
            let status = rosters[name, default: Roster()].register(e.subject, vectors)
            guard let roster = rosters[name] else { throw Retry("missing-reference") }
            evidence("R", e.dataset, e.visit, name, roster.labels, status)
        }
        guard !rosters.isEmpty else { throw Retry("missing-reference") }
        var galleries: [(String, Roster, [PairedTemplate])] = []
        for name in orders.keys.sorted() {
            guard let order = orders[name], let original = rosters[name], let samples = observations[name]
            else { throw Retry("missing-reference") }
            var alternatives = order.alternatives(source: name)
            alternatives[name] = original
            let templates = try samples.filter { $0.value.count == 5 }.mapValues(
                PairedTemplate.init)
            for (source, roster) in alternatives {
                let gallery = roster.ids.compactMap { templates[$0] }
                guard gallery.count == roster.ids.count else { throw Retry("incomplete") }
                galleries.append((source, roster, gallery))
            }
        }
        galleries.sort { $0.0 < $1.0 }
        for batch in visits where batch[0].task != "reference" {
            let e = batch[0]
            guard e.task == "probe" else { throw Retry("expected-comparison") }
            let probe = try sample(batch)
            for (name, roster, gallery) in galleries {
                let r = PairedMatch.assess(probe, against: gallery)
                let selection = r.index.map { roster.ids[$0] } ?? "-"
                evidence(
                    "Q", e.dataset, e.visit, name, roster.labels, r.reason, selection,
                    r.scores.isEmpty ? "-" : r.scores.map(decimal).joined(separator: ","))
            }
        }
    }
}
