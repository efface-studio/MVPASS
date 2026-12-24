import CoreGraphics
import Foundation

private extension TrialPose {
    func covers(_ turn: HeadTurn, from neutral: TrialPose, continuing: Bool) -> Bool {
        if reaches(turn,from:neutral,holding:continuing) { return true }
        // The top and bottom of a moving arc are rarely perfectly vertical.
        // For an oblique nod, require BOTH strong pitch and nose displacement,
        // plus a measured yaw. Never infer a nod from horizontal motion alone.
        guard turn == .up || turn == .down, let pitch, let base = neutral.pitch,
              let yaw, abs(yaw) <= 18, abs(offset-neutral.offset) < 0.135 else { return false }
        let sign = turn == .up ? -1.0 : 1.0
        return (pitch-base)*sign >= 8 && (vertical-neutral.vertical)*sign >= 0.075
    }
}

/// Only feedback for the preview crosses to the main queue. The marker is
/// the direction the person is facing, not their position in the image.
struct RotationGuide: Equatable {
    static let turns: [HeadTurn] = [.left, .right, .up, .down]
    var front = 0
    var counts: [HeadTurn: Int] = [:]
    var marker: Double?
    var cue: HeadTurn?
    var center = CGPoint(x:0.5,y:0.5)

    var ready: Bool { front == TrialTake.requiredSamples }
    var missing: [HeadTurn] { Self.turns.filter { counts[$0] != TrialTake.requiredSamples } }
    var percent: Int {
        let total = counts.values.reduce(front,+)
        return 100 * total / ((Self.turns.count + 1) * TrialTake.requiredSamples)
    }

    mutating func follow(_ pose: TrialPose, from neutral: TrialPose) {
        // Vision measures the unmirrored image. Positive nose displacement
        // corresponds to the person's left in the mirrored front preview.
        let x = -(pose.offset-neutral.offset) / 0.175
        let y = (pose.vertical-neutral.vertical) / 0.075
        marker = hypot(x,y) > 0.40 ? atan2(y,x) : nil
    }
}

/// Capture independently supported real views as the person moves. The
/// sampled order is free; storage order remains front, left, right, up, down.
struct CircularEnrollment {
    private(set) var status = TrialStatus()
    private(set) var guide = RotationGuide()
    private(set) var samples: [Vector] = []

    private let quality = TrialAlignment()
    private var depthTrack = DepthTrack()
    private var front = TrialTake()
    private var frontPoses: [TrialPose] = []
    private var neutral: TrialPose?
    private var anchor: Vector?
    private var takes: [HeadTurn: TrialTake] = [:]
    private var lastStamp: Int64?
    private var tracked: (center: Point, width: Double, time: Int64)?
    private var needsFrontCheck = false
    private var lastProgress: Int64?
    private var interruptedAt: Int64?
    private var rejectedAt: Int64?
    private var lastTurn: HeadTurn?

    func wantsFrame(_ now: Int64) -> Bool { status.step == .register }

    private mutating func prompt(at now: Int64) {
        status.interrupted = false
        status.captureCheck = nil
        interruptedAt = nil
        guide.cue = nil
        guard !needsFrontCheck else {
            status.interrupted = true
            status.instruction = "처음 촬영한 분이 정면을 봐 주세요"
            return
        }
        guard guide.ready else {
            status.instruction = "정면을 바라봐 주세요"
            return
        }
        let missing = guide.missing
        let stalled = lastProgress.map { now - $0 >= 1600 } ?? false
        if missing.count == 1 || (stalled && missing.count < RotationGuide.turns.count) {
            guide.cue = missing.first
        }
        switch guide.cue {
        case .left: status.instruction = "왼쪽으로 조금만 더 돌려 주세요"
        case .right: status.instruction = "오른쪽으로 조금만 더 돌려 주세요"
        case .up: status.instruction = "턱을 살짝 들어 주세요"
        case .down: status.instruction = "턱을 살짝 내려 주세요"
        case nil: status.instruction = "코끝으로 천천히 원을 그려 주세요"
        }
    }

    // A single lost camera frame should not make the instructions flicker.
    // No rejected frame can fill the ring or contribute to a template.
    private mutating func pause(_ message: String, at now: Int64, immediate: Bool = false) {
        status.holding = false
        if interruptedAt == nil { interruptedAt = now }
        guard immediate || now - (interruptedAt ?? now) >= 350 else { return }
        guide.marker = nil
        guide.cue = nil
        status.interrupted = true
        status.instruction = message
    }

