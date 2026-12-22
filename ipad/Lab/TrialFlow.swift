import Foundation

// Geometry and visibility hints for the local trial. No identity or PAD thresholds.
struct TrialAlignment: AlignmentRules {
    let minFace = 0.22, maxFace = 0.88, maxOffset = 0.24
    let minLuma = 32.0, maxLuma = 235.0, minSharpness = 10.0, maxResidual = 0.15
    // OpenCV's 112x112 SFace alignment target.
    let points = [
        Point(x: 38.2946, y: 51.6963), Point(x: 73.5318, y: 51.5014),
        Point(x: 56.0252, y: 71.7366), Point(x: 41.5493, y: 92.3655),
        Point(x: 70.7299, y: 92.2041)
    ]
}

struct TrialResult: Equatable {
    let index: Int
    let score, second: Double?
    let milliseconds: Int
}

enum TrialStep: Equatable {
    case register, registered, compare, result(TrialResult)
}

struct TrialStatus: Equatable {
    var step = TrialStep.register
    var instruction = "정면을 바라봐 주세요"
    var people = 0
    var progress = 0
    var holding = false
    var frontalOnly = false
    var movement = 0
    var percent = 0

    var steps: [String] {
        if frontalOnly { return ["정면 1", "정면 2", "정면 3"] }
        return step == .compare ? ["정면", "옆면", "다시 정면"] : ["정면", "첫 옆면", "반대 옆면"]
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
        let left = face.marks[0], right = face.marks[1], nose = face.marks[2]
        let dx = right.x - left.x, dy = right.y - left.y
        let norm = dx * dx + dy * dy
        guard dx > 0, norm > 1, norm.isFinite else { throw Retry("landmarks") }
        offset = ((nose.x - left.x)*dx + (nose.y - left.y)*dy) / norm - 0.5
        guard offset.isFinite else { throw Retry("landmarks") }
        yaw = face.yaw.isFinite ? face.yaw : nil
    }

    func change(from origin: Pose) -> (nose: Double, vision: Double) {
        let turn: Double
        if let a = yaw, let b = origin.yaw { turn = a - b } else { turn = 0 }
        return ((offset - origin.offset)/0.055, turn/7)
    }
}


struct TrialFlow {
    private(set) var status = TrialStatus()
    private(set) var gallery: [[Vector]]

    init(gallery: [[Vector]] = []) {
        self.gallery = gallery
    }
    private var pending: [Vector] = []
    private var neutral: Pose?
    private var sidePose: Pose?
    private var heldSince: Int64?
    private var acceptedFrames = 0
    private var lastFrame: Int64?
    private var after: Int64 = 0
    private var lastPosition: Face?
    private var gapSince: Int64?
    private var frontalOnly = false
    private let quality = TrialAlignment()

    mutating func start(register: Bool) {
        pending = []
        neutral = nil
        sidePose = nil
        after = 0
        lastFrame = nil
        gapSince = nil
        lastPosition = nil
        heldSince = nil
        status = TrialStatus(step: register || gallery.isEmpty ? .register : .compare,
                             people: gallery.count, frontalOnly: frontalOnly)
    }

    mutating func useFrontOnly() {
        guard status.step == .register || status.step == .compare else { return }
        frontalOnly = true
        start(register: status.step == .register)
    }

    mutating func interrupted(_ message: String, now: Int64, reset: Bool = false) {
        heldSince = nil
        lastPosition = nil
        status.holding = false
        status.movement = 0
        status.percent = 0
        if gapSince == nil { gapSince = now }
        if reset || now - (gapSince ?? now) > 1200 {
            pending = []
            status.progress = 0
            neutral = nil
            sidePose = nil
        }
        status.instruction = message
    }

