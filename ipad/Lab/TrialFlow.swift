import Foundation

// Geometry and visibility hints for the local trial. No identity or PAD thresholds.
struct TrialAlignment: AlignmentRules {
    static let minimumEyeSpan = 26.0
    // Use the entire camera image. align checks the observed face, landmarks
    // and sampled crop against the image edges independently of placement.
    let maxFace = 0.88, maxOffset = 0.5
    let minLuma = 32.0, maxLuma = 235.0, minSharpness = 10.0, maxResidual = 0.15
    func distance(_ face: Face, width: Int) -> String? {
        // Count native samples before alignment. A wider frame must not make a
        // previously usable face too small. The target eyes are 35 px apart.
        guard width > 0, face.width.isFinite, face.width >= 64 else { return "closer" }
        if face.width > Double(width) * maxFace { return "farther" }
        if let span = face.originalEyeSpan, !span.isFinite || span < Self.minimumEyeSpan { return "closer" }
        if face.marks.count == 5 {
            let a = face.marks[0], b = face.marks[1]
            let span = hypot(b.x - a.x,b.y - a.y)
            guard span.isFinite, span >= Self.minimumEyeSpan else { return "closer" }
        }
        return nil
    }

    // A second landmark pass is useful for oblique faces when the first
    // geometry cannot be aligned. Never retry a small, hidden or valid face.
    func retryGeometry(_ face: Face, width: Int) -> Bool {
        guard distance(face,width:width) == nil, let pose = try? TrialPose(face),
              abs(pose.offset) > 0.1 else { return false }
        return (try? RgbFrame.transform(face,self)) == nil
    }

    func hint(_ reason: String) -> String {
        switch reason {
        case "closer": return "조금 더 가까이 와 주세요"
        case "farther": return "조금 뒤로 물러나 주세요"
        case "center": return "얼굴이 잘리지 않게 해 주세요"
        case "light": return "얼굴에 빛이 고르게 닿도록 해 주세요"
        case "blur": return "잠시 움직이지 말아 주세요"
        default: return "두 눈과 코가 보이도록 해 주세요"
        }
    }

    // OpenCV's 112x112 SFace alignment target.
    let points = [
        Point(x: 38.2946, y: 51.6963), Point(x: 73.5318, y: 51.5014),
        Point(x: 56.0252, y: 71.7366), Point(x: 41.5493, y: 92.3655),
        Point(x: 70.7299, y: 92.2041)
    ]
}

enum TrialStep: Equatable { case register, registered, compare }

struct TrialStatus: Equatable {
    var step = TrialStep.register
    var instruction = "정면을 바라봐 주세요"
    var progress = 0
    var holding = false
    var remainingFrontFrom: Int?
    var frontalOnly: Bool { remainingFrontFrom != nil }
    var percent = 0
    var interrupted = false
    var returningToCenter = false
    // Short-lived, non-identifying diagnostics for the enrollment operator.
    var captureCheck: String?

    var steps: [String] {
        if remainingFrontFrom == 2 { return ["정면 1", "왼쪽", "정면 2"] }
        return frontalOnly ? ["정면 1", "정면 2", "정면 3"] : ["정면", "왼쪽", "오른쪽", "위", "아래"]
    }

    var direction: HeadTurn? { interrupted ? nil : target }

    var target: HeadTurn? {
        guard step == .register, !frontalOnly, !returningToCenter else { return nil }
        switch progress {
        case 1: return .left
        case 2: return .right
        case 3: return .up
        case 4: return .down
        default: return nil
        }
    }

    var prompt: String {
        if returningToCenter { return "다시 정면을 잠시 바라봐 주세요" }
        switch target {
        case .left: return "고개를 왼쪽으로 30도 정도 돌려 주세요"
        case .right: return "고개를 오른쪽으로 30도 정도 돌려 주세요"
        case .up: return "턱을 살짝 들어 주세요"
        case .down: return "턱을 살짝 내려 주세요"
        case nil: return "정면을 바라봐 주세요"
        }
    }

    var percentages: [Int] {
        steps.indices.map { $0 < progress ? 100 : $0 == progress ? percent : 0 }
    }
}

/// Project onto the eye line and its normal. The nose-to-mouth ratio, unlike
/// the raw y coordinate, does not change when the person walks or tilts.
struct TrialPose {
    let yaw, pitch: Double?
    let offset, vertical, mouth, noseHeight: Double
    let noseFromMidline, lipOffset: Double
    let roll: Double

