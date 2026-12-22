import Foundation

/// Borrowed from a synchronized, upright, unmirrored TrueDepth buffer.
/// Inverse depth is affine on a planar surface, including one held at a tilt.
struct DepthSurface {
    let width, height, stride: Int
    let pixels: UnsafeBufferPointer<Float>

    func supports(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> Bool {
        guard width > 0, height > 0, stride >= width, pixels.count >= stride * height,
              videoWidth > 0, videoHeight > 0, width * videoHeight == height * videoWidth,
              face.marks.count == 5 else { return false }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let dx = b.x-a.x, dy = b.y-a.y
        guard dx > 0, dy.isFinite, dx.isFinite else { return false }

        func patch(_ u: Double, _ v: Double) -> (value: Double, noise: Double)? {
            let x = (nose.x+u*dx-v*dy)*Double(width)/Double(videoWidth)
            let y = (nose.y+u*dy+v*dx)*Double(height)/Double(videoHeight)
            guard x >= 2, y >= 2, x < Double(width-2), y < Double(height-2) else { return nil }
            var values: [Double] = []
            for j in (Int(y)-2)...(Int(y)+2) {
                for i in (Int(x)-2)...(Int(x)+2) {
                    let z = Double(pixels[j*stride+i])
                    if z.isFinite, z > 0 { values.append(1/z) }
                }
            }
            guard values.count > 12 else { return nil }
            let mid = values.count/2
            let median = values.sorted()[mid]
            return (median,values.map { abs($0-median) }.sorted()[mid])
        }

        // On a turned face the nose moves toward one contour. Keep the far cheek
        // inside the eye line instead of sampling beyond it. Interpolate inverse
        // depth at the tip with the actual unequal distances to cancel plane tilt.
        let eyeSpanSquared = dx*dx + dy*dy
        guard eyeSpanSquared > 1,eyeSpanSquared.isFinite else { return false }
        let offset = ((nose.x-a.x)*dx + (nose.y-a.y)*dy) / eyeSpanSquared - 0.5
        guard offset.isFinite else { return false }
        let shift = sideView ? max(-0.18,min(0.18,offset)) : 0
        let l = 0.48 + min(0,shift), r = 0.48 - max(0,shift)
        let mix = l / (l + r)
        var curved = 0
        for v in [-0.10, 0.0, 0.10] {
            guard let left = patch(-l,v), let tip = patch(0,v), let right = patch(r,v)
            else { continue }
            let relief = tip.value - (left.value*(1-mix) + right.value*mix)
            let noise = tip.noise + left.noise*(1-mix) + right.noise*mix
            // Require curvature beyond local patch noise and depth quantization.
            // This is a development screen for planar presentations, not certified PAD.
            let precision = Double(Float16.ulpOfOne)*tip.value
            if relief > max(3*noise,8*precision) { curved += 1 }
        }
        return curved >= 2
    }
}

/// Local, low-risk attendance only. OpenCV Zoo's published SFace reference
/// is a 1:1 operating point. Do not copy it into signed production profiles.
struct LocalMatch {
    enum Reason: Equatable { case match, unknown, ambiguous, changed }
    let reason: Reason
    let index: Int?
    static let reference = 0.363

    static func consistent(_ views: [Vector]) -> Bool {
        guard views.count == 3 else { return false }
        // Each view must be supported by at least one other view.
        return views.indices.allSatisfy { i in
            views.indices.contains { j in i != j && views[i].similarity(views[j]) >= reference }
        }
    }

