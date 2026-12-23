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

enum DepthEvidence: Equatable {
    case relief, subtle, uncertain, tooSmall, sparse, flat, format

    var hint: String {
        switch self {
        case .tooSmall: return "조금 더 가까이 와 주세요"
        case .sparse: return "전면 카메라를 가리지 말아 주세요"
        case .format: return "깊이 카메라 연결을 확인해 주세요"
        case .flat: return "얼굴을 카메라에 직접 보여 주세요"
        default: return "얼굴을 확인하고 있어요. 잠시 멈춰 주세요"
        }
    }
}

/// A small but spatially consistent relief needs evidence from several
/// synchronized frames of the same track. Never accumulate a flat or noisy map.
struct DepthTrack {
    private var previous: (time: Int64, center: Point, width: Double)?
    private var began: Int64 = 0
    private var count = 0

    mutating func confirm(_ evidence: DepthEvidence, face: Face, now: Int64) -> DepthEvidence {
        guard evidence == .subtle || evidence == .relief else {
            self = DepthTrack()
            return evidence
        }
        if let last = previous, now > last.time, now - last.time <= 350,
           abs(last.width - face.width) <= last.width * 0.15,
           hypot(last.center.x-face.center.x,last.center.y-face.center.y) <= last.width * 0.18 {
            count += 1
        } else {
            count = 1
            began = now
        }
        previous = (now, face.center, face.width)
        if evidence == .subtle && (count < 3 || now - began < 160) { return .subtle }
        return .relief
    }
}

/// Upright TrueDepth image synchronized with the video frame. Work in inverse depth
/// so that a tilted plane remains affine in image coordinates.
struct DepthSurface {
    let width, height, stride: Int
    let pixels: UnsafeBufferPointer<Float>

    func supports(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> Bool {
        evidence(face,videoWidth: videoWidth,videoHeight: videoHeight,sideView: sideView) == .relief
    }

    // At a small inter-ocular span, interpolating to a larger image would
    // invent evidence. Fit an arc to native, disjoint pixels instead. Remove
    // the plane through the cheeks in inverse depth and require two genuine
    // shoulders on either side of the nose across at least five sections.
    // This path is never sufficient without a temporal confirmation.
    private func compactEvidence(nose: Point, scale: Double, dx: Double, dy: Double,
                                 shift: Double) -> DepthEvidence {
        let span = hypot(dx,dy)
        let x = nose.x*scale, y = nose.y*scale
        guard x.isFinite, y.isFinite, x >= 0, y >= 0, x < Double(width), y < Double(height) else { return .format }
        let asymmetry = max(-0.16,min(0.16,shift))
        let left = Int(((0.66 + min(0,asymmetry))*span).rounded())
        let right = Int(((0.66 - max(0,asymmetry))*span).rounded())
        let xs = [-left,-(left/2),0,right/2,right]
        var observed = 0, heights = [Double]()
        var seen = Set<Int>()
        for j in -3...3 {
            var section = [Double]()
            for i in xs {
                let u = Int((x+(Double(i)*dx-Double(j)*dy)/span).rounded())
                let v = Int((y+(Double(i)*dy+Double(j)*dx)/span).rounded())
                guard u >= 0, v >= 0, u < width, v < height, seen.insert(v*stride+u).inserted else { break }
                let z = Double(pixels[v*stride+u])
                guard z.isFinite, (0.15...2.5).contains(z) else { break }
                section.append(1/z)
            }
            guard section.count == 5 else { continue }
            observed += 1
            guard abs(1/section[0]-1/section[4]) < 0.080 else { continue }
            func rise(_ i: Int) -> Double {
                let fraction = Double(xs[i]+left)/Double(left+right)
                let expected = section[0]*(1-fraction)+section[4]*fraction
                return 1/expected-1/section[i]
            }
            let peak = rise(2), l = rise(1), r = rise(3)
            guard (0.008...0.060).contains(peak), min(l,r) >= peak*0.15,
                  max(l,r) <= peak*0.96, abs(l-r) < 0.6*peak else { continue }
            heights.append(peak)
        }
        guard observed >= 5 else { return .sparse }
        guard heights.count >= 5 else { return heights.isEmpty ? .flat : .uncertain }
        heights.sort()
        let mid = heights[heights.count/2]
        guard heights.filter({ abs($0-mid) <= mid*0.35 }).count >= 5 else { return .uncertain }
        return .subtle
    }

    func evidence(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> DepthEvidence {
        guard width > 0, height > 0, stride >= width, pixels.count >= stride * height,
              videoWidth > 0, videoHeight > 0, width * videoHeight == height * videoWidth,
              let offset = face.noseOffset else { return .format }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let scale = Double(width)/Double(videoWidth)
        let dx = (b.x-a.x)*scale, dy = (b.y-a.y)*scale
        let span = hypot(dx,dy)
        guard span.isFinite else { return .format }
        // Enough independent sensor samples for the nose and both cheeks.
        // When the depth map is smaller than RGB, enlarging RGB cannot help.
        let original = face.originalEyeSpan.map { $0*scale } ?? span
        guard span >= 10, original >= 10 else { return .tooSmall }
        guard (span < 14) == (original < 14) else { return .uncertain }
        if span < 14 {
            return compactEvidence(nose:nose,scale:scale,dx:dx,dy:dy,shift:sideView ? offset : 0)
        }
        // Follow the size of the face, not the depth camera resolution. At least
        // half of every patch must be actual finite samples from this same frame.
        let radius = Int(min(8,max(1,(span*0.065).rounded())))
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
            let metres = 1/(tip.value-relief) - 1/tip.value
            if relief > max(3*noise,8*precision), metres < 0.065,
               abs(1/left.value - 1/right.value) < 0.100 { curved += 1 }
        }
        guard observed >= 3 else { return .sparse }
        if curved >= 3 { return .relief }

        // At distance the inverse-depth contrast of a real nose decreases.
        // Check a second, wider section across the cheeks in metres. Both
        // intermediate patches must support a broad contour, not a single
        // raised point. A slanted print is still a plane in inverse depth.
        let outerL = l + 0.18, outerR = r + 0.18
        let weight = outerL / (outerL + outerR)
        var contours = 0, valid = 0, uncertain = false
        for v in [-0.30, -0.15, 0.0, 0.15, 0.30] {
            guard let left = patch(-outerL,v), let right = patch(outerR,v),
                  let innerL = patch(-outerL/2,v), let innerR = patch(outerR/2,v),
                  let tip = patch(0,v) else { continue }
            valid += 1
            let base = left.value * (1-weight) + right.value * weight
            let center = 1/tip.value
            let height = 1/base - center
            let noise = (tip.noise + left.noise*(1-weight) + right.noise*weight) * center * center
            let precision = Double(Float16(center).ulp)
            if height > 0.002 || noise > 0.003 { uncertain = true }
            guard height > max(0.004, 3*precision, 1.2*noise), height < 0.065,
                  abs(1/left.value - 1/right.value) < 0.080 else { continue }
            let riseL = 2/(left.value + base) - 1/innerL.value
            let riseR = 2/(right.value + base) - 1/innerR.value
            let floor = max(0.001,precision)
            if min(riseL,riseR) > floor && (riseL+riseR)/2 < height-floor { contours += 1 }
        }
        guard valid >= 3 else { return .sparse }
        if contours >= 3 { return .subtle }
        return uncertain || curved > 0 ? .uncertain : .flat
    }
}

/// Local, low-risk attendance only. OpenCV Zoo's published SFace reference
/// is a 1:1 operating point. Do not copy it into signed production profiles.
struct LocalMatch {
    enum Reason: Equatable { case match, unknown, ambiguous, changed }
    let reason: Reason
    let index: Int?
    static let reference = 0.363

