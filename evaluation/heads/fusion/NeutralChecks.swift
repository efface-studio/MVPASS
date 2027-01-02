import Foundation

@main
struct NeutralChecks {
    static func main() {
        var gate = NeutralCadence()
        let neutral = (0.0, 0.5)
        precondition(!gate.allows(neutral, at: 0))
        precondition(!gate.allows(neutral, at: 33))
        precondition(gate.allows(neutral, at: 67))
        gate.record(at: 67)
        precondition(!gate.allows(neutral, at: 100))
        precondition(!gate.allows(neutral, at: 133))
        precondition(!gate.allows((0.03, 0.5), at: 167))
        precondition(gate.allows(neutral, at: 200))
        gate.record(at: 200)
        precondition(!gate.allows(neutral, at: 233))
        precondition(!gate.allows(neutral, at: 267))
        precondition(!gate.allows((0, 0.47), at: 300))
        precondition(gate.allows(neutral, at: 333))

        // A second face, invalid landmark, lost frame series or backwards
        // timestamp cannot carry a previously stable window forward.
        precondition(!gate.allows(nil, at: 367))
        precondition(!gate.allows(neutral, at: 400))
        precondition(!gate.allows(neutral, at: 433))
        precondition(!gate.allows((.nan, 0), at: 467))
        for tick: Int64 in [500, 533, 601, 634] {
            precondition(!gate.allows(neutral, at: tick))
        }
        precondition(gate.allows(neutral, at: 667))
        precondition(!gate.allows(neutral, at: 667))
        precondition(!gate.allows(neutral, at: 666))
        print("neutral-window OK")
    }
}
