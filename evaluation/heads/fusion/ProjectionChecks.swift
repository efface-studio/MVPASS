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
            let straight = face(points: points, angle: 0)
            let ordinary = try TrialPose(straight)
            precondition(ObliqueProjection.transition(straight, pose: ordinary, compact: false) == nil)
            var moderate = points
            moderate[2] = Point(x: points[2].x + sign * 0.26 * span, y: points[2].y)
            let partial = face(points: moderate, angle: 25 * sign)
            let moving = try TrialPose(partial)
            let projected = ObliqueProjection.transition(partial, pose: moving, compact: true)
            precondition(projected?.compact == true)
            let value = (projected?.degrees ?? 0) * sign
            precondition(value > 0 && value < 30)
            let damaged = face(points: Array(moderate.dropLast()))
            precondition(ObliqueProjection.transition(damaged, pose: moving, compact: true) == nil)
            let reference = face(points: [], confidence: 0.78)
            // A secondary rectangle can only be queried on the same face.
            let near = ObliqueProjection.sameLocation
            precondition(near(face(), reference))
            precondition(near(face(), face(angle: 0)))
            precondition(!near(face(), face(angle: -yaw)))
            precondition(!near(face(), face(center: mid + 19)))
            precondition(!near(face(), face(scale: 0.8)))
            precondition(!near(face(), face(angle: .nan)))
            precondition(!near(face(), face(confidence: 0)))
            precondition(!near(face(points: Array(offsets.dropLast())), reference))
            var missing = reference
            missing.pitch = nil
            precondition(!near(face(), missing))
            missing = reference
            missing.height = nil
            precondition(!near(face(), missing))
            var clipped = offsets
            clipped[4] = Point(x: 46, y: 21)
            precondition(!near(face(points: clipped), reference))
            let restore = NativeDetail.correctedCenter
            let distant = face(scale: 0.58, center: mid + sign * 14)
            let one = face(scale: 0.58, center: mid + 1)
            let two = face(scale: 0.58, center: mid - 1)
            let adjusted = restore(distant, one, two)
            precondition(adjusted?.center.x == mid && adjusted?.width == distant.width)
            precondition(adjusted?.marks[2].x == distant.marks[2].x)
            precondition(adjusted?.originalEyeSpan == NativeDetail.eyeSpan(distant))
            precondition(restore(distant, one, face(scale: 0.58, center: mid + 7)) == nil)
            precondition(restore(distant, one, face(scale: 0.58, confidence: 0.94)) == nil)
            precondition(restore(distant, one, face(scale: 0.58, points: Array(offsets.prefix(4)))) == nil)
            precondition(restore(face(scale: 0.58, center: mid + 26), one, two) == nil)
            precondition(restore(distant, one, face(scale: 0.58, points: clipped)) == nil)
            var unstable = offsets
            unstable[2] = Point(x: -offsets[2].x, y: offsets[2].y)
            precondition(restore(distant, one, face(scale: 0.58, points: unstable)) == nil)
            var limited = distant
            limited.originalEyeSpan = 9
            precondition(restore(limited, one, two)?.originalEyeSpan == 9)
            limited.height = .infinity
            precondition(restore(limited, one, two) == nil)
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
            // Noisy local landmarks cannot rescue a poor primary or consensus.
            func measured(_ length: Double, offset: Double = 0.37, confidence: Float = 1) -> Face {
                let axis = 30.0
                let group = [
                    Point(x: -0.5, y: 0), Point(x: 0.5, y: 0),
                    Point(x: sign * offset, y: length / 2),
                    Point(x: -0.41 + sign * 0.06, y: length),
                    Point(x: 0.41 + sign * 0.06, y: length),
                ]
                return face(
                    scale: 1, points: group.map { Point(x: $0.x * axis, y: ($0.y - 0.6) * axis) },
                    angle: 34 * sign, confidence: confidence)
            }
            let large = measured(1.28)
            let small = measured(1.24)
            var boundary = try ObliqueProjection(face: large, reference: large, compact: false)
            try boundary.verifyPair(large, small)
            _ = try boundary.comparisonRatios(small)
            try boundary.refine(measured(1.26), imageWidth: 512)
            precondition((try? boundary.confirm(small)) == nil)
            precondition((try? boundary.verifyPair(small, large)) == nil)
            precondition((try? boundary.verifyPair(large, measured(1.18))) == nil)
            precondition((try? boundary.verifyPair(large, measured(1.24, confidence: 0.94))) == nil)
            precondition((try? boundary.verifyPair(large, measured(1.24, offset: 0.44))) == nil)
            precondition((try? boundary.verifyPair(large, measured(1.24, offset: -0.37))) == nil)
            precondition((try? boundary.refine(measured(1.249), imageWidth: 512)) == nil)
        }
        let disagreement = ArcEvidence(interior: 0.58, partial: 0.81)
        let agreement = ArcEvidence(interior: 0.82, partial: 0.83)
        let weak = ArcEvidence(interior: 0.64, partial: 0.66)
        func check(_ data: [ArcEvidence]) -> ArcEvidence.Verdict {
            ArcEvidence.check(data, floor: 0.75, margin: 0.05)
        }
        precondition(check([disagreement, disagreement, disagreement]) == .incompatible)
        precondition(check([agreement, agreement, agreement]) == .consistent)
        precondition(check([weak, weak, weak]) == .consistent)
        precondition(check([weak, disagreement, disagreement]) == .inconclusive)
        precondition(check([disagreement, disagreement]) == .inconclusive)
        precondition(check([agreement, agreement, .init(interior: .nan, partial: 0.75)]) == .inconclusive)
        precondition(check([agreement, agreement, .init(interior: 0.8, partial: 1.1)]) == .inconclusive)
        print("projection checks passed")
    }
}