    // A rejection-only guard for the trial. It never admits anyone below the
    // reference. Calibrate the joint operating point using independent people.
    static let separation = 0.05

    static func validCount(_ count: Int) -> Bool { count == 3 || count == 5 }

    static func consistent(_ views: [Vector]) -> Bool {
        guard validCount(views.count), let front = views.first else { return false }
        guard views.dropFirst().allSatisfy({ front.similarity($0) >= reference }) else { return false }
        guard views.count == 5 else { return true }
        // Reject a side view that only resembles the anchor. Each real
        // direction must be backed by two other views in the final set.
        return views.indices.allSatisfy { i in
            views.indices.filter { i != $0 && views[i].similarity(views[$0]) >= reference }.count >= 2
        }
    }

    static func overlaps(_ views: [Vector], gallery: [[Vector]]) -> Bool {
        // Registration must also catch a conflict in a later view. A negative
        // result on the first orientation does not clear the rest of the set.
        gallery.contains { records in
            !validCount(records.count) || views.contains { probe in
                records.contains { probe.similarity($0) >= reference }
            }
        }
    }

    // Same majority requirement for three legacy views and five new ones.
    // Never turn an extra angle into an additional independent chance to pass.
    static func support(_ probe: Vector, against views: [Vector]) -> (majority: Double, peak: Double) {
        guard validCount(views.count) else { return (-1,-1) }
        // Only the median and maximum are used. Keep the top three values
        // without allocating or sorting a new array for each gallery entry.
        var best = -1.0, second = -1.0, third = -1.0
        for view in views {
            let value = probe.similarity(view)
            if value > best { third = second; second = best; best = value }
            else if value > second { third = second; second = value }
            else { third = max(third,value) }
        }
        return (views.count == 3 ? second : third, best)
    }

