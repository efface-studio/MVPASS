import Foundation

/// This is only a matcher experiment. No service, attendance, on-disk templates,
/// simulated hardware approval or production PAD decisions.
struct Roster {
    private(set) var ids: [String] = []
    private(set) var views: [[Vector]] = []
    var labels: String { ids.isEmpty ? "-" : ids.joined() }

    mutating func register(_ id: String, _ vectors: [Vector]) -> String {
        guard vectors.count == 5 else { return "incomplete" }
        guard LocalMatch.consistent(vectors) else { return "inconsistent" }
        guard !ids.contains(id), !LocalMatch.overlaps(vectors, gallery: views) else { return "overlap" }
        ids.append(id)
        views.append(vectors)
        return "registered"
    }

}
