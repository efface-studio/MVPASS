import AVFoundation
import CoreImage
import Vision

/// A research-only test of smaller native footprints. No change to TrialAlignment,
/// camera capture, live enrollment, signed profiles, or the presentation challenge.
struct NativeDetail: AlignmentRules {
    private let trial = TrialAlignment()
    var maxOffset: Double { trial.maxOffset }
    var minLuma: Double { trial.minLuma }
    var maxLuma: Double { trial.maxLuma }
    var minSharpness: Double { trial.minSharpness }
    var maxResidual: Double { trial.maxResidual }
    var points: [Point] { trial.points }

    static func eyeSpan(_ face: Face) -> Double {
        guard face.marks.count == 5 else { return 0 }
        let a = face.marks[0]
        let b = face.marks[1]
        return hypot(a.x - b.x, a.y - b.y)
    }

    func distance(_ face: Face, width: Int) -> String? {
        if let reason = trial.distance(face, width: width), reason != "closer" {
            return reason
        }
        // Limit scale to 2.5x on the 35-pixel target eye axis. These are
        // sensor coordinates from two independent windows, never output pixels.
        let span = Self.eyeSpan(face)
        guard width > 0, face.width >= 40, face.width <= Double(width) * trial.maxFace,
            min(span, face.originalEyeSpan ?? span) * 2.5 >= 35.24,
            (0.20...0.65).contains(span / face.width)
        else { return "closer" }
        return nil
    }

    /// Reconcile a wandering rectangle only when all three native landmark
    /// sets still identify the same location. A box on its own cannot vote.
    static func correctedCenter(_ face: Face, first: Face, second: Face) -> Face? {
        let three = [face, first, second]
        let span = three.map(eyeSpan)
        let widths = three.map(\.width)
        guard let minimum = widths.min(), let maximum = widths.max(),
            minimum >= 40, maximum <= minimum * 1.32,
            widths.allSatisfy({ $0.isFinite && $0 > 0 }),
            let lo = span.min(), let hi = span.max(), lo > 0, hi <= 1.15 * lo, hi.isFinite,
            let turn = face.noseOffset, abs(turn) > 0.32,
            let h = face.height, h.isFinite, h > 0,
            three.allSatisfy({ current in
                guard let confidence = current.confidence, (0.95...1).contains(confidence),
                    let height = current.height, height.isFinite, height > 0,
                    min(height, h) >= 0.72 * max(height, h),
                    current.marks.count == 5, let offset = current.noseOffset, turn * offset > 0,
                    abs(turn - offset) <= 0.12,
                    hypot(current.center.x - face.center.x, current.center.y - face.center.y) <= 0.45
                        * minimum
                else { return false }
                return zip(face.marks, current.marks).allSatisfy { a, b in
                    hypot(a.x - b.x, a.y - b.y) <= min(0.1 * minimum, 0.3 * lo)
                }
            }),
            coincides(first, second),
            hypot(first.center.x - second.center.x, first.center.y - second.center.y) <= 0.08 * minimum,
            zip(first.marks, second.marks).allSatisfy({ a, b in
                hypot(a.x - b.x, a.y - b.y) <= 0.08 * minimum
            })
        else { return nil }
        let center = Point(
            x: (first.center.x + second.center.x) / 2,
            y: (first.center.y + second.center.y) / 2)
        guard
            face.marks.allSatisfy({ p in
                abs(p.x - center.x) < face.width / 2 && abs(p.y - center.y) < h / 2
            })
        else { return nil }
        return Face(
            center: center, width: face.width, yaw: face.yaw, marks: face.marks,
            height: h, pitch: face.pitch, confidence: face.confidence,
            originalEyeSpan: min(lo, face.originalEyeSpan ?? lo), expression: face.expression)
    }

    static func recenter(_ face: Face, windows: inout Windows) throws -> Face {
        let image = windows.image
        let w = CVPixelBufferGetWidth(image)
        let h = CVPixelBufferGetHeight(image)
        guard abs(face.noseOffset ?? 0) > 0.32, face.width * 5 < Double(min(w, h)),
            NativeDetail().distance(face, width: w) == nil
        else { return face }
        func regionAt(_ size: Int) throws -> Face? {
            let views = try windows.read(face, size: size)
            if views.count > 1 { throw Retry("crowd") }
            guard let candidate = views.first,
                NativeDetail().distance(candidate, width: w) == nil
            else { return nil }
            return candidate
        }
        let firstSize = max(160, Int(ceil(3 * face.width)))
        let secondSize = Int(ceil(5 * face.width))
        guard secondSize > firstSize, let first = try regionAt(firstSize),
            hypot(first.center.x - face.center.x, first.center.y - face.center.y) > 0.12
                * min(first.width, face.width),
            let second = try regionAt(secondSize)
        else { return face }
        return correctedCenter(face, first: first, second: second) ?? face
    }

