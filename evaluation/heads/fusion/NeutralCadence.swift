import Foundation

/// A causal veto for the *next* neutral sample. This clock cannot see a
/// template, match, participant, distance, illumination label or future frame.
struct NeutralCadence {
    private var recent = [(time: Int64, x: Double, y: Double)]()
    private var lastAccepted: Int64?

    /// Use the offset from the eye line and normalized vertical nose height
    /// already measured on each frame. Never synthesize a median face.
    mutating func allows(_ point: (Double, Double)?, at time: Int64) -> Bool {
        guard let (x, y) = point, x.isFinite, y.isFinite else {
            recent.removeAll(keepingCapacity: true)
            return false
        }
        if let last = recent.last, !(1...67).contains(time - last.time) {
            recent.removeAll(keepingCapacity: true)
        }
        recent.removeAll { time - $0.time > 160 }
        recent.append((time, x, y))
        guard recent.count >= 3, lastAccepted.map({ time - $0 >= 96 }) ?? true else { return false }
        func median(_ values: [Double]) -> Double {
            let sorted = values.sorted()
            return (sorted[(values.count - 1) / 2] + sorted[values.count / 2]) / 2
        }
        let u = median(recent.map(\.x))
        let v = median(recent.map(\.y))
        // The same normalized movement that TrialTake considers a distinct
        // moving observation should not move the neutral reference.
        return hypot(x - u, y - v) < 0.018
    }

    mutating func record(at time: Int64) {
        lastAccepted = time
    }
}
