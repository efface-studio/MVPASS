import Foundation

/// Keep only synthetic measurements in memory, keyed like the original
/// roster. Enrollment order, overlap blocks and all emitted IDs stay intact.
struct ArcStudy {
    typealias Gallery = (String, [String], [PairedTemplate])
    private var angles: [String: [String: [[PairedView]]]] = [:]
    private var sideViews: [String: [String: PairedTemplate]] = [:]
    private var expanded: [String: [PairedTemplate]] = [:]

    mutating func append(_ clip: [Exposure], _ views: [PairedView]) throws {
        guard let e = clip.first, ["viewL", "viewR"].contains(e.condition),
            clip.count == 5,
            clip.enumerated().allSatisfy({ index, item in
                item.visit == e.visit && item.task == "reference" && item.subject == e.subject
                    && item.camera == e.camera && item.range == e.range && item.condition == e.condition
                    && item.ms == index * 100
            })
        else { throw Retry("sweep-time") }
        let name = "\(e.camera)-\(e.range)"
        angles[name, default: [:]][e.subject, default: []].append(views)
    }

    mutating func prepare(_ all: [String: [String: [PairedView]]]) throws {
        guard Set(angles.keys) == Set(all.keys) else { throw Retry("sweep-source") }
        for name in all.keys.sorted() {
            guard let group = all[name], let captures = angles[name],
                Set(group.keys) == Set(captures.keys)
            else { throw Retry("sweep-subject") }
            for id in group.keys.sorted() {
                guard let base = group[id], let sweeps = captures[id], sweeps.count == 2
                else { throw Retry("sweep-reference") }
                let result = try ArcReference(base, sweeps: sweeps)
                evidence("E", name, id, sweeps[0].count, sweeps[1].count, result.reason)
                if let extended = result.oblique { sideViews[name, default: [:]][id] = extended }
            }
            try verifyContinuity(name, base: group, observations: captures)
        }
        angles.removeAll()
    }

    mutating func add(_ key: String, source: String, ids: [String]) {
        let selected = ids.compactMap { sideViews[source]?[$0] }
        // Heterogeneous galleries retain the original views for everyone.
        if !ids.isEmpty && selected.count == ids.count { expanded[key] = selected }
    }

    func choose(_ galleries: [Gallery], probes: [PairedView], visit: Exposure) -> [Gallery] {
        let active = ArcReference.usesTurn(probes)
        evidence("T", visit.dataset, visit.visit, active ? 1 : 0, active ? expanded.count : 0)
        return resolve(probes, galleries)
    }

    func resolve(_ probes: [PairedView], _ galleries: [Gallery]) -> [Gallery] {
        guard ArcReference.usesTurn(probes) else { return galleries }
        return galleries.map { name, ids, original in (name, ids, expanded[name] ?? original) }
    }

    private func verifyContinuity(
        _ source: String, base: [String: [PairedView]], observations: [String: [[PairedView]]]
    ) throws {
        let keys = base.keys.sorted()
        for id in keys {
            guard let standard = base[id], let original = observations[id], original.count == 2
            else { throw Retry("missing-reference") }
            for replacement in keys where id != replacement {
                guard let alternative = observations[replacement], alternative.count == 2
                else { throw Retry("missing-reference") }
                for side in 0..<2 {
                    guard original[side].count == 5, alternative[side].count == 5 else {
                        evidence("X", source, id, replacement, side, 0, 0)
                        continue
                    }
                    var accepted = 0
                    // Every nonempty subset of this five-exposure turn,
                    // including intermittent, late and whole-side changes.
                    for mask in 1...31 {
                        var mixed = original[side]
                        for index in mixed.indices where mask & (1 << index) != 0 {
                            mixed[index] = alternative[side][index]
                        }
                        if ArcReference.bank(base: standard, first: mixed, second: original[1 - side]).1
                            != nil
                        {
                            accepted |= 1 << (mask - 1)
                        }
                    }
                    evidence("X", source, id, replacement, side, 31, accepted)
                }
            }
        }
    }
}
