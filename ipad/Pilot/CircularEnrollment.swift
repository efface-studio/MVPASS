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
        // A pose cue is not a depth decision. At smaller scales the four
        // 3x3 patches still have to be distinct and agree on both cheeks.
        guard span >= TrialAlignment.minimumEyeSpan/3, span <= Double(map.width) else { return nil }
        let radius = max(1,min(4,Int(span*0.055)))
        var centers: [(Int,Int)] = []
        func patch(_ u: Double, _ v: Double) -> Double? {
            let x = ((a.x+b.x)*(1-v)/2 + (l.x+r.x)*v/2 + u*dx)*scale
            let y = ((a.y+b.y)*(1-v)/2 + (l.y+r.y)*v/2 + u*dy)*scale
            guard x >= 0, x < Double(map.width), y >= 0, y < Double(map.height) else { return nil }
            let cx = Int(x.rounded()), cy = Int(y.rounded())
            guard cx >= radius, cy >= radius, cx+radius < map.width, cy+radius < map.height else { return nil }
            guard centers.allSatisfy({ max(abs(cx-$0.0),abs(cy-$0.1)) > 2*radius }) else { return nil }
            centers.append((cx,cy))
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
        guard abs(change) >= 0.007, abs(change) < 0.050,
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
            if lateral*sign > 0, abs(vertical-neutral.vertical) < 0.12,
               abs((pitch ?? 0)-(neutral.pitch ?? 0)) <= 20 {
                if abs(lateral) >= 0.010, travel >= 0.105 { return true }
                let measuredTurn = yaw.flatMap { y in neutral.yaw.map { abs(y-$0) >= 11 && abs(y) >= 11 } }
                // A low camera and a small roll can project the mouth
                // against the rotation. Require independent yaw, bilateral
                // depth and nose travel relative to both the eye line and
                // the moving eye-to-lip midline in that case.
                let advances = (noseFromMidline-neutral.noseFromMidline)*sign
                if measuredTurn == true, abs(lateral) >= 0.010,
                   offset*sign >= 0.035, (offset-neutral.offset)*sign >= 0.05,
                   advances >= 0.060 { return true }
                // With a weaker signal both mouth and nose must move
                // relative to the eyes, with the nose leading the mouth.
                if measuredTurn == true || abs(lateral) >= 0.010,
                   offset*sign >= 0.04, (offset-neutral.offset)*sign >= 0.075,
                   (lipOffset-neutral.lipOffset)*sign >= 0.010,
                   advances >= 0.060 { return true }
            }
        }
        if turn == .up || turn == .down {
            let sign = turn == .up ? -1.0 : 1.0
            let travel = (vertical-neutral.vertical)*sign
            // Keep following an established tilt through the trailing
            // edge of the arc even when Vision misses one pitch sample.
            if let tilt, tilt*sign >= 0.0045, travel >= (continuing ? 0.025 : 0.035),
               abs(offset-neutral.offset) < 0.14, abs(yaw ?? 0) <= 18 { return true }
            // Allow the diagonal part of a sweep. The lower cheek must move
            // in the same direction on BOTH sides, relative to the accepted
            // frontal reference. Never substitute pitch alone for a real nod.
            if let tilt, abs(tilt) >= 0.006 {
                if tilt*sign < 0 { return false }
                // Strong, bilateral depth change can still identify a nod
                // on an oblique arc. Both cheeks and the nose must agree.
                if abs(tilt) >= 0.010, travel >= 0.045,
                   abs(offset-neutral.offset) < 0.22, abs(yaw ?? 0) <= 30 { return true }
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
    private var narrow = NarrowTrack()
    private var front = TrialTake()
    private var frontPoses: [TrialPose] = []
    private var frontDepths: [CheekDepth?] = []
    private let gallery: [[Vector]]
    private var remeasured = false
    private var repeatedSector = false
    private var neutralDepth: CheekDepth?
    private var neutral: TrialPose?
    private var anchor: Vector?
    private var takes: [HeadTurn: TrialTake] = [:]
    private var lastStamp: Int64?
    private var missedMap = false
    private var tracked: (center: Point, width: Double, time: Int64)?
    private var needsFrontCheck = false
    private var lastProgress: Int64?
    private var interruptedAt: Int64?
    private var rejected: (time: Int64, turn: HeadTurn?, candidate: Vector?)?
    private var lastTurn: HeadTurn?

    init(gallery: [[Vector]] = []) { self.gallery = gallery }

    func wantsFrame(_ now: Int64) -> Bool { status.step == .register }

    private mutating func prompt(at now: Int64) {
        status.interrupted = false
        status.captureCheck = nil
        interruptedAt = nil
        guide.cue = nil
        guard !needsFrontCheck else {
            status.interrupted = true
            status.instruction = "정면을 한 번 더 확인할게요"
            return
        }
        guard guide.ready else {
            status.instruction = front.verifying ? "정면을 한 번 더 확인할게요" : "정면을 바라봐 주세요"
            return
        }
        let missing = guide.missing
        let stalled = lastProgress.map { now - $0 >= 1300 } ?? false
        if let recheck = missing.first(where: { takes[$0]?.verifying == true }) {
            guide.cue = recheck
        } else if missing.count == 1 || stalled {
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
        narrow = NarrowTrack()
        rejected = nil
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

    private mutating func clearSector(_ sector: HeadTurn) {
        repeatedSector = true
        takes[sector] = nil
        guide.counts[sector] = nil
        status.progress = 1 + RotationGuide.turns.count - guide.missing.count
        status.percent = guide.percent
        status.holding = false
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?, now: Int64,
                        extract: ([Float]) throws -> Vector) throws {
        guard wantsFrame(now), lastStamp.map({ now > $0 }) ?? true else { return }
        lastStamp = now
        if let rejected, now-rejected.time > 550 { self.rejected = nil }
        status.holding = false
        status.captureCheck = nil
        if faces.count > 1 {
            let used = remeasured, repeated = repeatedSector
            self = CircularEnrollment(gallery:gallery)
            remeasured = used
            repeatedSector = repeated
            lastStamp = now
            pause("한 분만 화면에 서 주세요",at:now,immediate:true)
            return
        }
        if let tracked, now - tracked.time > 1200 { breakTrack() }
        guard var face = faces.first else {
            depthTrack = DepthTrack()
            narrow = NarrowTrack()
            pause("카메라를 바라봐 주세요",at:now)
            if status.interrupted { guide.marker = nil }
            return
        }
        if let issue = quality.distance(face,width:rgb.width) {
            if issue == "closer", narrow.skipJitter(surface,face:face,rgb:rgb,now:now) {
                depthTrack = DepthTrack()
                return
            }
            depthTrack = DepthTrack()
            narrow = NarrowTrack()
            pause(quality.hint(issue),at:now)
            return
        }
        guard let pose = try? TrialPose(face) else {
            depthTrack = DepthTrack()
            narrow = NarrowTrack()
            pause(guide.ready ? "두 눈이 보이도록 조금 덜 돌려 주세요" : "눈과 코, 입이 보이게 해 주세요",at:now)
            return
        }
        if let tracked, hypot(face.center.x-tracked.center.x,face.center.y-tracked.center.y) > tracked.width*0.45
            || abs(face.width-tracked.width) > tracked.width*0.45 { breakTrack() }
        tracked = (face.center,face.width,now)
        if !face.yaw.isFinite { face.yaw = pose.offset*65 }

        // The synchronizer may omit one depth map while both colour and
        // landmarks remain continuous. A missing map contributes nothing.
        // Require the next measured pair to pass the original continuity
        // checks, including the maximum gap. Never bridge a detected plane.
        if surface == nil {
            if missedMap {
                depthTrack = DepthTrack()
                narrow = NarrowTrack()
            }
            missedMap = true
            pause("깊이 카메라 신호를 기다리고 있어요",at:now)
            return
        }
        missedMap = false
        let cheeks = CheekDepth(surface,face,rgb)
        let tilt = cheeks?.tilt(from:neutralDepth)
        let lateral = cheeks?.turn(from:neutralDepth)
        // Keep depth confirmation continuous over transition frames. Only
        // synchronized, well-shaped surfaces of the same track can contribute.
        let sideView = abs(pose.offset) >= 0.11
        let evidence = surface?.evidence(face,videoWidth:rgb.width,videoHeight:rgb.height,
                                         sideView:sideView) ?? .sparse
        let normal = depthTrack.confirm(evidence,face:face,now:now)
        let depth = narrow.enrollment(normal,surface:surface,face:face,pose:pose,videoWidth:rgb.width,now:now)
        let sweep = tilt != nil || lateral != nil ? pose : nil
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
            // A diagonal can cover two sectors, but its image can only count
            // once. Use the other unfinished axis if the first is cooling down.
            let vertical = abs(y) > abs(x)
            let usable = candidates.filter { takes[$0]?.canSample(at:now,moving:sweep) ?? true }
            turn = usable.first { ($0 == .up || $0 == .down) == vertical } ?? usable.first ?? candidates.first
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
            if normal == .tooSmall && narrow.active {
                pause(narrow.waitingForMovement ? "얼굴을 옆으로 살짝 움직여 주세요" : "얼굴을 확인하고 있어요",at:now)
                return
            }
            let hint = depth == .subtle || depth == .uncertain
                ? (guide.ready ? "조금 더 천천히 돌려 주세요" : "조금 더 가까이 와 주세요") : depth.hint
            pause(hint,at:now)
            return
        }
        var take = turn.map { takes[$0] ?? TrialTake() } ?? front
        let moving = turn == nil ? nil : sweep
        if let rejected, !needsFrontCheck, now-rejected.time < 160 { return }
        guard needsFrontCheck || take.canSample(at:now,moving:moving) else {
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

        let vector = try extract(aligned)
        if needsFrontCheck, let anchor {
            guard anchor.similarity(vector) >= LocalMatch.reference else {
                pause("정면을 한 번 더 확인할게요",at:now,immediate:true)
                return
            }
            needsFrontCheck = false
            rejected = nil
            prompt(at:now)
            return
        }
        guard take.consider(vector,quality:score,time:now,anchor:anchor,moving:moving) else {
            // A single weak sample could otherwise keep a sector stuck
            // indefinitely. Two new frames must agree with each other and
            // the original anchor. Discard the partial set and check the front
            // again before collecting a completely new sector, at most once.
            let eligible = turn != nil && !repeatedSector &&
                take.canRecollect(after:vector,anchor:anchor,in:gallery)
            if let rejected {
                if eligible, let turn, rejected.turn == turn, let other = rejected.candidate,
                   other.similarity(vector) >= LocalMatch.reference {
                    clearSector(turn)
                }
                breakTrack()
                pause("정면을 한 번 더 확인할게요",at:now,immediate:true)
            } else {
                rejected = (now,turn,eligible ? vector : nil)
                pause("조금 더 천천히 돌려 주세요",at:now)
            }
            return
        }
        let removed = try take.remeasure(in:gallery,allowed:!remeasured)
        if removed != nil { remeasured = true }
        rejected = nil
        lastProgress = now
        status.holding = true
        if let turn {
            takes[turn] = take
            guide.counts[turn] = take.count
        } else {
            front = take
            frontPoses.append(pose)
            frontDepths.append(cheeks)
            if let removed {
                frontPoses.remove(at:removed)
                frontDepths.remove(at:removed)
            }
            guide.front = take.count
            if let vector = take.selected() {
                neutral = TrialPose.reference(in:frontPoses)
                let ordered = frontDepths.compactMap { $0 }.sorted { $0.left+$0.right < $1.left+$1.right }
                if ordered.count >= 2 {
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
        guard !LocalMatch.overlaps(ordered,gallery:gallery) else { throw Retry("similar") }
        guard LocalMatch.consistent(ordered) else {
            // A brief occlusion can affect a whole sector even when its
            // three frames agree with the original frontal anchor. Discard
            // that sector only. No partially supported set can be stored.
            let weak = LocalMatch.unsupported(ordered)
            guard !repeatedSector, weak.count == 1, let index = weak.first, index > 0,
                  sides.allSatisfy({ anchor.similarity($0) >= LocalMatch.reference })
            else { throw Retry("inconsistent") }
            clearSector(RotationGuide.turns[index-1])
            prompt(at:now)
            return
        }
        samples = ordered
        status.step = .registered
        status.instruction = "얼굴 촬영을 마쳤어요"
    }
}