    private static func region(_ image: CVPixelBuffer, left: Int, top: Int, size: Int) throws
        -> [Face]
    {
        let bottom = CVPixelBufferGetHeight(image) - top - size
        let crop = CIImage(cvPixelBuffer: image)
            .cropped(to: CGRect(x: left, y: bottom, width: size, height: size))
            .transformed(by: CGAffineTransform(translationX: -CGFloat(left), y: -CGFloat(bottom)))
        let request = VNDetectFaceLandmarksRequest()
        try VNImageRequestHandler(ciImage: crop, orientation: .up).perform([request])
        return (request.results ?? []).map {
            let face = $0.measurements(width: size, height: size, alignToEyes: true, motionCheck: true)
            func restore(_ p: Point) -> Point { Point(x: p.x + Double(left), y: p.y + Double(top)) }
            return Face(
                center: restore(face.center), width: face.width, yaw: face.yaw,
                marks: face.marks.map(restore), height: face.height, pitch: face.pitch,
                confidence: face.confidence, originalEyeSpan: face.originalEyeSpan,
                expression: face.expression)
        }
    }

    /// A full-frame miss warrants one tiled search before measuring a compact face.
    /// Cover the entire field. Never prefer the centre or an expected identity.
    static func search(_ image: CVPixelBuffer) throws -> [Face] {
        let width = CVPixelBufferGetWidth(image)
        let height = CVPixelBufferGetHeight(image)
        let side = min(640, width, height)
        func starts(_ length: Int) -> [Int] {
            let last = length - side
            let steps = max(1, Int(ceil(Double(last) / (0.75 * Double(side)))))
            return last == 0 ? [0] : (0...steps).map { $0 * last / steps }
        }
        var found = [Face]()
        for y in starts(height) {
            for x in starts(width) {
                let faces = try region(image, left: x, top: y, size: side)
                if faces.count > 1 { return faces }
                guard let face = faces.first else { continue }
                if let first = found.first {
                    guard coincides(first, face) else { return [first, face] }
                } else {
                    found.append(face)
                }
            }
        }
        return found
    }

    private static func coincides(_ a: Face, _ b: Face) -> Bool {
        let scale = min(a.width, b.width)
        guard scale > 0, abs(a.width - b.width) <= 0.24 * scale,
            hypot(a.center.x - b.center.x, a.center.y - b.center.y) <= 0.18 * scale,
            a.marks.count == 5, b.marks.count == 5
        else { return false }
        return zip(a.marks, b.marks).allSatisfy { u, v in hypot(u.x - v.x, u.y - v.y) <= 0.12 * scale }
    }

    // On a small face the bounding rectangle can shrink even with a stable
    // eye line. Require tighter centre and landmark agreement and a third
    // window in that case. Never replace the observed width for reporting.
    private static func anchors(_ a: Face, _ b: Face) -> Bool {
        let span = min(a.width, b.width)
        guard span > 0, abs(a.width - b.width) <= 0.4 * span,
            hypot(a.center.x - b.center.x, a.center.y - b.center.y) <= 0.1 * span,
            a.marks.count == 5, b.marks.count == 5
        else { return false }
        return zip(a.marks, b.marks).allSatisfy { u, v in hypot(u.x - v.x, u.y - v.y) <= 0.08 * span }
    }

    // The individual rectangles can jump when the detector changes scale.
    // Allow a median for tracking only if all three independent measurements
    // agree on facial anchors and eye scale. Never replace the physical span
    // used for resolution, alignment, presentation checks, or diagnostics.
    static func trackingWidth(_ face: Face, _ other: Face, _ third: Face) -> Double? {
        guard anchors(face, other), anchors(face, third), coincides(other, third) else { return nil }
        let spans = [eyeSpan(face), eyeSpan(other), eyeSpan(third)]
        guard let lo = spans.min(), let hi = spans.max(), lo > 0, hi <= 1.10 * lo else {
            return face.width
        }
        return [face.width, other.width, third.width].sorted()[1]
    }