    mutating func wantsFrame(_ now: Int64) -> Bool {
        if case .result = status.step { return false }
        guard now >= after else { return false }
        if status.step == .registered { start(register: false) }
        return true
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, now: Int64,
                        extract: ([Float]) throws -> Vector) throws {
        guard wantsFrame(now) else { return }
        guard faces.count == 1, var face = faces.first else {
            interrupted(faces.isEmpty ? "얼굴을 화면에 맞춰 주세요" : "한 분만 화면에 서 주세요",
                        now: now, reset: faces.count > 1)
            return
        }
        guard face.marks.count == 5 else {
            interrupted("눈과 코, 입이 보이게 해 주세요", now: now)
            return
        }
        let pose = try Pose(face)
        if !face.yaw.isFinite {
            face = Face(center: face.center, width: face.width, yaw: pose.offset*65, marks: face.marks)
        }
        if let previous = lastPosition, let last = lastFrame,
           now <= last || now - last > 800 ||
           hypot(face.center.x-previous.center.x, face.center.y-previous.center.y) > previous.width*0.45 {
            interrupted("다시 정면을 봐 주세요", now: now, reset: true)
            return
        }
        var aligned: [Float]
        do {
            aligned = try rgb.align(face, quality)
        } catch let issue as Retry {
            let hints = ["center":"얼굴을 중앙에 맞춰 주세요", "light":"밝은 곳에서 시도해 주세요",
                         "closer":"조금 더 가까이 와 주세요", "farther":"조금 뒤로 물러나 주세요",
                         "blur":"움직이지 말고 잠시 기다려 주세요"]
            interrupted(hints[issue.reason] ?? "눈과 코, 입이 보이게 해 주세요", now: now)
            return
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        gapSince = nil
        lastFrame = now
        lastPosition = face
        let change = pose.change(from: neutral ?? pose)
        let magnitude = max(abs(change.nose), abs(change.vision))
        let front = abs(pose.offset) < 0.18 || (pose.yaw.map { abs($0) <= 12 } ?? false)
        var target = front
        var text = "정면을 바라봐 주세요"
        var progress = 0.0
        if !frontalOnly && status.progress == 1 {
            text = "코가 옆을 향하도록 고개를 돌려 주세요"
            progress = magnitude
            target = magnitude >= (status.holding ? 0.72 : 1)
        } else if !frontalOnly && status.progress == 2, let neutral, let sidePose {
            let first = sidePose.change(from: neutral)
            if status.step == .register {
                text = "정면을 지나 반대쪽을 봐 주세요"
                let a = abs(first.nose) >= 0.6 ? -change.nose * (first.nose < 0 ? -1 : 1) : 0
                let b = abs(first.vision) >= 0.6 ? -change.vision * (first.vision < 0 ? -1 : 1) : 0
                progress = max(a,b)
                target = progress >= (status.holding ? 0.65 : 0.9)
            } else {
                text = "다시 정면을 봐 주세요"
                progress = max(0, 1 - magnitude/2)
                target = abs(first.nose) >= 0.6 ? abs(change.nose) <= 0.85 : abs(change.vision) <= 0.85
            }
        }
        status.movement = Int(min(1,max(0,progress))*100)
        if !target {
            heldSince = nil
            status.holding = false
            status.percent = 0
            status.instruction = text
            return
        }
        if heldSince == nil { heldSince = now; acceptedFrames = 0 }
        acceptedFrames += 1
        status.holding = true
        status.instruction = "그대로 잠시 멈춰 주세요"
        // Progress requires consecutive good frames and time in this exact pose.
        // 100% is reserved for a completed step, after feature extraction when required.
        let registration = status.step == .register
        let hold: Int64 = registration ? 600 : 360
        let required = registration ? 6 : 4
        guard let start = heldSince else { return }
        let duration = now - start
        status.percent = min(99, min(acceptedFrames * 100 / required, Int((duration+90)*100/(hold+90))))
        guard duration >= hold, acceptedFrames >= required else { return }
        status.percent = 0
        if status.progress == 0 { neutral = pose }
        if status.progress == 1 { sidePose = pose }
        status.movement = 0
        status.instruction = frontalOnly ? "정면을 계속 바라봐 주세요" :
            status.progress == 0 ? "코가 옆을 향하도록 고개를 돌려 주세요" :
            status.step == .register ? "정면을 지나 반대쪽을 봐 주세요" : "다시 정면을 봐 주세요"
        if frontalOnly { after = now + 250 }
        heldSince = nil
        status.holding = false
        if status.step == .register {
            pending.append(try extract(aligned))
            status.progress += 1
            if pending.count == 3 {
                gallery.append(pending)
                pending = []
                status.people = gallery.count
                status.step = .registered
                status.instruction = "얼굴 등록을 마쳤습니다"
                after = now + 1700
                lastPosition = nil
                return
            }
        } else {
            status.progress += 1
            guard status.progress == 3 else { return }
            let started = ProcessInfo.processInfo.systemUptime
            let probe = try extract(aligned)
            var winner: Int?
            var best = -Double.infinity, second: Double?
            for (index, entries) in gallery.enumerated() {
                guard entries.count == 3 else { throw Retry("roster") }
                var score = -Double.infinity
                for row in entries { score = max(score, probe.similarity(row)) }
                if score > best {
                    if winner != nil { second = best }
                    best = score
                    winner = index + 1
                } else { second = max(second ?? -Double.infinity, score) }
            }
            let ms = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
            guard let winner else { throw Retry("roster") }
            let result = TrialResult(index: winner, score: best, second: second, milliseconds: ms)
            status.step = .result(result)
            status.instruction = "얼굴 비교를 마쳤습니다"
        }
    }
}