    init(_ face: Face) throws {
        guard let horizontal = face.noseOffset, horizontal.isFinite else { throw Retry("landmarks") }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let l = face.marks[3], r = face.marks[4]
        let dx = b.x-a.x, dy = b.y-a.y, norm = dx*dx+dy*dy
        func distance(_ p: Point) -> Double { ((p.y-a.y)*dx-(p.x-a.x)*dy)/norm }
        let midLip = (distance(l)+distance(r))/2
        let breadth = ((r.x-l.x)*dx+(r.y-l.y)*dy)/norm
        let ratio = distance(nose)/midLip
        guard (0.65...1.95).contains(midLip), (0.35...1.55).contains(breadth),
              (0.18...0.82).contains(ratio), abs(distance(l)-distance(r)) < 0.42,
              // A quarter-turn sensor orientation leaves 45° of roll.
              // Projection at 17° yaw and 30° pitch can tilt the measured
              // eye line a further atan(tan(17°) * sin(30°)) ≈ 9°.
              abs(horizontal) <= 0.55, abs(atan2(dy,dx)) <= .pi*54/180,
              !face.yaw.isFinite || abs(face.yaw) <= 53,
              face.pitch.map({ $0.isFinite && abs($0) <= 36 }) ?? true else { throw Retry("landmarks") }
        offset = horizontal
        vertical = ratio
        noseHeight = distance(nose)
        // Project the nose onto the eye-to-mouth midline as well as the
        // eye axis. A sideways shift of the whole face is not a turn.
        lipOffset = ((l.x+r.x-2*a.x)*dx+(l.y+r.y-2*a.y)*dy)/(2*norm)-0.5
        noseFromMidline = horizontal-ratio*lipOffset
        mouth = breadth
        roll = atan2(dy,dx)
        yaw = face.yaw.isFinite ? face.yaw : nil
        pitch = face.pitch
    }

    var isFrontal: Bool {
        abs(offset) < 0.08 && (yaw.map { abs($0) <= 12 } ?? true)
            && (pitch.map { abs($0) <= 13 } ?? true) && (0.32...0.68).contains(vertical)
    }

    // Choose an observed pose near the median, so a single landmark jump
    // at the end of calibration cannot decide which side is reachable.
    static func reference(in poses: [TrialPose]) -> TrialPose? {
        guard !poses.isEmpty else { return nil }
        let mid = poses.count / 2
        let x = poses.map(\.offset).sorted()[mid], y = poses.map(\.vertical).sorted()[mid]
        return poses.min {
            hypot($0.offset-x,$0.vertical-y) < hypot($1.offset-x,$1.vertical-y)
        }
    }

    func stable(since previous: TrialPose) -> Bool {
        abs(offset-previous.offset) <= 0.095 && abs(vertical-previous.vertical) <= 0.075
            && abs(roll-previous.roll) <= 0.14 && abs(mouth-previous.mouth) <= 0.19
    }

    func reaches(_ direction: HeadTurn, from neutral: TrialPose, holding: Bool) -> Bool {
        let fraction = holding ? 0.85 : 1.0
        switch direction {
        case .left, .right:
            // The unmirrored landmarks decide the sign. A missing, quantized or
            // reversed yaw measurement alone can never choose a side.
            let sign = direction == .left ? 1.0 : -1.0
            let travel = min(offset*sign,(offset-neutral.offset)*sign)
            guard abs(vertical-neutral.vertical) < 0.14, abs(pitch ?? 0) <= 20 else { return false }
            let turned = abs(yaw ?? 0) >= 24 && abs((yaw ?? 0)-(neutral.yaw ?? 0)) >= 18
            return travel >= (turned ? 0.115 : 0.175)*fraction
        case .up, .down:
            let sign = direction == .up ? -1.0 : 1.0
            let travel = (vertical-neutral.vertical)*sign
            guard abs(offset-neutral.offset) < 0.10, abs(yaw ?? 0) <= 16 else { return false }
            if let pitch, let base = neutral.pitch {
                // Vision reports nodding down as positive.
                let delta = (pitch-base)*sign
                if delta < -4 { return false }
                if delta >= 8*fraction && travel >= 0.025*fraction { return true }
            }
            return travel >= 0.075*fraction
        }
    }
}

/// Inspect the foreground separately from the background. Reject a feature
/// region without usable texture even when the whole crop is sharp and bright.
enum TrialQuality {
    static func score(_ rgb: [Float]) throws -> Double {
        let measurement = try inspect(rgb)
        guard measurement.resolved else { throw Retry("blur") }
        return measurement.score
    }

