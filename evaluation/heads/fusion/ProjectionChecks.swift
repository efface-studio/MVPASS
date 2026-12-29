import Foundation

/// Deterministic geometry tests. These points exercise only the measurement
/// checks. They are never used to make reference images or run the embedder.
@main
struct ProjectionChecks {
    static func main() throws {
        for sign in [-1.0, 1.0] {
            let yaw = 42.0 * sign
            let theta = yaw * Double.pi / 180
            let mid = 256.0
            let points = TrialAlignment().points
            let span = points[1].x - points[0].x
            let cx = (points[1].x + points[0].x) / 2
            let offsets = zip(points, [0.0, 0.0, 0.5, 0.08, 0.08]).map { point, relief in
                Point(x: (point.x - cx) * cos(theta) + span * relief * sin(theta), y: point.y - 72)
            }
            func face(
                scale: Double = 1.4, points: [Point] = offsets,
                angle: Double = yaw, center: Double = mid, confidence: Float = 1
            ) -> Face {
                Face(
                    center: Point(x: center, y: mid), width: scale * 88, yaw: angle,
                    marks: points.map { Point(x: mid + scale * $0.x, y: mid + scale * $0.y) },
                    height: scale * 94, pitch: 0, confidence: confidence)
            }
            func passes(_ primary: Face, _ second: Face) -> Bool {
                (try? ObliqueProjection(face: primary, reference: second, compact: false)) != nil
            }
            let reference = face(points: [], confidence: 0.78)
            var geometry = try ObliqueProjection(face: face(), reference: reference, compact: false)
            precondition(abs(geometry.degrees - yaw) < 1.5)
            try geometry.refine(face(), imageWidth: 512)
            precondition(!geometry.compact)
            try geometry.refine(face(scale: 0.87), imageWidth: 512)
            precondition(geometry.compact)
            try geometry.refine(face(), imageWidth: 512)
            precondition(geometry.compact)
            precondition(!passes(face(), face(angle: -yaw)))
            precondition(!passes(face(), face(angle: 0)))
            precondition(!passes(face(), face(angle: 80)))
            precondition(!passes(face(), face(angle: .nan)))
            precondition(!passes(face(), face(center: mid + 55)))
            precondition(!passes(face(), face(scale: 2.4)))
            precondition(!passes(face(confidence: 0.74), reference))
            precondition(!passes(face(points: Array(offsets.dropLast())), reference))
            var shifted = offsets
            shifted[2] = Point(x: shifted[2].x * -1, y: shifted[2].y)
            precondition(!passes(face(points: shifted), reference))
            shifted[2] = Point(x: 0, y: .nan)
            precondition(!passes(face(points: shifted), reference))
            try geometry.verifyPair(face(angle: -yaw), face())
            try geometry.verifyPair(face(), face(angle: -yaw))
            precondition((try? geometry.verifyPair(face(angle: -yaw), face(angle: -yaw))) == nil)
            precondition((try? geometry.verifyPair(face(angle: .nan), face(angle: .nan))) == nil)
        }
        print("projection checks passed")
    }
}
