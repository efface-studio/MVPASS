import Foundation

// Geometry and visibility hints for the local trial. No identity or PAD thresholds.
struct TrialAlignment: AlignmentRules {
    let minFace = 0.22, maxFace = 0.88, maxOffset = 0.24
    let minLuma = 32.0, maxLuma = 235.0, minSharpness = 10.0, maxResidual = 0.15
    func position(_ face: Face,width: Int,height: Int) -> String? {
        let size = face.width / Double(width)
        if !size.isFinite || size < minFace { return "closer" }
        if size > maxFace { return "farther" }
        guard abs(face.center.x/Double(width)-0.5) <= maxOffset,
              abs(face.center.y/Double(height)-0.5) <= maxOffset else { return "center" }
        return nil
    }

    func hint(_ reason: String) -> String {
        switch reason {
        case "closer": return "조금 더 가까이 와 주세요"
        case "farther": return "조금 뒤로 물러나 주세요"
        case "center": return "조금 물러나 얼굴을 중앙에 맞춰 주세요"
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

    var steps: [String] {
        if remainingFrontFrom == 2 { return ["정면 1", "왼쪽", "정면 2"] }
        return frontalOnly ? ["정면 1", "정면 2", "정면 3"] : ["정면", "왼쪽", "오른쪽"]
    }

    var direction: HeadTurn? { interrupted ? nil : target }

    var target: HeadTurn? {
        guard step == .register, !frontalOnly else { return nil }
        return progress == 1 ? .left : progress == 2 ? .right : nil
    }

    var prompt: String {
        switch target {
        case .left: return "고개를 왼쪽으로 살짝 돌려 주세요"
        case .right: return "고개를 오른쪽으로 살짝 돌려 주세요"
        case nil: return "정면을 바라봐 주세요"
        }
    }

    var percentages: [Int] {
        (0..<3).map { $0 < progress ? 100 : $0 == progress ? percent : 0 }
    }
}

// Direction only. The nose position is projected onto the eye line to cancel head roll,
// divided by eye distance to cancel scale, and compared with the person's first pose.
private struct Pose {
    let yaw: Double?
    let offset: Double

    init(_ face: Face) throws {
        guard let value = face.noseOffset else { throw Retry("landmarks") }
        offset = value
        yaw = face.yaw.isFinite ? face.yaw : nil
    }

    func reaches(_ direction: HeadTurn, from neutral: Pose, holding: Bool) -> Bool {
        // Analysis is upright and unmirrored. The user's left is camera-right.
        // The preview is mirrored separately. Only the projected nose sets the sign.
        let displacement = (offset - neutral.offset) * (direction == .left ? 1 : -1)
        let fraction = holding ? 0.72 : 1.0
        if displacement >= 0.055 * fraction { return true }
        // A stale or missing Vision yaw must not prevent a geometric turn.
        // Yaw alone cannot advance an opposite or stationary pose.
        guard displacement >= 0.022 * fraction, let yaw, let base = neutral.yaw else { return false }
        return abs(yaw - base) >= 7 * fraction
    }
}

struct TrialFlow {
    private(set) var status = TrialStatus()
    private(set) var samples: [Vector] = []
    private var neutral: Pose?
    private var validTime: Int64 = 0
    private var lastAccepted: Int64?
    private var acceptedFrames = 0
    private var lastFrame: Int64?
    private var after: Int64 = 0
    private var lastPosition: Face?
    private let quality = TrialAlignment()

    private mutating func clearHold() {
        lastAccepted = nil
        validTime = 0
        acceptedFrames = 0
        status.holding = false
        status.percent = 0
    }

    mutating func useFrontOnly() {
        guard status.step == .register, !status.frontalOnly else { return }
        clearHold()
        status.remainingFrontFrom = samples.count
        status.instruction = status.prompt
    }

    mutating func interrupted(_ message: String, now: Int64, reset: Bool = false) {
        // Only the active take is affected by missing landmarks, low quality or depth.
        // The camera owns the 90 s session and disposes the whole flow on cancellation.
        if reset {
            let keepMode = status.frontalOnly
            self = TrialFlow()
            if keepMode { status.remainingFrontFrom = 0 }
        } else if let lastAccepted, now <= lastAccepted || now - lastAccepted > 550 {
            clearHold()
        }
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
        guard faces.count == 1, var face = faces.first else {
            interrupted(faces.isEmpty ? "얼굴을 화면에 맞춰 주세요" : "한 분만 화면에 서 주세요",
                        now: now, reset: faces.count > 1)
            return
        }
        if let position = quality.position(face,width: rgb.width,height: rgb.height) {
            interrupted(quality.hint(position),now: now)
            return
        }
        let turn = status.target
        let visibility = turn == nil ? "눈과 코, 입이 보이게 해 주세요" : "두 눈이 보이도록 조금 덜 돌려 주세요"
        guard face.marks.count == 5, let pose = try? Pose(face) else {
            interrupted(visibility, now: now)
            return
        }
        if !face.yaw.isFinite {
            face = Face(center: face.center, width: face.width, yaw: pose.offset*65, marks: face.marks)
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
        if let turn, let neutral {
            target = pose.reaches(turn, from: neutral, holding: lastAccepted != nil)
        } else {
            target = abs(pose.offset) < 0.18 && (pose.yaw.map { abs($0) <= 12 } ?? true)
        }
        guard target else {
            clearHold()
            status.instruction = status.prompt
            return
        }
        let depth = surface?.evidence(face,videoWidth: rgb.width,videoHeight: rgb.height,
                                      sideView: turn != nil) ?? .sparse
        guard depth == .relief else {
            if depth == .flat || depth == .format { clearHold() }
            let hint = depth == .sparse ? "전면 카메라를 가리지 말아 주세요" : "카메라를 눈높이에 맞춰 주세요"
            interrupted(turn == nil ? hint : "두 눈이 보이도록 조금 덜 돌려 주세요", now: now)
            return
        }
        var aligned: [Float]
        do {
            aligned = try rgb.align(face, quality)
        } catch let issue as Retry {
            interrupted(issue.reason == "landmarks" ? visibility : quality.hint(issue.reason), now: now)
            return
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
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
        guard validTime >= hold, acceptedFrames >= required else { return }
        let vector = try extract(aligned)
        clearHold()
        // Re-check every new view against the first. A new person can never
        // contribute a view solely because a previous pose survived a tracking gap.
        if let front = samples.first, front.similarity(vector) < LocalMatch.reference {
            interrupted("처음 촬영한 분이 같은 방향으로 다시 시도해 주세요", now: now)
            after = now + 900
            return
        }
        if samples.isEmpty { neutral = pose }
        samples.append(vector)
        status.progress = samples.count
        if samples.count == 3 {
            status.step = .registered
            status.instruction = "얼굴 등록을 마쳤습니다"
            lastPosition = nil
        } else {
            if status.frontalOnly { after = now + 250 }
            status.instruction = status.prompt
        }
    }
}