    static func inspect(_ rgb: [Float]) throws -> (score: Double, resolved: Bool) {
        guard rgb.count == pixelCount else { throw Retry("landmarks") }
        func light(_ x: Int, _ y: Int) -> Double {
            let i = (y*side+x)*3
            return (1 + 0.299*Double(rgb[i]) + 0.587*Double(rgb[i+1]) + 0.114*Double(rgb[i+2]))*127.5
        }
        var contrast = 0.0, exposure = 0.0, detail = 0.0, glare = 0.0
        var xx = 0.0, yy = 0.0, xy = 0.0
        for (cx,cy) in [(38,52),(74,52),(56,72),(56,92)] {
            var sum = 0.0, squared = 0.0, energy = 0.0, clipped = 0, highlights = 0
            for y in (cy-8)...(cy+8) {
                for x in (cx-10)...(cx+10) {
                    let l = light(x,y)
                    if l < 6 || l > 249 { clipped += 1 }
                    sum += l
                    squared += l*l
                    let left = light(x-1,y), right = light(x+1,y), up = light(x,y-1), down = light(x,y+1)
                    // Prefer an already valid exposure without bright reflections
                    // on the eyes. Small isolated glints are not a lens flare.
                    if cy == 52, l >= 246, min(max(left,right),max(up,down)) >= 240 { highlights += 1 }
                    let d = left+right+up+down-4*l
                    energy += d*d
                    let dx = right-left, dy = down-up
                    xx += dx*dx
                    yy += dy*dy
                    xy += dx*dy
                }
            }
            let count = 17.0*21.0
            let mean = sum/count
            let variance = squared/count-mean*mean
            guard (18...241).contains(mean), Double(clipped) < 0.45*count else { throw Retry("light") }
            guard variance >= 9, energy/count >= 1.5 else { throw Retry("landmarks") }
            glare = max(glare,Double(max(0,highlights-4))/count)
            contrast += min(1,sqrt(variance)/40)
            exposure += 1-abs(mean-128)/128
            detail += min(1,sqrt(energy/count)/28)
        }
        // A single strong edge can survive motion blur. As in the native
        // range harness, require detail along both principal directions.
        let trace = xx+yy, spread = hypot(xx-yy,2*xy)
        // Only rank frames within the same take. Never change whether a
        // sample can be used, or how it compares to another identity.
        let score = max(0,(contrast+exposure+2*detail)/16-min(0.18,glare))
        return (score, trace > 0 && 6*(trace-spread) >= trace+spread)
    }
}

/// Only embeddings survive a callback. Pick a well-supported actual capture,
/// not a synthetic angle or an average across unrelated people.
struct TrialTake {
    static let requiredSamples = 3
    private var frames: [(vector: Vector, quality: Double)] = []
    private var last: Int64?
    var count: Int { frames.count }

    // A moving view can cross a sector before three stationary samples fit.
    // Only the circular collector supplies a pose, after synchronized depth
    // and real directional movement have both been confirmed.
    private var lastPose: TrialPose?
    private var firstTime: Int64?

    func canSample(at time: Int64, moving pose: TrialPose? = nil, measuredDepth: Bool = false) -> Bool {
        guard let last else { return true }
        guard time > last else { return false }
        if time-last >= 160 { return true }
        // A confirmed depth surface and four distinct cheek patches allow
        // an earlier second frame. Weak depth must first pass the continuous
        // 160 ms DepthTrack test. Keep three exposures spanning at least
        // 196 ms. NarrowTrack and the earlier flow use the usual pace.
        if measuredDepth, time-last >= 80, let firstTime,
           count == 1 || time-firstTime >= 196 { return true }
        guard let pose, let lastPose else { return false }
        let motion = hypot(pose.offset-lastPose.offset,pose.vertical-lastPose.vertical)
        // At 15 Hz the last usable frame can be 66 ms after the second.
        // It must show larger displacement, and the full three-capture
        // interval must still span at least as long as two ordinary gaps.
        if count == 2, time-last >= 66, let firstTime, time-firstTime >= 196, motion >= 0.028 { return true }
        return time-last >= 96 && motion >= 0.018 &&
            (count < 2 || firstTime.map { time-$0 >= 192 } == true)
    }

    mutating func consider(_ rgb: [Float], quality: Double, time: Int64, anchor: Vector?,
                           extract: ([Float]) throws -> Vector) throws -> Bool {
        guard canSample(at:time) else { return true }
        return try consider(extract(rgb),quality:quality,time:time,anchor:anchor,moving:nil)
    }

