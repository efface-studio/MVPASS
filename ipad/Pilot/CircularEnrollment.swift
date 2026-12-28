import Foundation

// Use the change in slope across both cheeks, measured in metres on the
// synchronized map. No head box, hairline or preview coordinates enter this
// computation. These values help classify pose only; they never prove liveness.
private struct CheekDepth {
    let left, right, across: Double

    init?(_ map: DepthSurface?, _ face: Face, _ rgb: RgbFrame) {
        guard let map, map.width > 0, map.height > 0, map.stride >= map.width,
              map.pixels.count >= map.height*map.stride, rgb.width > 0, rgb.height > 0,
              map.width*rgb.height == map.height*rgb.width, face.marks.count == 5 else { return nil }
        let a = face.marks[0], b = face.marks[1], l = face.marks[3], r = face.marks[4]
        let scale = Double(map.width)/Double(rgb.width)
        let dx = b.x-a.x, dy = b.y-a.y
        let span = hypot(dx,dy)*scale
        guard span >= 14, span <= Double(map.width) else { return nil }
        let radius = max(1,min(4,Int(span*0.055)))
        func patch(_ u: Double, _ v: Double) -> Double? {
            let x = ((a.x+b.x)*(1-v)/2 + (l.x+r.x)*v/2 + u*dx)*scale
            let y = ((a.y+b.y)*(1-v)/2 + (l.y+r.y)*v/2 + u*dy)*scale
            guard x >= 0, x < Double(map.width), y >= 0, y < Double(map.height) else { return nil }
            let cx = Int(x.rounded()), cy = Int(y.rounded())
            guard cx >= radius, cy >= radius, cx+radius < map.width, cy+radius < map.height else { return nil }
            var z: [Float] = []
            for row in cy-radius...cy+radius {
                for col in cx-radius...cx+radius {
                    let value = map.pixels[row*map.stride+col]
                    if (0.15...2.5).contains(value) { z.append(value) }
                }
            }
            guard 3*z.count >= 2*(2*radius+1)*(2*radius+1) else { return nil }
            z.sort()
            guard z[3*z.count/4]-z[z.count/4] <= 0.012 else { return nil }
            return Double(z[z.count/2])
        }
        guard let topL = patch(-0.40,0.15), let lowL = patch(-0.40,0.96),
              let topR = patch(0.40,0.15), let lowR = patch(0.40,0.96) else { return nil }
        left = lowL-topL
        right = lowR-topR
        across = ((topR-topL)+(lowR-lowL))/2
    }

    func tilt(from base: CheekDepth?) -> Double? {
        guard let base else { return nil }
        let a = left-base.left, b = right-base.right
        guard abs(a-b) < 0.014, max(abs(a),abs(b)) < 0.05,
              min(abs(a),abs(b)) >= 0.003, a*b > 0 else { return nil }
        return (a+b)/2
    }

    func turn(from base: CheekDepth?) -> Double? {
        guard let base else { return nil }
        // Upper and lower cheek pairs must have changed in the same direction.
        let change = across-base.across
        let halfGap = ((right-left)-(base.right-base.left))/2
        guard abs(change) >= 0.010, abs(change) < 0.050,
              abs(halfGap) < abs(change)*0.5 else { return nil }
        return change
    }
}

private extension TrialPose {
    func frontFacing(_ cheeks: CheekDepth?) -> Bool {
        if isFrontal { return true }
        // The camera can be above/below eye level. Require agreement of
        // facial features and balanced depth before accepting a biased angle.
        guard let cheeks, abs(cheeks.across) < 0.014,
              max(abs(cheeks.left),abs(cheeks.right)) < 0.025,
              abs(cheeks.left-cheeks.right) < 0.014 else { return false }
        return abs(offset) < 0.11 && abs(yaw ?? 0) <= 17 && abs(pitch ?? 0) <= 22 &&
            (0.33...0.67).contains(vertical)
    }

