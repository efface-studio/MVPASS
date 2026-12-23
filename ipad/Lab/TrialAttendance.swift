import Foundation


/// Foreground-only diagnostics. No name, image, vector, similarity score or wall time.
struct ScanTiming {
    var started: Int64 = 0
    var firstFrame: Int64?
    var firstFace: Int64?
    var matched: Int64?
    var serverWait: Int64?
    var finished: Int64?
    var confirmed = false
    var inferenceMS: [Int64] = []
    var issues: [String:Int] = [:]

    mutating func observe(face: Bool, at now: Int64) {
        if firstFrame == nil { firstFrame = now }
        if firstFace == nil && face { firstFace = now }
    }

    mutating func inference(_ duration: Int64) {
        if duration >= 0 && inferenceMS.count < 3 { inferenceMS.append(duration) }
    }

    mutating func record(_ reason: String) { issues[reason,default: 0] += 1 }

    var frequent: String? {
        guard let code = issues.max(by: { $0.value < $1.value })?.key else { return nil }
        return ["absent":"얼굴 찾기","multiple":"여러 얼굴","depth":"깊이 누락","plane":"입체감 확인",
                "format":"센서 형식","motion":"움직임","center":"얼굴 잘림","blur":"초점","light":"조명",
                "closer":"거리가 멂","farther":"거리가 가까움","landmarks":"눈·코·입 찾기",
                "unknown":"등록 정보 불일치","ambiguous":"후보 중복","changed":"대상 변경",
                "clock":"카메라 시각","camera":"카메라 연결","server":"서버 확인"][code]
    }
}

struct RecentScans {
    private(set) var entries: [ScanTiming] = []
    var latest: ScanTiming? { entries.last }
    var completedMS: [Int64] {
        entries.compactMap { scan in
            guard scan.confirmed, let end = scan.finished else { return nil }
            return end-scan.started
        }.sorted()
    }

    mutating func append(_ scan: ScanTiming) {
        guard let end = scan.finished, end >= scan.started else { return }
        if entries.count == 20 { entries.removeFirst() }
        entries.append(scan)
    }

    static func percentile95(_ sorted: [Int64]) -> Int64? {
        guard !sorted.isEmpty else { return nil }
        return sorted[(sorted.count*95+99)/100-1]
    }

    var inferenceMS: [Int64] { entries.flatMap(\.inferenceMS).sorted() }
}

enum DepthEvidence: Equatable { case relief, sparse, flat, format }

/// Upright TrueDepth image synchronized with the video frame. Work in inverse depth
/// so that a tilted plane remains affine in image coordinates.
struct DepthSurface {
    let width, height, stride: Int
    let pixels: UnsafeBufferPointer<Float>