    mutating func consider(_ vector: Vector, quality: Double, time: Int64,
                           anchor: Vector?, moving pose: TrialPose?, measuredDepth: Bool = false) -> Bool {
        guard canSample(at:time,moving:pose,measuredDepth:measuredDepth) else { return true }
        guard anchor.map({ $0.similarity(vector) >= LocalMatch.reference }) ?? true,
              frames.allSatisfy({ $0.vector.similarity(vector) >= LocalMatch.reference }) else { return false }
        last = time
        lastPose = pose
        if frames.isEmpty { firstTime = time }
        frames.append((vector,quality))
        if frames.count > 5 {
            let worst = frames.indices.min { frames[$0].quality < frames[$1].quality }!
            frames.remove(at:worst)
        }
        return true
    }

    private var representative: Int? {
        guard count >= Self.requiredSamples else { return nil }
        return frames.indices.map { index -> (Int,Double) in
            let sample = frames[index]
            let similarity = frames.reduce(0) { $0 + sample.vector.similarity($1.vector) }/Double(count)
            return (index,0.7*similarity + 0.3*sample.quality)
        }.max { $0.1 < $1.1 }?.0
    }

    func selected() -> Vector? { representative.map { frames[$0].vector } }

    // Only an unfinished, unambiguous sector can be discarded on a
    // within-sector mismatch. A gallery conflict must never use this path.
    func canRecollect(after candidate: Vector, anchor: Vector?, in gallery: [[Vector]]) -> Bool {
        guard (1..<Self.requiredSamples).contains(count), let anchor,
              anchor.similarity(candidate) >= LocalMatch.reference else { return false }
        return !LocalMatch.overlaps(frames.map(\.vector)+[candidate],gallery:gallery)
    }
}

struct TrialFlow {
    private(set) var status = TrialStatus()
    private(set) var samples: [Vector] = []
    private var neutral: TrialPose?
    private var frontPoses: [TrialPose] = []
    private var take = TrialTake()
    private var previousPose: TrialPose?
    private var centeredFrames = 0
    private var validTime: Int64 = 0
    private var lastAccepted: Int64?
    private var acceptedFrames = 0
    private var lastFrame: Int64?
    private var after: Int64 = 0
    private var lastPosition: Face?
    private var depthTrack = DepthTrack()
    private let quality = TrialAlignment()

    private mutating func clearHold() {
        depthTrack = DepthTrack()
        take = TrialTake()
        previousPose = nil
        frontPoses.removeAll(keepingCapacity: true)
        centeredFrames = 0
        lastAccepted = nil
        validTime = 0
        acceptedFrames = 0
        status.holding = false
        status.percent = 0
    }

    mutating func useFrontOnly() {
        guard status.step == .register, samples.count < 3, !status.frontalOnly else { return }
        clearHold()
        status.remainingFrontFrom = samples.count
        status.returningToCenter = false
        status.interrupted = false
        status.instruction = status.prompt
    }

    mutating func interrupted(_ message: String, now: Int64, reset: Bool = false) {
        depthTrack = DepthTrack()
        // Only the active take is affected by missing landmarks, low quality or depth.
        // The camera owns the 90 s session and disposes the whole flow on cancellation.
        if reset {
            let keepMode = status.frontalOnly
            self = TrialFlow()
            if keepMode { status.remainingFrontFrom = 0 }
        } else if let lastAccepted, now <= lastAccepted || now - lastAccepted > 550 {
            clearHold()
        }
        centeredFrames = 0
        status.holding = false
        status.interrupted = true
        status.instruction = message
    }