    /// More than one plausible identity, even in just one frame, is a rejection.
    /// No fallback to the nearest neighbor when all scores are poor.
    static func identify(_ probes: [Vector], gallery: [[Vector]]) -> LocalMatch {
        guard probes.count == 3, consistent(probes) else { return .init(reason: .changed,index: nil) }
        var selected: Int?
        for probe in probes {
            var winner: Int?
            for (i, records) in gallery.enumerated() {
                guard records.count == 3 else { return .init(reason: .unknown,index: nil) }
                let support = records.reduce(0) { $0 + (probe.similarity($1) >= reference ? 1 : 0) }
                if support == 0 { continue }
                guard support >= 2, winner == nil else { return .init(reason: .ambiguous,index: nil) }
                winner = i
            }
            guard let winner else { return .init(reason: .unknown,index: nil) }
            guard selected == nil || selected == winner else { return .init(reason: .changed,index: nil) }
            selected = winner
        }
        return .init(reason: .match,index: selected)
    }
}

/// Accept three independent frames in a continuous, depth-supported observation.
/// A missed or ambiguous face discards the current observation.
struct AttendanceScan {
    let gallery: [[Vector]]
    private(set) var status = TrialStatus(step: .compare)
    private var first: Face?
    private var firstTime: Int64?
    private var previous: Int64?
    private var probes: [Vector] = []

    init(gallery: [[Vector]]) { self.gallery = gallery }

    mutating func reset(_ text: String) {
        first = nil
        firstTime = nil
        previous = nil
        probes.removeAll()
        status = TrialStatus(step: .compare,instruction: text)
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?,
                        now: Int64, extract: ([Float]) throws -> Vector) throws -> LocalMatch? {
        guard faces.count == 1, var face = faces.first else {
            reset(faces.isEmpty ? "얼굴을 화면에 맞춰 주세요" : "한 분만 화면에 서 주세요")
            return nil
        }
        guard face.marks.count == 5 else { reset("눈과 코, 입이 보이게 해 주세요"); return nil }
        if !face.yaw.isFinite { face = Face(center: face.center,width: face.width,yaw: 0,marks: face.marks) }
        guard let surface, surface.supports(face,videoWidth: rgb.width,videoHeight: rgb.height) else {
            reset("정면에서 얼굴 전체가 보이게 해 주세요")
            return nil
        }
        if let previous, let first, now <= previous || now-previous > 550 ||
            hypot(first.center.x-face.center.x,first.center.y-face.center.y) > first.width*0.28 ||
            abs(first.width-face.width) > first.width*0.28 {
            reset("다시 정면을 바라봐 주세요")
            return nil
        }
        previous = now
        if let firstTime, now-firstTime < Int64(probes.count)*180 { return nil }
        var aligned: [Float]
        do { aligned = try rgb.align(face,TrialAlignment()) }
        catch let issue as Retry {
            let hint = ["center":"얼굴을 중앙에 맞춰 주세요","light":"밝은 곳에서 시도해 주세요",
                        "closer":"조금 더 가까이 와 주세요","farther":"조금 뒤로 물러나 주세요",
                        "blur":"잠시 움직이지 말아 주세요"]
            reset(hint[issue.reason] ?? "정면을 바라봐 주세요")
            return nil
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self,repeating: 0) } }
        if first == nil { first = face; firstTime = now }
        probes.append(try extract(aligned))
        status.holding = true
        status.percent = probes.count * 100 / 3
        status.instruction = "얼굴을 확인하고 있습니다"
        guard probes.count == 3 else { return nil }
        let match = LocalMatch.identify(probes,gallery: gallery)
        reset("정면을 바라봐 주세요")
        return match
    }
}

#if os(iOS)
import AVFoundation

func withDepthSurface(_ depth: AVDepthData, body: (DepthSurface?) throws -> Void) rethrows {
    let converted = depth.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
    let buffer = converted.depthDataMap
    guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_DepthFloat32,
          CVPixelBufferLockBaseAddress(buffer,.readOnly) == kCVReturnSuccess else { try body(nil); return }
    defer { CVPixelBufferUnlockBaseAddress(buffer,.readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { try body(nil); return }
    let height = CVPixelBufferGetHeight(buffer)
    let stride = CVPixelBufferGetBytesPerRow(buffer) / MemoryLayout<Float>.stride
    let pixels = UnsafeBufferPointer(start: base.assumingMemoryBound(to: Float.self),count: height*stride)
    try body(DepthSurface(width: CVPixelBufferGetWidth(buffer),height: height,stride: stride,pixels: pixels))
}
#endif