    func supports(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> Bool {
        evidence(face,videoWidth: videoWidth,videoHeight: videoHeight,sideView: sideView) == .relief
    }

    func evidence(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> DepthEvidence {
        guard width > 0, height > 0, stride >= width, pixels.count >= stride * height,
              videoWidth > 0, videoHeight > 0, width * videoHeight == height * videoWidth,
              let offset = face.noseOffset else { return .format }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let scale = Double(width)/Double(videoWidth)
        let dx = (b.x-a.x)*scale, dy = (b.y-a.y)*scale
        let span = hypot(dx,dy)
        guard span.isFinite,span > 1 else { return .sparse }
        // Follow the size of the face, not the depth camera resolution. At least
        // half of every patch must be actual finite samples from this same frame.
        let radius = Int(min(8,max(2,(span*0.065).rounded())))
        let diameter = 2*radius + 1
        let area = diameter*diameter
        var values: [Double] = []
        values.reserveCapacity(area)
        func patch(_ u: Double, _ v: Double) -> (value: Double, noise: Double)? {
            let x = (nose.x*scale+u*dx-v*dy).rounded()
            let y = (nose.y*scale+u*dy+v*dx).rounded()
            guard x >= Double(radius), y >= Double(radius),
                  x < Double(width-radius), y < Double(height-radius) else { return nil }
            values.removeAll(keepingCapacity: true)
            for j in (Int(y)-radius)...(Int(y)+radius) {
                for i in (Int(x)-radius)...(Int(x)+radius) {
                    let z = Double(pixels[j*stride+i])
                    if z.isFinite && z > 0 { values.append(1/z) }
                }
            }
            guard values.count > area/2 else { return nil }
            let mid = values.count/2
            values.sort()
            let median = values[mid]
            for index in values.indices { values[index] = abs(values[index]-median) }
            values.sort()
            return (median,values[mid])
        }
        // On a turned face, avoid sampling beyond the contour on the far side.
        let shift = sideView ? max(-0.18,min(0.18,offset)) : 0
        let l = 0.48 + min(0,shift), r = 0.48 - max(0,shift)
        let mix = l / (l + r)
        var curved = 0, observed = 0
        // Cover the bridge and tip even if one narrow band has no IR return.
        // A single spike cannot supply the three required supporting rows.
        for v in [-0.24,-0.12,0.0,0.12,0.24] {
            guard let left = patch(-l,v), let tip = patch(0,v), let right = patch(r,v) else { continue }
            observed += 1
            let relief = tip.value - (left.value*(1-mix) + right.value*mix)
            let noise = tip.noise + left.noise*(1-mix) + right.noise*mix
            let precision = Double(Float16.ulpOfOne)*tip.value
            if relief > max(3*noise,8*precision) { curved += 1 }
        }
        guard observed >= 3 else { return .sparse }
        return curved >= 3 ? .relief : .flat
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

/// A decision always needs three complete, independently timed, depth-supported
/// probes. A short sensor dropout adds no evidence. A second face, motion outside
/// the track, a planar sample or a time discontinuity invalidates the track.
struct AttendanceScan {
    let gallery: [[Vector]]
    private(set) var status = TrialStatus(step: .compare,instruction: "카메라를 바라봐 주세요")
    private(set) var issue: String?
    private var first: Face?
    private var lastProbe: Int64?
    private var previous: Int64?
    private var probes: [Vector] = []
    private let quality = TrialAlignment()

    init(gallery: [[Vector]]) { self.gallery = gallery }

    mutating func reset(_ text: String) {
        first = nil
        lastProbe = nil
        previous = nil
        probes.removeAll(keepingCapacity: true)
        status = TrialStatus(step: .compare,instruction: text)
    }

    private mutating func reject(_ reason: String, _ text: String, preserve: Bool = false) {
        issue = reason
        if preserve {
            status.holding = false
            status.instruction = text
        } else { reset(text) }
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?,
                        now: Int64, extract: ([Float]) throws -> Vector) throws -> LocalMatch? {
        issue = nil
        guard faces.count == 1, var face = faces.first else {
            if faces.isEmpty { reject("absent","카메라를 바라봐 주세요") }
            else { reject("multiple","한 분만 화면에 서 주세요") }
            return nil
        }
        if let previous, now <= previous {
            reject("clock","잠시 멈춰 주세요")
            return nil
        }
        if let lastProbe, now-lastProbe > 550 { reset("카메라를 바라봐 주세요") }
        previous = now
        if let first, hypot(first.center.x-face.center.x,first.center.y-face.center.y) > first.width*0.28 ||
            abs(first.width-face.width) > first.width*0.28 {
            reject("motion","잠시 움직이지 말아 주세요")
            return nil
        }
        if let problem = quality.distance(face, width: rgb.width) {
            reject(problem,quality.hint(problem))
            return nil
        }
        guard let offset = face.noseOffset else {
            reject("landmarks","두 눈과 코가 보이도록 해 주세요",preserve: true)
            return nil
        }
        if !face.yaw.isFinite { face.yaw = 0 }
        let depth = surface?.evidence(face,videoWidth: rgb.width,videoHeight: rgb.height,
                                      sideView: abs(offset) >= 0.055) ?? .sparse
        guard depth == .relief else {
            switch depth {
            case .sparse: reject("depth","전면 카메라를 가리지 말아 주세요",preserve: true)
            case .flat: reject("plane","카메라를 눈높이에 맞춰 주세요")
            default: reject("format","깊이 카메라 연결을 확인해 주세요")
            }
            return nil
        }
        if let lastProbe, now-lastProbe < 180 { return nil }
        var aligned: [Float]
        do { aligned = try rgb.align(face,quality,border: .sfaceContext) }
        catch let issue as Retry {
            reject(issue.reason,quality.hint(issue.reason),preserve: ["blur","light","landmarks"].contains(issue.reason))
            return nil
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self,repeating: 0) } }
        let sample = try extract(aligned)
        if first == nil { first = face }
        lastProbe = now
        probes.append(sample)
        status.holding = true
        status.percent = probes.count * 100 / 3
        status.instruction = "얼굴을 확인하고 있습니다"
        guard probes.count == 3 else { return nil }
        let match = LocalMatch.identify(probes,gallery: gallery)
        reset("카메라를 바라봐 주세요")
        return match
    }
}

#if os(iOS)
import AVFoundation

/// The iPhone pilot and standalone camera use the same synchronized TrueDepth
/// format and orientation. Neither accepts unsynchronized color-only frames.
func trialSynchronizer(session: AVCaptureSession, video: AVCaptureVideoDataOutput,
                       depth: AVCaptureDepthDataOutput) throws -> AVCaptureDataOutputSynchronizer {
    guard let camera = AVCaptureDevice.default(.builtInTrueDepthCamera, for: .video, position: .front)
    else { throw Retry("depth") }
    let input = try AVCaptureDeviceInput(device: camera)
    video.alwaysDiscardsLateVideoFrames = true
    depth.alwaysDiscardsLateDepthData = true
    depth.isFilteringEnabled = false
    session.beginConfiguration()
    defer { session.commitConfiguration() }
    if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
    guard session.canAddInput(input) else { throw Retry("camera") }
    session.addInput(input)
    guard session.canAddOutput(video) else { session.removeInput(input); throw Retry("camera") }
    session.addOutput(video)
    video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    guard session.canAddOutput(depth) else {
        session.removeOutput(video); session.removeInput(input); throw Retry("depth")
    }
    session.addOutput(depth)
    do {
        guard let imageLink = video.connection(with: .video), let depthLink = depth.connection(with: .depthData)
        else { throw Retry("depth") }
        let imageSize = CMVideoFormatDescriptionGetDimensions(camera.activeFormat.formatDescription)
        let formats = camera.activeFormat.supportedDepthDataFormats.filter {
            let mapSize = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
            guard mapSize.width*imageSize.height == mapSize.height*imageSize.width else { return false }
            let type = CMFormatDescriptionGetMediaSubType($0.formatDescription)
            return type == kCVPixelFormatType_DepthFloat16 || type == kCVPixelFormatType_DepthFloat32
        }
        guard let format = formats.max(by: {
            CMVideoFormatDescriptionGetDimensions($0.formatDescription).width <
            CMVideoFormatDescriptionGetDimensions($1.formatDescription).width
        }) else { throw Retry("depth") }
        try camera.lockForConfiguration()
        camera.activeDepthDataFormat = format
        camera.unlockForConfiguration()
        for link in [imageLink, depthLink] {
            link.isEnabled = true
            if link.isVideoMirroringSupported {
                link.automaticallyAdjustsVideoMirroring = false
                link.isVideoMirrored = false
            }
            if #available(iOS 17, *) {
                let rotation = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
                let angle = rotation.videoRotationAngleForHorizonLevelCapture
                guard link.isVideoRotationAngleSupported(angle) else { throw Retry("depth") }
                link.videoRotationAngle = angle
            } else if link.isVideoOrientationSupported { link.videoOrientation = .portrait }
            else { throw Retry("depth") }
        }
        return AVCaptureDataOutputSynchronizer(dataOutputs: [video,depth])
    } catch {
        session.removeOutput(depth)
        session.removeOutput(video)
        session.removeInput(input)
        throw error
    }
}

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
