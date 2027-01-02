import Foundation

final class Comparison {
    let sampler: Sampler

    init() throws { sampler = try Sampler() }

    var rosters: [String: Roster] = [:]
    var orders: [String: Order] = [:]

    func run(_ batch: [Exposure]) throws {
        let e = batch[0]
        guard e.task == "reference" || e.task == "probe" else { throw Retry("expected-comparison") }
        let vectors = try batch.compactMap { frame in try autoreleasepool { try sampler.sample(frame) } }
        if e.task == "reference" {
            let name = "\(e.camera)-\(e.range)"
            if orders[name]?.candidates[e.subject] != nil { throw Retry("duplicate-reference") }
            orders[name, default: Order()].candidates[e.subject] = vectors
            let status = rosters[name, default: Roster()].register(e.subject, vectors)
            evidence("R", e.dataset, e.visit, name, rosters[name]!.labels, status)
        } else {
            for name in rosters.keys.sorted() {
                rosters[name]!.assess(vectors, source: name, visit: e)
            }
        }
    }
}

#if !MVPASS_REPLAY_APP
    @main
#endif
struct Compare {
    static func main() throws {
        try run(Array(CommandLine.arguments.dropFirst()))
    }

    static func run(_ paths: [String]) throws {
        let test = try Comparison()
        // Read every enrollment before any comparison, so the gallery is
        // identical for every visit independent of input argument order.
        let visits = try paths.flatMap {
            try Exposure.schedule(URL(fileURLWithPath: $0))
        }
        for task in ["reference", "probe"] {
            for batch in visits where batch[0].task == task {
                try test.run(batch)
            }
            if test.rosters.isEmpty { throw Retry("missing-reference") }
            if task == "reference" {
                for source in test.orders.keys.sorted() {
                    for (name, roster) in try test.orders[source]!.alternatives(source: source) {
                        test.rosters[name] = roster
                    }
                }
            }
        }
    }
}
