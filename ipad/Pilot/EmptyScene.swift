/// Require a visibly empty camera interval before rearming. A single dropped
/// face or missing depth frame does not mean that the previous visitor left.
struct EmptyScene {
    private var start: Int64?
    private var last: Int64?
    private var count = 0

    mutating func observe(faces: Int, at time: Int64) -> Bool {
        guard faces == 0 else { self = EmptyScene(); return false }
        if let last, time <= last || time-last > 420 { self = EmptyScene() }
        if start == nil { start = time }
        last = time
        count += 1
        return count >= 5 && time-(start ?? time) >= 850
    }
}
