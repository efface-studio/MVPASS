import CoreImage
import CoreVideo
import Foundation
import Vision

/// Extra measurement for a single oblique probe. Never an additional vote.
/// Project only the reference geometry. Sampling still uses the original pixels.
struct ObliqueProjection: AlignmentRules {
    private(set) var compact: Bool
    let points: [Point]
    let degrees: Double
    private let trial = TrialAlignment()
    var maxOffset: Double { trial.maxOffset }
    var minLuma: Double { trial.minLuma }
    var maxLuma: Double { trial.maxLuma }
    var minSharpness: Double { trial.minSharpness }
    let maxResidual = 0.08

    func distance(_ face: Face, width: Int) -> String? {
        compact ? NativeDetail().distance(face, width: width) : trial.distance(face, width: width)
    }

    struct Shape {
        let offset: Double
        let vertical: Double
        let angle: Double
        let length: Double
        let arc: Double

        init(_ face: Face, comparison: Bool = false) throws {
            guard let offset = face.noseOffset, let confidence = face.confidence,
                (0.90...1).contains(confidence), face.width.isFinite, face.width > 0
            else { throw Retry("landmarks") }
            let p = face.marks
            let a = p[0]
            let b = p[1]
            let dx = b.x - a.x
            let dy = b.y - a.y
            let norm = dx * dx + dy * dy
            func u(_ p: Point) -> Double { ((p.x - a.x) * dx + (p.y - a.y) * dy) / norm - 0.5 }
            func v(_ p: Point) -> Double { ((p.y - a.y) * dx - (p.x - a.x) * dy) / norm }
            let lip = (u(p[3]) + u(p[4])) * 0.5
            let length = (v(p[3]) + v(p[4])) * 0.5
            let t = v(p[2]) / length
            let arc = offset - lip * t
            // Full frame and final consensus must both support the pose.
            // An intermediate crop can be off by one native pixel at each
            // endpoint. It has to pass the ordinary five-point checks too.
            let roundoff = comparison ? min(0.08, 2 / sqrt(norm)) : 0
            if length < 1.25 && comparison { _ = try TrialPose(face) }
            guard ((1.25 - roundoff)...1.95).contains(length), (0.35...1.55).contains(u(p[4]) - u(p[3])),
                (0.18...0.82).contains(t), abs(v(p[3]) - v(p[4])) < 0.42,
                abs(atan2(dy, dx)) <= 54 * .pi / 180,
                face.pitch.map({ $0.isFinite && abs($0) <= 36 }) ?? true,
                (0.20...0.65).contains(sqrt(norm) / face.width),
                arc * offset > 0, abs(lip) < 0.42
            else { throw Retry("landmarks") }
            self.offset = offset
            self.vertical = t
            self.arc = arc
            self.length = length
            self.angle = atan2(arc, 0.5) * 180 / .pi
        }
    }

    init(face: Face, reference: Face, compact: Bool) throws {
        guard let pitch = reference.pitch, pitch.isFinite, abs(pitch) <= 36,
            (20...60).contains(abs(reference.yaw)), let confidence = reference.confidence,
            // The rectangle detector and landmark detector report different confidence scales.
            // Require a unique, nested rectangle for an independent angle estimate.
            confidence > 0, confidence <= 1, reference.width.isFinite, reference.width > 0,
            face.width.isFinite, face.width > 0,
            hypot(reference.center.x - face.center.x, reference.center.y - face.center.y)
                <= 0.20 * min(face.width, reference.width),
            let h = reference.height, h > 0, let fh = face.height, fh > 0,
            face.marks.allSatisfy({ point in
                abs(point.x - reference.center.x) < reference.width * 0.5
                    && abs(point.y - reference.center.y) < h * 0.5
            }),
            Self.overlap(face, fh, reference, h) >= 0.6
        else { throw Retry("landmarks") }

        let shape = try Shape(face)
        // One angular estimate from the detector and two from observed proportions.
        // The sign comes from the detector and must agree with nose relief.
        let height = acos(min(1, 1.15 / shape.length)) * 180 / .pi
        let measures = [abs(reference.yaw), abs(shape.angle), height].sorted()
        let yaw = measures[1]
        guard shape.angle * reference.yaw > 0, measures[2] - measures[0] <= 27,
            (30...53).contains(yaw)
        else { throw Retry("landmarks") }
        self.init(degrees: reference.yaw.sign == .minus ? -yaw : yaw, compact: compact)
        _ = try self.confirm(face)
    }

