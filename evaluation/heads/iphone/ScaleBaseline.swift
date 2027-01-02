import Foundation

#if MVPASS_SCALE_REPLAY
    /// The same predetermined galleries as the paired arm. A pooled gallery
    /// is a diagnostic comparison only and is never entered in a Roster.
    enum ScaleBaseline {
        static func run(_ paths: [String]) throws {
            let original = try Comparison()
            let visits = try paths.flatMap { try Exposure.schedule(URL(fileURLWithPath: $0)) }
            var sources: [String: [String]] = [:]
            for batch in visits where batch[0].task == "reference" {
                let e = batch[0]
                try original.run(batch)
                sources["\(e.camera)-\(e.range)", default: []].append(e.subject)
            }
            var galleries: [(String, [String], [[Vector]])] = []
            for name in sources.keys.sorted() {
                guard let ids = sources[name], let order = original.orders[name],
                    let roster = original.rosters[name]
                else { throw Retry("missing-reference") }
                let plans = try ScalePlan.plans(source: name, ids: ids, order: order, original: roster)
                for (key, members) in plans {
                    let templates = members.compactMap { order.candidates[$0] }
                    guard templates.count == members.count else { throw Retry("missing-reference") }
                    galleries.append((key, members, templates))
                }
            }
            guard !galleries.isEmpty else { throw Retry("missing-reference") }
            galleries.sort { $0.0 < $1.0 }
            for batch in visits where batch[0].task != "reference" {
                guard batch[0].task == "probe" else { throw Retry("expected-comparison") }
                let probes = try batch.compactMap { frame in
                    try autoreleasepool { try original.sampler.sample(frame) }
                }
                for (source, ids, templates) in galleries {
                    Roster.record(
                        probes, ids: ids, views: templates, source: source, visit: batch[0], row: "Q")
                }
            }
        }
    }
#endif