    private mutating func breakTrack() {
        depthTrack = DepthTrack()
        tracked = nil
        lastTurn = nil
        guide.marker = nil
        if anchor != nil {
            needsFrontCheck = true
        } else {
            front = TrialTake()
            frontPoses.removeAll()
            guide.front = 0
            guide.center = CGPoint(x:0.5,y:0.5)
        }
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?, now: Int64,
                        extract: ([Float]) throws -> Vector) throws {
        guard wantsFrame(now), lastStamp.map({ now > $0 }) ?? true else { return }
        lastStamp = now
        status.holding = false
        status.captureCheck = nil
        if faces.count > 1 {
            self = CircularEnrollment()
            lastStamp = now
            pause("한 분만 화면에 서 주세요",at:now,immediate:true)
            return
        }
        if let tracked, now - tracked.time > 1200 { breakTrack() }
        guard var face = faces.first else {
            depthTrack = DepthTrack()
            pause("카메라를 바라봐 주세요",at:now)
            return
        }
        if let issue = quality.distance(face,width:rgb.width) {
            depthTrack = DepthTrack()
            pause(quality.hint(issue),at:now)
            return
        }
        guard let pose = try? TrialPose(face) else {
            depthTrack = DepthTrack()
            pause(guide.ready ? "두 눈이 보이도록 조금 덜 돌려 주세요" : "눈과 코, 입이 보이게 해 주세요",at:now)
            return
        }
        if let tracked, hypot(face.center.x-tracked.center.x,face.center.y-tracked.center.y) > tracked.width*0.45
            || abs(face.width-tracked.width) > tracked.width*0.45 { breakTrack() }
        tracked = (face.center,face.width,now)
        if !face.yaw.isFinite { face.yaw = pose.offset*65 }

        // Classify by actual displacement from the original neutral pose,
        // never by movement direction or by the sector the UI suggests.
        let turn: HeadTurn?
        if let neutral, !needsFrontCheck {
            guide.follow(pose,from:neutral)
            turn = guide.missing.first {
                pose.covers($0,from:neutral,continuing:lastTurn == $0 && takes[$0] != nil)
            }
            lastTurn = turn
            guard turn != nil else {
                depthTrack = DepthTrack()
                prompt(at:now)
                return
            }
        } else {
            guard pose.isFrontal else {
                depthTrack = DepthTrack()
                prompt(at:now)
                return
            }
            turn = nil
        }

        let evidence = surface?.evidence(face,videoWidth:rgb.width,videoHeight:rgb.height,
                                         sideView:turn == .left || turn == .right) ?? .sparse
        let depth = depthTrack.confirm(evidence,face:face,now:now)
        guard depth == .relief else {
            let hint = depth == .subtle || depth == .uncertain
                ? "조금 더 천천히 돌려 주세요" : depth.hint
            pause(hint,at:now)
            return
        }
        var take = turn.map { takes[$0] ?? TrialTake() } ?? front
        guard needsFrontCheck || take.canSample(at:now) else {
            prompt(at:now)
            return
        }

        var aligned: [Float] = []
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as:UInt8.self,repeating:0) } }
        let score: Double
        do {
            aligned = try rgb.align(face,quality,border:.sfaceContext)
            score = try TrialQuality.score(aligned)
        } catch let issue as Retry {
            pause(issue.reason == "blur" ? "조금 더 천천히 돌려 주세요" : quality.hint(issue.reason),at:now)
            return
        }

        if needsFrontCheck, let anchor {
            let vector = try extract(aligned)
            guard anchor.similarity(vector) >= LocalMatch.reference else {
                pause("처음 촬영한 분이 정면을 봐 주세요",at:now,immediate:true)
                return
            }
            needsFrontCheck = false
            rejectedAt = nil
            guide.center = CGPoint(x:1-face.center.x/Double(rgb.width),y:face.center.y/Double(rgb.height))
            prompt(at:now)
            return
        }
        guard try take.consider(aligned,quality:score,time:now,anchor:anchor,extract:extract) else {
            if let rejectedAt, now - rejectedAt <= 550 {
                breakTrack()
                pause("처음 촬영한 분이 정면을 봐 주세요",at:now,immediate:true)
            } else {
                rejectedAt = now
                pause("조금 더 천천히 돌려 주세요",at:now)
            }
            return
        }
        rejectedAt = nil
        lastProgress = now
        status.holding = true
        if let turn {
            takes[turn] = take
            guide.counts[turn] = take.count
        } else {
            // Anchor the ring once in mirrored preview coordinates. Never
            // use this point for acceptance, or chase the head as it turns.
            if frontPoses.isEmpty {
                guide.center = CGPoint(x:1-face.center.x/Double(rgb.width),y:face.center.y/Double(rgb.height))
            }
            front = take
            frontPoses.append(pose)
            guide.front = take.count
            if let vector = take.selected() {
                neutral = TrialPose.reference(in:frontPoses)
                anchor = vector
                frontPoses.removeAll()
                front = TrialTake()
            }
        }
        status.progress = (guide.ready ? 1 : 0) + RotationGuide.turns.count - guide.missing.count
        status.percent = guide.percent
        prompt(at:now)
        guard let anchor, guide.missing.isEmpty else { return }
        let sides = RotationGuide.turns.compactMap { takes[$0]?.selected() }
        guard sides.count == RotationGuide.turns.count else { throw Retry("inconsistent") }
        let ordered = [anchor] + sides
        guard LocalMatch.consistent(ordered) else { throw Retry("inconsistent") }
        samples = ordered
        status.step = .registered
        status.instruction = "얼굴 촬영을 마쳤어요"
    }
}