    private init(degrees: Double, compact: Bool) {
        self.compact = compact
        self.degrees = degrees
        let theta = degrees * .pi / 180
        let base = trial.points
        let span = base[1].x - base[0].x
        let cx = (base[1].x + base[0].x) * 0.5
        // Landmark depths in eye-span units for a weak-perspective fit.
        self.points = zip(base, [0.0, 0.0, 0.50, 0.08, 0.08]).map { point, z in
            Point(x: cx + (point.x - cx) * cos(theta) + z * span * sin(theta), y: point.y)
        }
    }

    /// Interpolate the alignment of an already valid ordinary measurement.
    /// A small change near the oblique gate must not introduce a sudden
    /// scale jump. This path cannot recover a failed frontal transform.
    static func transition(_ face: Face, pose: TrialPose, compact: Bool) -> Self? {
        let amount = min(1, (abs(pose.offset) - 0.18) / 0.14)
        guard amount > 0, pose.noseFromMidline * pose.offset > 0,
            (try? RgbFrame.transform(face, TrialAlignment())) != nil
        else { return nil }
        let estimate = atan2(pose.noseFromMidline, 0.5) * 180 / .pi
        let projected = Self(
            degrees: min(45, max(-45, estimate)) * amount * amount * (3 - 2 * amount),
            compact: compact)
        guard (try? RgbFrame.transform(face, projected)) != nil else { return nil }
        return projected
    }

    /// The full image sometimes has an inverted, quantized yaw even with
    /// correct marks. Require a corroborating landmark detector reading in
    /// addition to *both* signed nose reliefs and the separate rectangle yaw.
    func verifyPair(_ primary: Face, _ local: Face) throws {
        let start = try Shape(primary)
        let end = try Shape(local, comparison: true)
        if end.length < 1.25 {
            guard abs(start.length - end.length) <= 0.08,
                abs(start.offset - end.offset) <= 0.06,
                abs(start.vertical - end.vertical) <= 0.06,
                start.angle * end.angle > 0,
                let primaryConfidence = primary.confidence, let localConfidence = local.confidence,
                min(primaryConfidence, localConfidence) >= 0.95
            else { throw Retry("landmarks") }
        }
        guard
            [primary.yaw, local.yaw].contains(where: {
                $0.isFinite && abs($0) >= 10 && $0 * degrees > 0
            })
        else { throw Retry("landmarks") }
    }

    // Losing native eye span in the second observation must never allow a
    // probe to take the stronger-resolution path. Enrollment enforces its
    // own minimum and will reject compact input entirely.
    mutating func refine(_ face: Face, imageWidth: Int) throws {
        _ = try confirm(face)
        if let reason = trial.distance(face, width: imageWidth) {
            guard reason == "closer" else { throw Retry(reason) }
            compact = true
        }
    }

    func comparisonRatios(_ face: Face) throws -> (offset: Double, vertical: Double) {
        try confirm(face, comparison: true)
    }

    func confirm(_ face: Face, comparison: Bool = false) throws -> (offset: Double, vertical: Double) {
        let shape = try Shape(face, comparison: comparison)
        guard abs(shape.angle - degrees) <= 18, abs(shape.arc * cos(degrees * .pi / 180)) <= 0.55
        else { throw Retry("landmarks") }
        _ = try RgbFrame.transform(face, self)
        return (shape.offset, shape.vertical)
    }

    private static func overlap(_ a: Face, _ h: Double, _ b: Face, _ k: Double) -> Double {
        let x = max(0, min(a.width, b.width, (a.width + b.width) * 0.5 - abs(a.center.x - b.center.x)))
        let y = max(0, min(h, k, (h + k) * 0.5 - abs(a.center.y - b.center.y)))
        let union = a.width * h + b.width * k - x * y
        return x * y / union
    }