    func covers(_ turn: HeadTurn, from neutral: TrialPose, tilt: Double?, lateral: Double?,
                continuing: Bool) -> Bool {
        if turn == .left || turn == .right, let lateral {
            let sign = turn == .left ? 1.0 : -1.0
            // Small circles may miss the nominal yaw. Only use this route
            // when the nose and both depth rows show the same real side.
            let travel = min(offset*sign,(offset-neutral.offset)*sign)
            if lateral*sign > 0, travel >= 0.105, abs(vertical-neutral.vertical) < 0.12,
               abs((pitch ?? 0)-(neutral.pitch ?? 0)) <= 20 { return true }
        }
        if turn == .up || turn == .down {
            let sign = turn == .up ? -1.0 : 1.0
            let travel = (vertical-neutral.vertical)*sign
            // Allow the diagonal part of a sweep. The lower cheek must move
            // in the same direction on BOTH sides, relative to the accepted
            // frontal reference. Never substitute pitch alone for a real nod.
            if let tilt, abs(tilt) >= 0.006 {
                if tilt*sign < 0 { return false }
                let nod = pitch.flatMap { value in neutral.pitch.map { (value-$0)*sign } }
                if abs(offset-neutral.offset) < 0.17, abs(yaw ?? 0) <= 24,
                   travel >= 0.018 || (travel >= 0.010 && (nod ?? 0) >= 8) { return true }
            }
        }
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

    var ready: Bool { front == TrialTake.requiredSamples }
    var missing: [HeadTurn] { Self.turns.filter { counts[$0] != TrialTake.requiredSamples } }
    var percent: Int {
        let total = counts.values.reduce(front,+)
        return 100 * total / ((Self.turns.count + 1) * TrialTake.requiredSamples)
    }

    mutating func follow(x: Double, y: Double) {
        guard hypot(x,y) > (marker == nil ? 0.36 : 0.24) else { marker = nil; return }
        let angle = atan2(y,x)
        guard let prior = marker else { marker = angle; return }
        // Smooth sensor noise across ±π without slowing a change of direction.
        let delta = atan2(sin(angle-prior),cos(angle-prior))
        marker = abs(delta) < 0.48 ? prior + delta*0.64 : angle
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
    private var frontDepths: [CheekDepth] = []
    private var neutralDepth: CheekDepth?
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
        let stalled = lastProgress.map { now - $0 >= 1300 } ?? false
        if missing.count == 1 || stalled {
            guide.cue = missing.first
        }
        switch guide.cue {
        case .left: status.instruction = "왼쪽으로 조금만 더 돌려 주세요"
        case .right: status.instruction = "오른쪽으로 조금만 더 돌려 주세요"
        case .up: status.instruction = "화면을 보며 턱을 살짝 들어 주세요"
        case .down: status.instruction = "턱을 살짝 내려 주세요"
        case nil: status.instruction = "코끝으로 천천히 원을 그려 주세요"
        }
    }

    // A single lost camera frame should not make the instructions flicker.
    // No rejected frame can fill the ring or contribute to a template.
    private mutating func pause(_ message: String, at now: Int64, immediate: Bool = false) {
        status.holding = false
        if interruptedAt == nil { interruptedAt = now }
        guard immediate || now - (interruptedAt ?? now) >= 300 else { return }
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
            frontDepths.removeAll()
            guide.front = 0
            status.percent = 0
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
            if status.interrupted { guide.marker = nil }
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

        let cheeks = CheekDepth(surface,face,rgb)
        let tilt = cheeks?.tilt(from:neutralDepth)
        let lateral = cheeks?.turn(from:neutralDepth)
        // Keep depth confirmation continuous over transition frames. Only
        // synchronized, well-shaped surfaces of the same track can contribute.
        let sideView = abs(pose.offset) >= 0.11
        let evidence = surface?.evidence(face,videoWidth:rgb.width,videoHeight:rgb.height,
                                         sideView:sideView) ?? .sparse
        let depth = depthTrack.confirm(evidence,face:face,now:now)
        // Classify by actual displacement from the original neutral pose,
        // never by movement direction or by the sector the UI suggests.
        let turn: HeadTurn?
        if let neutral, !needsFrontCheck {
            // The preview is mirrored. The smoothed marker is display only;
            // choose a sector with the current frame's measurements.
            let x = -(pose.offset-neutral.offset) / 0.175
            var y = (pose.vertical-neutral.vertical) / 0.075
            if let tilt, tilt*y > 0 { y = 0.5*y + 0.5*max(-1.5,min(1.5,tilt/0.010)) }
            guide.follow(x:x,y:y)
            let candidates = guide.missing.filter {
                pose.covers($0,from:neutral,tilt:tilt,lateral:lateral,
                            continuing:lastTurn == $0 && takes[$0] != nil)
            }
            // Prefer the dominant axis, not the first side in storage order.
            let vertical = abs(y) > abs(x)
            turn = candidates.first { ($0 == .up || $0 == .down) == vertical } ?? candidates.first
            lastTurn = turn
            guard turn != nil else {
                prompt(at:now)
                return
            }
        } else {
            guard pose.frontFacing(cheeks) else {
                if needsFrontCheck { prompt(at:now) }
                else if abs(pose.offset) >= 0.11 || abs(pose.yaw ?? 0) > 17 {
                    pause("양쪽 눈이 보이게 화면을 봐 주세요",at:now)
                } else {
                    pause("카메라와 눈높이를 맞춰 주세요",at:now)
                }
                return
            }
            turn = nil
        }
        guard depth == .relief else {
            let hint = depth == .subtle || depth == .uncertain
                ? (guide.ready ? "조금 더 천천히 돌려 주세요" : "조금 더 가까이 와 주세요") : depth.hint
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
            aligned = try rgb.align(face,quality,border:.sfaceEnrollment)
            score = try TrialQuality.score(aligned)
        } catch let issue as Retry {
            let hint = guide.ready ? "조금 더 천천히 돌려 주세요" : "얼굴에 빛이 고르게 닿도록 해 주세요"
            pause(issue.reason == "blur" ? hint : quality.hint(issue.reason),at:now)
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
            front = take
            frontPoses.append(pose)
            if let cheeks { frontDepths.append(cheeks) }
            guide.front = take.count
            if let vector = take.selected() {
                neutral = TrialPose.reference(in:frontPoses)
                if frontDepths.count >= 2 {
                    let ordered = frontDepths.sorted { $0.left+$0.right < $1.left+$1.right }
                    neutralDepth = ordered[ordered.count/2]
                }
                anchor = vector
                frontPoses.removeAll()
                frontDepths.removeAll()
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
