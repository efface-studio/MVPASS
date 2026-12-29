import Foundation

/// An index of synthetic comparison groups, never a store of enrollments.
/// The pooled rows have no enrollment authority and cannot mutate a Roster.
struct ScalePlan {
    struct Group {
        let method: String
        let attempted: [String]
        let members: [String]
    }

    static func snapshots(
        _ ids: [String], order: Order, eligible: Set<String>, reverse: Bool,
        sizes: [Int] = [1, 2, 3, 6, 10, 15]
    ) throws -> [Group] {
        guard ids.count == sizes.last, ids.count == order.candidates.count,
            Set(ids) == Set(order.candidates.keys), eligible.isSubset(of: Set(ids))
        else { throw Retry("scale-sequence") }

        var roster = Roster()
        var groups: [Group] = []
        var attempted: [String] = []
        let sequence = reverse ? Array(ids.reversed()) : ids
        for id in sequence {
            guard let vectors = order.candidates[id] else { throw Retry("scale-reference") }
            attempted.append(id)
            _ = roster.register(id, vectors)
            guard sizes.contains(attempted.count) else { continue }
            groups.append(
                Group(method: reverse ? "rev" : "seq", attempted: attempted, members: roster.ids))
            // A pool answers a different question: how would the comparator
            // behave if each individually eligible person could coexist?
            // Never insert these synthetic groups into a roster.
            groups.append(
                Group(
                    method: reverse ? "back" : "pool", attempted: attempted,
                    members: attempted.filter { eligible.contains($0) }))
        }
        return groups
    }

    static func plans(source: String, ids: [String], order: Order, original: Roster) throws
        -> [String: [String]]
    {
        let independent = order.isolated(source: source)
        var options = independent.options.mapValues(\.ids)
        let eligible = Set(independent.valid)
        for reverse in [false, true] {
            let groups = try snapshots(ids, order: order, eligible: eligible, reverse: reverse)
            for group in groups {
                if group.method == "seq", group.attempted.count == ids.count,
                    group.members != original.ids
                {
                    throw Retry("scale-order")
                }
                let name = "\(group.method)-\(group.attempted.count)-\(source)"
                guard options[name] == nil else { throw Retry("scale-duplicate") }
                options[name] = group.members
                evidence(
                    "G", source, group.method, group.attempted.joined(),
                    group.members.isEmpty ? "-" : group.members.joined())
            }
        }
        return options
    }
}