    static func proposed(_ image: CVPixelBuffer, face: Face, compact: Bool) throws -> Self? {
        guard abs(face.noseOffset ?? 0) > 0.32, (try? Shape(face)) != nil else { return nil }
        do {
            return try detect(image, face: face, compact: compact)
        } catch let issue as Retry where issue.reason == "landmarks" {
            // A weak cue cannot authorize oblique alignment. Only ordinary
            // geometry is available in this case. Never hide a second face.
            return nil
        }
    }

    static func detect(_ image: CVPixelBuffer, face: Face, compact: Bool) throws -> Self {
        let request = VNDetectFaceRectanglesRequest()
        request.revision = VNDetectFaceRectanglesRequestRevision3
        try VNImageRequestHandler(cvPixelBuffer: image, orientation: .up).perform([request])
        let width = CVPixelBufferGetWidth(image)
        let height = CVPixelBufferGetHeight(image)
        guard let observations = request.results else { throw Retry("landmarks") }
        if observations.count > 1 { throw Retry("crowd") }
        let primary = observations.first?.measurements(width: width, height: height)
        if let primary {
            if let projection = try? Self(face: face, reference: primary, compact: compact) {
                return projection
            }
            guard face.width * 4 <= Double(min(width, height)), sameLocation(face, primary) else {
                throw Retry("landmarks")
            }
            return try Self(face: face, reference: localReference(image, face), compact: compact)
        }
        // On a distant subject the full field may lack a rectangle even
        // when all original landmarks are present. Preserve the native scale.
        guard compact, NativeDetail().distance(face, width: width) == nil else {
            throw Retry("landmarks")
        }
        return try Self(face: face, reference: localReference(image, face), compact: true)
    }

    /// A weak global rectangle is not itself a valid pose. A second detector
    /// view may measure yaw only at the same location and never in conflict
    /// with a reliable direction. The local box must pass the full fit.
    static func sameLocation(_ face: Face, _ box: Face) -> Bool {
        guard let h = box.height, h > 0, let fh = face.height, fh > 0,
            let confidence = box.confidence, confidence > 0, confidence <= 1,
            let pitch = box.pitch, abs(pitch) <= 36,
            let offset = face.noseOffset, abs(offset) > 0.32,
            box.yaw.isFinite, abs(box.yaw) <= 60,
            abs(box.yaw) < 20 || box.yaw * offset > 0,
            box.width > 0, min(face.width, box.width) >= 0.70 * max(face.width, box.width),
            min(h, fh) >= 0.70 * max(h, fh),
            hypot(box.center.x - face.center.x, box.center.y - face.center.y)
                <= 0.12 * min(face.width, box.width)
        else { return false }
        return face.marks.allSatisfy { p in
            abs(p.x - box.center.x) < box.width / 2 && abs(p.y - box.center.y) < h / 2
        }
    }

    private static func localReference(_ image: CVPixelBuffer, _ face: Face) throws -> Face {
        let w = CVPixelBufferGetWidth(image)
        let h = CVPixelBufferGetHeight(image)
        let side = min(w, h, max(256, Int(ceil(5 * face.width))))
        let x = min(w - side, max(0, Int(face.center.x) - side / 2))
        let y = min(h - side, max(0, Int(face.center.y) - side / 2))
        let bottom = h - y - side
        let crop = CIImage(cvPixelBuffer: image)
            .cropped(to: CGRect(x: x, y: bottom, width: side, height: side))
            .transformed(by: CGAffineTransform(translationX: -CGFloat(x), y: -CGFloat(bottom)))
        let request = VNDetectFaceRectanglesRequest()
        request.revision = VNDetectFaceRectanglesRequestRevision3
        try VNImageRequestHandler(ciImage: crop, orientation: .up).perform([request])
        guard let observations = request.results, observations.count == 1 else {
            throw Retry((request.results?.count ?? 0) > 1 ? "crowd" : "landmarks")
        }
        let box = observations[0].measurements(width: side, height: side)
        return Face(
            center: Point(x: box.center.x + Double(x), y: box.center.y + Double(y)),
            width: box.width, yaw: box.yaw, marks: [],
            height: box.height, pitch: box.pitch, confidence: box.confidence)
    }
}
