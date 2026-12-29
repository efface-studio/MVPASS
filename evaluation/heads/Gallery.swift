import Foundation

/// This is only a matcher experiment. No service, attendance, on-disk templates,
/// simulated hardware approval or production PAD decisions.
struct Roster {
    private(set) var ids: [String] = []
    private(set) var views: [[Vector]] = []
    #if MVPASS_PAIRED_REPLAY
        // Same order and lifetime as the original, per-clip templates.
        var confirmation: [PairedTemplate] = []
    #endif
    var labels: String { ids.isEmpty ? "-" : ids.joined() }

    mutating func register(_ id: String, _ vectors: [Vector]) -> String {
        guard vectors.count == 5 else { return "incomplete" }
        guard LocalMatch.consistent(vectors) else { return "inconsistent" }
        guard !ids.contains(id), !LocalMatch.overlaps(vectors, gallery: views) else { return "overlap" }
        ids.append(id)
        views.append(vectors)
        return "registered"
    }

    func assess(_ probes: [Vector], source: String, visit: Exposure) {
        Self.record(probes, ids: ids, views: views, source: source, visit: visit, row: "Q")
    }

    static func record(
        _ probes: [Vector], ids: [String], views: [[Vector]], source: String, visit: Exposure, row: String
    ) {
        let match: String
        var decision = "-"
        var scores: [String] = []
        if probes.count != 3 {
            match = "incomplete"
        } else if views.isEmpty {
            match = "empty"
        } else {
            let result = LocalMatch.identify(probes, gallery: views)
            match = String(describing: result.reason)
            if let winner = result.index { decision = ids[winner] }
            // Continuous diagnostic for 1:1 analysis only. Never used to make
            // an identification decision or substitute for the 3-frame vote.
            scores = views.map { record in
                let votes = probes.map { LocalMatch.support($0, against: record).majority }
                return decimal(votes.sorted()[1])
            }
        }
        evidence(
            row, visit.dataset, visit.visit, source, ids.isEmpty ? "-" : ids.joined(), match, decision,
            scores.isEmpty ? "-" : scores.joined(separator: ","))
    }
}
