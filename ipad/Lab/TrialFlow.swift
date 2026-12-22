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
}

struct TrialFlow {
    private(set) var status = TrialStatus()
    private var gallery: [[Vector]] = []
    private var pending: [Vector] = []
    private var firstSide: Double = 0
    private var heldSince: Int64?
    private var lastFrame: Int64?
    private var after: Int64 = 0
    private var lastPosition: Face?
    private var gapSince: Int64?
    private var motion: Double = 0
    private let quality = TrialAlignment()

    mutating func start(register: Bool) {
        pending = []
        firstSide = 0
        motion = 0
        after = 0
        lastFrame = nil
        gapSince = nil
        lastPosition = nil
        heldSince = nil
        status = TrialStatus(step: (register && gallery.count < 8) || gallery.isEmpty ? .register : .compare,
                             people: gallery.count)
    }

    mutating func interrupted(_ message: String, now: Int64, reset: Bool = false) {
        heldSince = nil
        lastPosition = nil
        status.holding = false
        if gapSince == nil { gapSince = now }
        if reset || now - (gapSince ?? now) > 1200 {
            pending = []
            status.progress = 0
            firstSide = 0
            motion = 0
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
        if !face.yaw.isFinite {
            let a = face.marks[0].x, b = face.marks[1].x
            guard b > a else { throw Retry("landmarks") }
            let offset = (face.marks[2].x - (a+b)/2) / (b-a)
            // Only a direction cue for cameras on which Vision doesn't report yaw.
            face = Face(center: face.center, width: face.width, yaw: offset*65, marks: face.marks)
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
        let front = abs(face.yaw) <= 9
        let side = abs(face.yaw) >= 13 && abs(face.yaw) <= 38
        var target = front
        var text = "정면을 바라봐 주세요"
        if status.progress == 1 {
            text = "고개를 한쪽으로 살짝 돌려 주세요"
            target = side
        } else if status.progress == 2 && status.step == .register {
            text = "반대쪽으로 살짝 돌려 주세요"
            target = side && face.yaw * firstSide < 0
        } else if status.progress == 2 {
            text = "다시 정면을 봐 주세요"
            target = front && motion != 0
        }
        if !target {
            heldSince = nil
            status.holding = false
            status.instruction = text
            return
        }
        if heldSince == nil { heldSince = now }
        status.holding = true
        status.instruction = "그대로 잠시 멈춰 주세요"
        guard let start = heldSince, now - start >= 360 else { return }
        heldSince = nil
        status.holding = false
        if status.step == .register {
            pending.append(try extract(aligned))
            if status.progress == 1 { firstSide = face.yaw }
            status.progress += 1
            if pending.count == 3 {
                gallery.append(pending)
                pending = []
                status.people = gallery.count
                status.step = .registered
                status.instruction = "체험 등록을 마쳤습니다"
                after = now + 1700
                lastPosition = nil
                return
            }
        } else {
            if status.progress == 1 { motion = face.yaw }
            status.progress += 1
            guard status.progress == 3 else { return }
            let started = ProcessInfo.processInfo.systemUptime
            let probe = try extract(aligned)
            let scores = gallery.enumerated().map { (index, entries) in
                (index + 1, entries.map { probe.similarity($0) }.max() ?? -1)
            }.sorted { $0.1 > $1.1 }
            let ms = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
            guard let winner = scores.first else { throw Retry("roster") }
            let result = TrialResult(index: winner.0, score: winner.1, second: scores.dropFirst().first?.1,
                                     milliseconds: ms)
            status.step = .result(result)
            status.instruction = "얼굴 비교를 마쳤습니다"
        }
    }
}