    static func identify(_ probes: [Vector], gallery: [[Vector]]) -> LocalMatch {
        guard probes.count == 3, consistent(probes), probes[1].similarity(probes[2]) >= reference
        else { return .init(reason: .changed,index: nil) }
        guard !gallery.isEmpty, gallery.allSatisfy({ validCount($0.count) })
        else { return .init(reason: .unknown,index: nil) }
        var selected: Int?
        for probe in probes {
            var winner: Int?
            var evidence = -1.0, competitor = -1.0
            for (i,records) in gallery.enumerated() {
                let score = support(probe,against:records)
                if score.peak < reference {
                    competitor = max(competitor,score.peak)
                    continue
                }
                guard score.majority >= reference, winner == nil else {
                    return .init(reason: .ambiguous,index: nil)
                }
                winner = i
                evidence = score.majority
            }
            guard let winner else { return .init(reason: .unknown,index: nil) }
            guard evidence-competitor >= separation else { return .init(reason: .ambiguous,index: nil) }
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
    private(set) var depthCheck: DepthEvidence?
    private var previousFace: Face?
    private var firstProbe: Int64?
    private var lastProbe: Int64?
    private var previous: Int64?
    private var probes: [Vector] = []
    private var depthTrack = DepthTrack()
    private let quality = TrialAlignment()

    init(gallery: [[Vector]]) { self.gallery = gallery }

    mutating func reset(_ text: String) {
        previousFace = nil
        firstProbe = nil
        depthTrack = DepthTrack()
        lastProbe = nil
        previous = nil
        probes.removeAll(keepingCapacity: true)
        status = TrialStatus(step: .compare,instruction: text)
    }

    private mutating func reject(_ reason: String, _ text: String, preserve: Bool = false) {
        issue = reason
        if preserve {
            depthTrack = DepthTrack()
            status.holding = false
            status.instruction = text
        } else { reset(text) }
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?,
                        now: Int64, extract: ([Float]) throws -> Vector) throws -> LocalMatch? {
        issue = nil
        depthCheck = nil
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
        // Follow a continuous walk with a bounded inter-frame displacement.
        // A gap, a second face or a sudden scale change always breaks the track.
        if let firstProbe, now-firstProbe > 1200 { reset("카메라를 바라봐 주세요") }
        if let first = previousFace, hypot(first.center.x-face.center.x,first.center.y-face.center.y) > first.width*0.28 ||
            abs(first.width-face.width) > first.width*0.28 {
            reject("motion","잠시 움직이지 말아 주세요")
            return nil
        }
        if let problem = quality.distance(face, width: rgb.width) {
            reject(problem,quality.hint(problem))
            return nil
        }
        guard let pose = try? TrialPose(face) else {
            reject("landmarks","두 눈과 코가 보이도록 해 주세요",preserve: true)
            return nil
        }
        if !face.yaw.isFinite { face.yaw = 0 }
        let sampleDepth = surface?.evidence(face,videoWidth: rgb.width,videoHeight: rgb.height,
                                            sideView: abs(pose.offset) >= 0.055) ?? .sparse
        let depth = depthTrack.confirm(sampleDepth,face:face,now:now)
        depthCheck = depth
        switch depth {
        case .relief: break
        case .subtle:
            status.holding = false
            status.instruction = depth.hint
            return nil
        case .uncertain, .sparse: reject("depth",depth.hint,preserve:true); return nil
        case .tooSmall: reject("closer",depth.hint); return nil
        case .flat: reject("plane",depth.hint); return nil
        case .format: reject("format",depth.hint); return nil
        }
        previousFace = face
        if let lastProbe, now-lastProbe < 180 { return nil }
        var aligned: [Float]
        do { aligned = try rgb.align(face,quality,border: .sfaceContext) }
        catch let issue as Retry {
            reject(issue.reason,quality.hint(issue.reason),preserve: ["blur","light","landmarks"].contains(issue.reason))
            return nil
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self,repeating: 0) } }
        do { _ = try TrialQuality.score(aligned) }
        catch let issue as Retry {
            reject(issue.reason,quality.hint(issue.reason))
            return nil
        }
        let sample = try extract(aligned)
        if firstProbe == nil { firstProbe = now }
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

/// Prefer a detailed, matched pair over a larger color frame with less depth.
struct TrialResolution: Equatable {
    let videoWidth, videoHeight, depthWidth, depthHeight: Int
    var horizontalFOV: Double = 0
    var videoFPS: Int = 0

    var isCompatible: Bool {
        videoWidth > 0 && videoHeight > 0 && depthWidth > 0 && depthHeight > 0 &&
        videoWidth * depthHeight == videoHeight * depthWidth
    }

    // Limit full BGRA processing on a kiosk. A 4K color image does not add
    // depth samples, and can starve the synchronized frames used for matching.
    var priority: (Int, Int, Int) {
        let pixels = videoWidth * videoHeight
        let detail = min(min(videoWidth,videoHeight), 2 * min(depthWidth,depthHeight))
        return (detail, depthWidth * depthHeight, pixels)
    }

    var fitsCaptureBudget: Bool {
        // Include recent square front sensors, but avoid 4K BGRA buffers.
        max(videoWidth,videoHeight) <= 2048 && videoWidth*videoHeight <= 4_194_304
    }

    // At a fixed distance apparent size depends on both the native samples
    // and the lens. Prefer a pair that resolves both planes, not digital zoom.
    var angularDetail: Double? {
        guard (45...125).contains(horizontalFOV) else { return nil }
        let span = 2*tan(horizontalFOV * .pi/360)
        return min(Double(videoWidth)/26,Double(depthWidth)/14)/span
    }

    func preferred(over other: TrialResolution) -> Bool {
        if fitsCaptureBudget != other.fitsCaptureBudget { return fitsCaptureBudget }
        if let a = angularDetail, let b = other.angularDetail, abs(a-b) > 0.0001 { return a > b }
        // Never discard measured depth detail to run a faster colour stream.
        if priority.0 == other.priority.0 && priority.1 == other.priority.1 &&
            min(videoWidth,other.videoWidth) >= 1920 && videoFPS != other.videoFPS {
            return videoFPS > other.videoFPS
        }
        return priority > other.priority
    }
}

#if os(iOS) || MVPASS_DEVICE_BENCH
import AVFoundation

func withTrialFrame(_ image: CVPixelBuffer, enrollment: Bool,
                    detail: (DetailOutcome) -> Void = { _ in },
                    _ body: ([Face],RgbFrame) throws -> Void) throws {
    try withVisionFrame(image,retryMirrored:true,enrollment:enrollment,
                        retryGeometry:TrialAlignment().retryGeometry,rules:TrialAlignment(),detail:detail,body)
}
#endif

#if os(iOS)

private func configureTrialFormats(_ camera: AVCaptureDevice) throws {
    typealias Format = AVCaptureDevice.Format
    var selected: (video: Format, depth: Format, resolution: TrialResolution)?
    let current = camera.activeFormat
    for image in camera.formats {
        let size = CMVideoFormatDescriptionGetDimensions(image.formatDescription)
        let type = CMFormatDescriptionGetMediaSubType(image.formatDescription)
        // Prefer common camera formats that support full-size BGRA output.
        guard image == current || ((type == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ||
            type == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange) &&
            FaceVideo.duration(image) != nil)
        else { continue }
        for depth in image.supportedDepthDataFormats {
            let sub = CMFormatDescriptionGetMediaSubType(depth.formatDescription)
            guard sub == kCVPixelFormatType_DepthFloat16 || sub == kCVPixelFormatType_DepthFloat32 else { continue }
            let map = CMVideoFormatDescriptionGetDimensions(depth.formatDescription)
            let pair = TrialResolution(videoWidth:Int(size.width),videoHeight:Int(size.height),
                                       depthWidth:Int(map.width),depthHeight:Int(map.height),
                                       horizontalFOV:Double(image.videoFieldOfView),videoFPS:FaceVideo.fps(image))
            guard pair.isCompatible, pair.fitsCaptureBudget || image == current else { continue }
            if let best = selected, !pair.preferred(over:best.resolution) { continue }
            selected = (image,depth,pair)
        }
    }
    guard let selected else { throw Retry("depth") }
    try camera.lockForConfiguration()
    defer { camera.unlockForConfiguration() }
    camera.activeFormat = selected.video
    guard camera.activeFormat.supportedDepthDataFormats.contains(selected.depth) else { throw Retry("depth") }
    camera.activeDepthDataFormat = selected.depth
    FaceVideo.setRate(camera)
}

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
    guard session.canAddInput(input) else { throw Retry("camera") }
    session.addInput(input)
    do { try configureTrialFormats(camera) }
    catch { session.removeInput(input); throw error }
    video.automaticallyConfiguresOutputBufferDimensions = false
    video.deliversPreviewSizedOutputBuffers = false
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
        guard camera.activeDepthDataFormat != nil else { throw Retry("depth") }
        // Both outputs must sample the same orientation, even when the
        // device moves while the session is being configured.
        let angle: CGFloat
        if #available(iOS 17, *) {
            let rotation = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
            angle = rotation.videoRotationAngleForHorizonLevelCapture
        } else { angle = 0 }
        for link in [imageLink, depthLink] {
            link.isEnabled = true
            if link.isVideoMirroringSupported {
                link.automaticallyAdjustsVideoMirroring = false
                link.isVideoMirrored = false
            }
            if #available(iOS 17, *) {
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