    func wantsFrame(_ now: Int64) -> Bool {
        status.step == .register && now >= after
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?, now: Int64,
                        extract: ([Float]) throws -> Vector) throws {
        guard wantsFrame(now) else { return }
        status.captureCheck = nil
        guard faces.count == 1, var face = faces.first else {
            let missing = status.target == nil ? "카메라를 바라봐 주세요" : "두 눈이 보이도록 조금 덜 돌려 주세요"
            interrupted(faces.isEmpty ? missing : "한 분만 화면에 서 주세요", now: now, reset: faces.count > 1)
            return
        }
        if let distance = quality.distance(face,width: rgb.width) {
            if distance == "closer" { status.captureCheck = "RGB 표본 부족" }
            interrupted(quality.hint(distance),now: now)
            return
        }
        let turn = status.target
        let lateral = turn == .left || turn == .right
        let visibility = !lateral ? "눈과 코, 입이 보이게 해 주세요" : "두 눈이 보이도록 조금 덜 돌려 주세요"
        guard face.marks.count == 5, let pose = try? TrialPose(face) else {
            status.captureCheck = "특징점 확인"
            interrupted(visibility, now: now)
            return
        }
        if !face.yaw.isFinite {
            face.yaw = pose.offset*65
        }
        if let previous = lastPosition, let last = lastFrame,
           now <= last || now - last > 550 ||
           hypot(face.center.x-previous.center.x, face.center.y-previous.center.y) > previous.width*0.45 {
            clearHold()
        }
        if let lastAccepted, now - lastAccepted > 550 { clearHold() }
        lastFrame = now
        lastPosition = face
        status.interrupted = false
        let target: Bool
        if status.returningToCenter, let neutral {
            target = pose.isFrontal && abs(pose.vertical-neutral.vertical) < 0.048 && !pose.reaches(.left, from: neutral, holding: false)
                && !pose.reaches(.right, from: neutral, holding: false)
        } else if let turn, let neutral {
            target = pose.reaches(turn, from: neutral, holding: lastAccepted != nil)
        } else {
            target = pose.isFrontal
        }
        guard target else {
            status.captureCheck = status.returningToCenter ? "정면 복귀" : "방향 확인"
            clearHold()
            status.instruction = status.prompt
            return
        }
        let sampleDepth = surface?.evidence(face,videoWidth: rgb.width,videoHeight: rgb.height,
                                            sideView: lateral) ?? .sparse
        let depth = depthTrack.confirm(sampleDepth,face:face,now:now)
        switch depth {
        case .relief: break
        case .subtle: status.captureCheck = "깊이 연속 확인"
        case .uncertain: status.captureCheck = "깊이 불안정"
        case .sparse: status.captureCheck = "깊이 누락"
        case .tooSmall: status.captureCheck = "깊이 표본 부족"
        case .flat: status.captureCheck = "입체감 확인"
        case .format: status.captureCheck = "센서 형식"
        }
        if depth == .subtle {
            // Waiting frames must not contribute to the registration hold.
            status.holding = false
            status.instruction = depth.hint
            centeredFrames = 0
            return
        }
        guard depth == .relief else {
            if depth == .flat || depth == .format { clearHold() }
            let adjustPose = lateral && (depth == .flat || depth == .sparse)
            interrupted(adjustPose ? visibility : depth.hint,now:now)
            return
        }
        var aligned: [Float]
        do {
            aligned = try rgb.align(face, quality, border: .sfaceContext)
        } catch let issue as Retry {
            status.captureCheck = "영상 정렬"
            interrupted(issue.reason == "landmarks" ? visibility : quality.hint(issue.reason), now: now)
            return
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        let score: Double
        do { score = try TrialQuality.score(aligned) }
        catch let issue as Retry {
            status.captureCheck = "화질 확인"
            interrupted(quality.hint(issue.reason),now:now)
            return
        }
        if let previousPose, !pose.stable(since:previousPose) { clearHold() }
        previousPose = pose
        // A left-facing person moving back toward the camera is not a right
        // pose. Require consecutive centered, depth-checked frames in between.
        // This transition does not capture a fourth embedding or add hold time.
        if status.returningToCenter {
            centeredFrames += 1
            if centeredFrames >= 2 {
                status.returningToCenter = false
                status.instruction = status.prompt
                centeredFrames = 0
            }
            return
        }
        guard try take.consider(aligned,quality:score,time:now,anchor:samples.first,extract:extract) else {
            clearHold()
            interrupted("처음 촬영한 분이 같은 방향으로 다시 시도해 주세요",now:now)
            after = now + 900
            return
        }
        if samples.isEmpty { frontPoses.append(pose) }
        // Bad frames neither add time nor count. Brief sensor dropouts pause a take.
        if let lastAccepted, status.holding {
            validTime += min(180, now - lastAccepted)
        }
        lastAccepted = now
        acceptedFrames += 1
        status.holding = true
        status.instruction = "그대로 잠시 멈춰 주세요"
        let hold: Int64 = 600
        let required = 6
        status.percent = min(99, min(acceptedFrames * 100 / required, Int((validTime+90)*100/(hold+90))))
        guard validTime >= hold, acceptedFrames >= required, let vector = take.selected() else { return }
        if samples.isEmpty {
            neutral = TrialPose.reference(in: frontPoses)
        }
        clearHold()
        samples.append(vector)
        status.progress = samples.count
        status.returningToCenter = (2..<5).contains(samples.count) && !status.frontalOnly
        if samples.count == status.steps.count {
            status.step = .registered
            status.instruction = "얼굴 등록을 마쳤습니다"
            lastPosition = nil
        } else {
            if status.frontalOnly { after = now + 250 }
            status.instruction = status.prompt
        }
    }
}
