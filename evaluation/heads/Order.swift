import Foundation

/// Isolate the effect of order without changing a single enrollment or match
/// threshold. Never reuse held-out probes to choose a registration order.
struct Order {
    var candidates: [String: [Vector]] = [:]

    /// Emit the same one-person and pairwise admission evidence regardless
    /// of how many subgroups a particular diagnostic will compare.
    func isolated(source: String) -> (options: [String: Roster], valid: [String]) {
        var options: [String: Roster] = [:]
        let ids = candidates.keys.sorted()
        var valid: [String] = []
        for id in ids {
            var solo = Roster()
            let status = solo.register(id, candidates[id]!)
            evidence("I", source, id, status)
            if status != "registered" { continue }
            options["single-" + id + "-" + source] = solo
            valid.append(id)
        }
        for (i, a) in valid.enumerated() {
            for b in valid.dropFirst(i + 1) {
                let pairs = candidates[a]!.flatMap { view in candidates[b]!.map { view.similarity($0) } }
                let blocked = LocalMatch.overlaps(candidates[a]!, gallery: [candidates[b]!])
                evidence(
                    "P", source, a, b, blocked ? 1 : 0, decimal(pairs.max()!), decimal(pairs.sorted()[12]),
                    pairs.filter { $0 >= LocalMatch.reference }.count)
            }
        }
        return (options, valid)
    }

    func alternatives(source: String) throws -> [String: Roster] {
        let ids = candidates.keys.sorted()
        guard ids.count <= 8 else { throw Retry("order-size") }
        let isolated = isolated(source: source)
        var options = isolated.options
        let valid = isolated.valid
        // At most eight distinct subjects. Exhaust every subset of the five-view
        // sets to show a reproducible upper bound, not a recommended ordering.
        var best = Roster()
        for mask in 0..<(1 << valid.count) where mask.nonzeroBitCount > best.ids.count {
            var attempt = Roster()
            for i in valid.indices where mask & (1 << i) != 0 {
                let id = valid[i]
                if attempt.register(id, candidates[id]!) != "registered" { break }
            }
            if attempt.ids.count == mask.nonzeroBitCount { best = attempt }
        }
        var reverse = Roster()
        for id in ids.reversed() { _ = reverse.register(id, candidates[id]!) }
        options["reverse-" + source] = reverse
        options["max-" + source] = best
        evidence("O", source, reverse.labels, best.labels)
        return options
    }
}
