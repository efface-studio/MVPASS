import Foundation

/// Diagnostic experiment using static synthetic input only. Gallery admission
/// reuses the unchanged single-orientation rules and all ordering controls.
@main
struct CompareStudy {
    static func main() throws {
        let sampler = try Sampler()
        let visits = try CommandLine.arguments.dropFirst().flatMap {
            try Exposure.schedule(URL(fileURLWithPath: $0))
        }
        var rosters: [String: Roster] = [:]
        var orders: [String: Order] = [:]
        var observations: [String: [String: [PairedView]]] = [:]
        func sample(_ visit: [Exposure]) throws -> [PairedView] {
            try visit.compactMap { frame in try autoreleasepool { try sampler.paired(frame) } }
        }
        #if MVPASS_ARC_REPLAY
            var arc = ArcStudy()
        #endif
        for batch in visits where batch[0].task == "reference" {
            let e = batch[0]
            let name = "\(e.camera)-\(e.range)"
            #if MVPASS_ARC_REPLAY
                if e.dataset.hasPrefix("arc-") {
                    try arc.append(batch, sample(batch))
                    continue
                }
            #endif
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
        #if MVPASS_ARC_REPLAY
            try arc.prepare(observations)
        #endif
        var galleries: [(String, [String], [PairedTemplate])] = []
        for name in orders.keys.sorted() {
            guard let order = orders[name], let original = rosters[name], let samples = observations[name]
            else { throw Retry("missing-reference") }
            #if MVPASS_SCALE_REPLAY
                // Capture order is part of the experiment. Never rank by the
                // expected result or pick a group after looking at a probe.
                let ids = visits.compactMap { visit -> String? in
                    let e = visit[0]
                    return e.task == "reference" && "\(e.camera)-\(e.range)" == name ? e.subject : nil
                }
                let groups = try ScalePlan.plans(source: name, ids: ids, order: order, original: original)
            #else
                var alternatives = try order.alternatives(source: name)
                alternatives[name] = original
                let groups = alternatives.mapValues(\.ids)
            #endif
            let templates = try samples.filter { $0.value.count == 5 }.mapValues(
                PairedTemplate.init)
            for (source, ids) in groups {
                let gallery = ids.compactMap { templates[$0] }
                guard gallery.count == ids.count else { throw Retry("incomplete") }
                #if MVPASS_ARC_REPLAY
                    arc.add(source, source: name, ids: ids)
                #endif
                galleries.append((source, ids, gallery))
            }
        }
        galleries.sort { $0.0 < $1.0 }
        #if MVPASS_TRACK_AUDIT
            #if MVPASS_ARC_REPLAY
                var audit = TrackAudit(resolve: arc.resolve)
            #else
                var audit = TrackAudit()
            #endif
        #endif
        for batch in visits where batch[0].task != "reference" {
            let e = batch[0]
            guard e.task == "probe" else { throw Retry("expected-comparison") }
            let probe = try sample(batch)
            #if MVPASS_TRACK_AUDIT
                try audit.insert(batch, probes: probe, galleries: galleries)
            #endif
            #if MVPASS_ARC_REPLAY
                let galleries = arc.choose(galleries, probes: probe, visit: e)
            #endif
            for (name, ids, gallery) in galleries {
                #if MVPASS_SUPPORT_REPLAY
                    let r = RegionMatch.assess(probe, against: gallery)
                    #if MVPASS_TRACK_AUDIT
                        try audit.reverse(probe, ids: ids, gallery: gallery, original: r)
                    #endif
                    #if MVPASS_DIRECT_TRACE
                        Roster.record(
                            probe.map(\.direct), ids: ids, views: gallery.map(\.originals),
                            source: name, visit: e, row: "D")
                    #endif
                #else
                    let r = PairedMatch.assess(probe, against: gallery)
                #endif
                let selection = r.index.map { ids[$0] } ?? "-"
                evidence(
                    "Q", e.dataset, e.visit, name, ids.isEmpty ? "-" : ids.joined(), r.reason, selection,
                    r.scores.isEmpty ? "-" : r.scores.map(decimal).joined(separator: ","))
                #if MVPASS_GAPS
                    try GalleryGaps.record(probe, gallery: gallery, result: r)
                #endif
            }
        }
        #if MVPASS_TRACK_AUDIT
            evidence("Z", audit.orderChecks, audit.replacements, audit.comparisons)
        #endif
    }
}