    private static func corroboratedWidth(
        _ face: Face, _ other: Face, image: CVPixelBuffer, priorSize: Int
    ) throws
        -> Double?
    {
        guard anchors(face, other) else { return nil }
        let w = CVPixelBufferGetWidth(image)
        let h = CVPixelBufferGetHeight(image)
        var size = min(w, h, max(240, Int(ceil(4 * face.width))))
        if size == priorSize { size = min(w, h, size + Int(ceil(face.width))) }
        guard size != priorSize else { return nil }
        let x = min(w - size, max(0, Int(face.center.x) - size / 2))
        let y = min(h - size, max(0, Int(face.center.y) - size / 2))
        let detections = try region(image, left: x, top: y, size: size)
        guard detections.count == 1, let third = detections.first,
            NativeDetail().distance(third, width: w) == nil
        else { return nil }
        return trackingWidth(face, other, third)
    }

    /// Confined to one decoded exposure. An exact repeat of a rectangle is
    /// one observation, even when two geometry checks need the same crop.
    struct Windows {
        let image: CVPixelBuffer
        private var prior: (left: Int, top: Int, side: Int, observations: [Face])?

        init(_ image: CVPixelBuffer) {
            self.image = image
        }

        mutating func read(_ face: Face, size: Int) throws -> [Face] {
            let w = CVPixelBufferGetWidth(image)
            let h = CVPixelBufferGetHeight(image)
            guard size > 0, size <= min(w, h),
                (0..<Double(w)).contains(face.center.x), (0..<Double(h)).contains(face.center.y)
            else { throw Retry("landmarks") }
            let left = min(w - size, max(0, Int(face.center.x) - size / 2))
            let top = min(h - size, max(0, Int(face.center.y) - size / 2))
            if let prior, prior.left == left, prior.top == top, prior.side == size {
                return prior.observations
            }
            let observed = try region(image, left: left, top: top, size: size)
            prior = (left, top, size, observed)
            return observed
        }
    }

    /// Re-measure all five points locally. Preserve native framing and confidence.
    static func measured(
        _ face: Face, windows: inout Windows, includeContext: Bool = false,
        verifyPair: (Face, Face) throws -> Void = { _, _ in },
        ratios: (Face) throws -> (offset: Double, vertical: Double) = { current in
            let pose = try TrialPose(current)
            return (pose.offset, pose.vertical)
        }
    ) throws -> (face: Face, trackingWidth: Double) {
        let image = windows.image
        let w = CVPixelBufferGetWidth(image)
        let h = CVPixelBufferGetHeight(image)
        let rules = NativeDetail()
        if let reason = rules.distance(face, width: w) { throw Retry(reason) }
        let span = includeContext ? 4.0 : 3.0
        var size = min(w, h, max(160, Int(ceil(span * face.width))))
        var detections = try windows.read(face, size: size)
        // A narrow window can miss a backlit subject. Restore context on
        // a complete miss only. Never search past a conflicting observation.
        let wider = min(w, h, Int(ceil(5 * face.width)))
        if detections.isEmpty, wider > size {
            size = wider
            detections = try windows.read(face, size: size)
        }
        let inner = max(128, Int(ceil(2 * face.width)))
        if detections.isEmpty, inner < size {
            size = inner
            detections = try windows.read(face, size: size)
        }
        guard detections.count == 1, let other = detections.first,
            rules.distance(other, width: w) == nil
        else { throw Retry(detections.count > 1 ? "crowd" : "landmarks") }
        let width: Double
        if coincides(face, other) {
            width = face.width
        } else if let consensus = try corroboratedWidth(face, other, image: image, priorSize: size) {
            width = consensus
        } else {
            throw Retry("landmarks")
        }
        try verifyPair(face, other)
        let a = try ratios(face)
        let b = try ratios(other)
        guard abs(a.offset - b.offset) <= 0.12, abs(a.vertical - b.vertical) <= 0.12
        else { throw Retry("landmarks") }
        let mean = zip(face.marks, other.marks).map { p, q in
            Point(x: (p.x + q.x) / 2, y: (p.y + q.y) / 2)
        }
        let aligned = Face(
            center: face.center, width: face.width, yaw: face.yaw, marks: mean,
            height: face.height, pitch: face.pitch, confidence: face.confidence,
            originalEyeSpan: min(eyeSpan(face), eyeSpan(other), face.originalEyeSpan ?? .infinity),
            expression: face.expression)
        return (aligned, width)
    }
}
