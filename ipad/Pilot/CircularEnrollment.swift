import Foundation

// Use the change in slope across both cheeks, measured in metres on the
// synchronized map. No head box, hairline or preview coordinates enter this
// computation. These values help classify pose only; they never prove liveness.
private struct CheekDepth {
    let left, right, across: Double

    init?(_ map: DepthSurface?, _ face: Face, _ rgb: RgbFrame, belowLenses: Bool = false) {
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
        let radius = max(1,min(4,Int(span*(belowLenses ? 0.10 : 0.055))))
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
        // A frame or reflective lenses can hide both patches under the eyes.
        // Track a second pair lower on the cheeks against its own reference.
        let u = belowLenses ? 0.46 : 0.40
        let top = belowLenses ? 0.44 : 0.15, bottom = belowLenses ? 1.04 : 0.96
        guard let topL = patch(-u,top), let lowL = patch(-u,bottom),
              let topR = patch(u,top), let lowR = patch(u,bottom) else { return nil }
        left = lowL-topL
        right = lowR-topR
        across = ((topR-topL)+(lowR-lowL))/2
    }

    static func reference(in samples: [CheekDepth?]) -> CheekDepth? {
        let valid = samples.compactMap { $0 }
        guard valid.count >= 2 else { return nil }
        // Use a real frontal observation close to the others on both
        // axes. A median on vertical slope alone can pick the first frame
        // of a sideways turn and make that same side hard to reach.
        func distance(_ view: CheekDepth) -> Double {
            valid.reduce(0) { sum, other in
                sum + abs(view.across-other.across) +
                    (abs(view.left-other.left)+abs(view.right-other.right))/2
            }
        }
        return valid.min { distance($0) < distance($1) }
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
        let aligned = abs(change) >= 0.007 && abs(halfGap) < abs(change)*0.5
        let subtle = abs(change) >= 0.0055 && abs(halfGap) < abs(change)*0.30
        guard abs(change) < 0.050, aligned || subtle else { return nil }
        return change
    }

    // across is the mean of the two horizontal differences. A small mean
    // alone can hide opposing slopes, so check both rows independently.
    var levelOnBothRows: Bool {
        let halfGap = (right-left)/2
        return max(abs(across+halfGap),abs(across-halfGap)) <= 0.010
    }

    // Angles from a detector can remain unchanged during a small arc. Verify
    // that the signed motion of *both* measured rows (or columns) agrees with
    // the nose relative to the eye line and mouth. Translation alone fails.
    func movement(from base: CheekDepth?, pose: TrialPose, neutral: TrialPose) -> HeadTurn? {
        guard let base else { return nil }
        let x = pose.offset-neutral.offset
        let y = pose.vertical-neutral.vertical
        let center = pose.noseFromMidline-neutral.noseFromMidline
        let rise = left-base.left, fall = right-base.right
        let pitch = (rise+fall)/2, yaw = across-base.across
        let top = yaw-(fall-rise)/2, bottom = yaw+(fall-rise)/2
        guard max(abs(rise),abs(fall),abs(top),abs(bottom)) < 0.050,
              abs(pose.roll-neutral.roll) < 0.32 else { return nil }
        let horizontal = abs(x) >= 0.032 && abs(center) >= 0.025 && center*x > 0 &&
            top*x > 0 && bottom*x > 0 && min(abs(top),abs(bottom)) >= 0.0035 &&
            abs(yaw) >= 0.0065 && abs(y) < 0.065 && abs(yaw) > 1.65*abs(pitch)
        let vertical = abs(y) >= 0.014 && rise*y > 0 && fall*y > 0 &&
            min(abs(rise),abs(fall)) >= 0.002 && abs(pitch) >= 0.0035 &&
            abs(x) < 0.095
        if horizontal && (!vertical || abs(yaw) > 2*abs(pitch)) { return x > 0 ? .left : .right }
        if vertical { return y < 0 ? .up : .down }
        return nil
    }

    // A single noisy patch must not dominate a small nod. Require nose
    // motion in both RGB coordinate systems as well as compatible changes
    // in the measured surface. Moving the mouth or translating cannot pass.
    func nod(from base: CheekDepth?, pose: TrialPose, neutral: TrialPose) -> HeadTurn? {
        guard let base, abs(pose.offset-neutral.offset) < 0.08,
              abs(pose.roll-neutral.roll) < 0.21 else { return nil }
        let y = pose.vertical-neutral.vertical, drop = pose.noseHeight-neutral.noseHeight
        guard y*drop > 0, abs(y) >= 0.023, abs(drop) >= 0.021 else { return nil }
        let sign = y < 0 ? -1.0 : 1.0
        let a = (left-base.left)*sign, b = (right-base.right)*sign
        guard min(a,b) > -0.0015, max(a,b) >= 0.003, max(a,b) < 0.048,
              a+b >= 0.003, abs(a-b) < 0.014, abs(across-base.across) < 0.012 else { return nil }
        return y < 0 ? .up : .down
    }
}

private extension TrialPose {
    func frontFacing(_ cheeks: CheekDepth?, measuredDepth: Bool) -> Bool {
        if isFrontal { return true }
        // A low or high mount changes both vertical facial proportions and
        // cheek depth. An aligned face can still set its own neutral pose.
        // Require symmetry of both measured rows and the facial midline.
        if measuredDepth, let cheeks, cheeks.levelOnBothRows,
           abs(cheeks.left-cheeks.right) <= 0.010,
           max(abs(cheeks.left),abs(cheeks.right)) <= 0.034,
           abs(yaw ?? 0) <= 12, abs(pitch ?? 0) <= 27,
           abs(offset) <= 0.075, abs(lipOffset) <= 0.12,
           abs(noseFromMidline) <= 0.070, (0.28...0.72).contains(vertical) { return true }
        // The camera can be above/below eye level. Require agreement of
        // facial features and balanced depth before accepting a biased angle.
        guard let cheeks, abs(cheeks.across) < 0.014,
              max(abs(cheeks.left),abs(cheeks.right)) < 0.025,
              abs(cheeks.left-cheeks.right) < 0.014 else { return false }
        guard abs(pitch ?? 0) <= 22, (0.33...0.67).contains(vertical) else { return false }
        if abs(offset) < 0.11 && abs(yaw ?? 0) <= 17 { return true }

        // Vision's yaw can be quantized even when both eyes, the nose and
        // mouth are well aligned. Require a fresh, independently verified
        // depth map and bilateral agreement. Never infer pose from elapsed
        // time or reinterpret an occluded or weak-depth frame as frontal.
        guard measuredDepth, cheeks.levelOnBothRows, abs(noseFromMidline) <= 0.085,
              abs(lipOffset) <= 0.16 else { return false }
        if abs(offset) < 0.10 { return abs(yaw ?? 0) <= 30 }
        // Off-axis projection can move both the nose and lips away from
        // the eye midpoint. It must still agree with a measured frontal yaw.
        guard let yaw, abs(yaw) <= 12 else { return false }
        return abs(offset) <= 0.15 && offset*lipOffset > 0
    }

    func covers(_ turn: HeadTurn, from neutral: TrialPose, tilt: Double?, lateral: Double?,
                secondTilt: Double?, levelRows: Bool, continuing: Bool, previousNod: Double?) -> Bool {
        if turn == .left || turn == .right, let lateral {
            let sign = turn == .left ? 1.0 : -1.0
            // Small circles may miss the nominal yaw. Only use this route
            // when the nose and both depth rows show the same real side.
            let travel = min(offset*sign,(offset-neutral.offset)*sign)
            if lateral*sign > 0, abs(vertical-neutral.vertical) < 0.12,
               abs((pitch ?? 0)-(neutral.pitch ?? 0)) <= 20 {
                if abs(lateral) >= 0.010, travel >= 0.105 { return true }
                // Do not fill a profile with the top or bottom of a
                // diagonal sweep just because its yaw is nonzero.
                if let tilt, abs(lateral) < 1.55*abs(tilt) { return false }
                let advances = (noseFromMidline-neutral.noseFromMidline)*sign
                // A shallow arc can cross the pupil line by only a few
                // pixels. Require an independent yaw change, translation
                // against both facial axes and matching upper/lower depth.
                if let yaw, let initial = neutral.yaw,
                   abs(yaw-initial) >= (abs(lateral) < 0.007 ? 10 : 8), abs(yaw) >= 5,
                   offset*sign >= 0.022, (offset-neutral.offset)*sign >= 0.043,
                   advances >= 0.034 { return true }
                // Without reliable yaw, require stronger depth and movement
                // of both mouth and nose relative to the eyes.
                if abs(lateral) >= 0.010, offset*sign >= 0.04, (offset-neutral.offset)*sign >= 0.075,
                   (lipOffset-neutral.lipOffset)*sign >= 0.010,
                   advances >= 0.060 { return true }
            }
        }
        if turn == .up || turn == .down {
            let sign = turn == .up ? -1.0 : 1.0
            let travel = (vertical-neutral.vertical)*sign
            // A short diagonal at the top of a circle can end before the
            // visitor has looked straight ahead. Verify vertical travel on
            // both facial axes and on each of two independent cheek pairs.
            if let tilt, let secondTilt, min(tilt*sign,secondTilt*sign) >= 0.003,
               abs(tilt-secondTilt) <= 0.014, abs(roll-neutral.roll) <= 0.32,
               abs(offset-neutral.offset) < 0.25, abs(yaw ?? 0) <= 35 {
                let height = (noseHeight-neutral.noseHeight)*sign
                let nod = pitch.flatMap { angle in neutral.pitch.map { (angle-$0)*sign } }
                if travel >= 0.015, height >= 0.018, nod.map({ $0 >= -2 }) ?? true { return true }
                // A small face can move less than a pixel on the trailing
                // frame. Require a previous real nod and measured pitch.
                if continuing, let previousNod, previousNod*sign >= 0.018,
                   (nod ?? 0) >= 4, travel > 0, height >= 0.015,
                   travel+previousNod*sign >= 0.026 { return true }
            }
            // A persistent yaw bias must not block both nods after a verified
            // frontal reference. Require a measured vertical slope below,
            // little lateral displacement and level depth on both rows.
            let aligned: Bool
            if let initial = neutral.yaw, abs(initial) > 17, let yaw, levelRows,
               abs(yaw-initial) <= 14, abs(offset-neutral.offset) < 0.10,
               abs(noseFromMidline-neutral.noseFromMidline) < 0.09 {
                aligned = true
            } else {
                aligned = abs(yaw ?? 0) <= 18
            }
            // A small nod moves the nose less when the camera is above
            // eye level. Confirm motion on both cheeks and reject contrary
            // pitch when it is available, including diagonal movement.
            if let tilt, tilt*sign >= 0.00375,
               abs(offset-neutral.offset) < 0.13, aligned {
                let nod = pitch.flatMap { value in neutral.pitch.map { (value-$0)*sign } }
                let minimum = abs(tilt) >= 0.0045 ? 0.016 : 0.024
                if travel >= minimum, nod.map({ $0 >= 4 }) ?? (travel >= 0.020) { return true }
                // At a short eye span one pixel of landmark jitter can
                // hide most of a small nod. Two independent depth pairs
                // must agree on its sign and both noses must have moved.
                if let previousNod, previousNod*sign >= 0.010, travel >= 0.010 {
                    let average = (travel+previousNod*sign)/2
                    if let nod, nod >= 4, average >= 0.014 { return true }
                    if nod == nil, average >= 0.020 { return true }
                }
            }
            // Keep following an established tilt through the trailing
            // edge of the arc even when Vision misses one pitch sample.
            if let tilt, tilt*sign >= 0.0045, travel >= (continuing ? 0.025 : 0.035),
               abs(offset-neutral.offset) < 0.14, aligned { return true }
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
        return coversRGB(turn,from:neutral,continuing:continuing)
    }
}

extension TrialPose {
    func coversRGB(_ turn: HeadTurn, from neutral: TrialPose, continuing: Bool) -> Bool {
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
    var distanceCM: Int?

    var ready: Bool { front == TrialTake.requiredSamples }
    var frontPercent: Int {
        (100 * front + TrialTake.requiredSamples / 2) / TrialTake.requiredSamples
    }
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

/// Compare a camera observation once, regardless of how many saved poses
/// it resembles. No overlapping observation is eligible for enrollment.
/// A duplicate message needs an independent, unambiguous identification.
struct EnrollmentComparison {
    private var recent: [(time: Int64, vector: Vector)] = []
    private var retry: (time: Int64, turn: HeadTurn?)?
    private var firstConflict: Int64?

    func needsHelp(at time: Int64) -> Bool {
        firstConflict.map { time-$0 >= 2000 } ?? false
    }

    func ready(at time: Int64, turn: HeadTurn?) -> Bool {
        guard let retry, retry.turn == turn else { return true }
        return time - retry.time >= 180
    }

    mutating func accepts(_ vector: Vector, at time: Int64, turn: HeadTurn?,
                          in gallery: [[Vector]]) throws -> Bool {
        guard !gallery.isEmpty else { return true }
        guard gallery.allSatisfy({ LocalMatch.validCount($0.count) }) else { throw Retry("store") }
        guard ready(at:time,turn:turn) else { return false }
        guard LocalMatch.overlaps([vector],gallery:gallery) else {
            self = EnrollmentComparison()
            return true
        }
        if firstConflict == nil { firstConflict = time }
        retry = (time,turn)
        // A similar profile alone cannot identify the person. Use three
        // separate, depth-checked frontal frames and the attendance matcher,
        // including its voting, runner-up and cross-frame consistency checks.
        guard turn == nil else { recent.removeAll(); return false }
        recent.removeAll { time - $0.time > 1200 }
        if let last = recent.last, time - last.time > 550 { recent.removeAll() }
        recent.append((time,vector))
        guard recent.count == 3 else { return false }
        let probes = recent.map(\.vector)
        recent.removeFirst()
        let decision = LocalMatch.identify(probes,gallery:gallery)
        if decision.reason == .match, let index = decision.index,
           let front = gallery[index].first, probes.allSatisfy({
               $0.similarity(front) >= LocalMatch.reference &&
               LocalMatch.support($0,against:gallery[index]).majority >= LocalMatch.reference + LocalMatch.separation
           }) {
            throw Retry("enrolled")
        }
        return false
    }
}

/// Capture independently supported real views as the person moves. The
/// sampled order is free; storage order remains front, left, right, up, down.
struct CircularEnrollment {
    private(set) var status = TrialStatus()
    private(set) var guide = RotationGuide()
    private(set) var samples: [Vector] = []
    private(set) var subjectIndex: Int?
    var hasSubject: Bool { subjectIndex != nil }

    private let quality = TrialAlignment()
    private var depthTrack = DepthTrack()
    private var narrow = NarrowTrack()
    private var front = TrialTake()
    private var frontPoses: [TrialPose] = []
    private var frontDepths: [CheekDepth?] = []
    private let gallery: [[Vector]]
    private var comparison = EnrollmentComparison()
    private var repeatedSector = false
    private var neutralDepth: CheekDepth?
    private var lowerFront: [CheekDepth?] = []
    private var lowerReference: CheekDepth?
    private var lastNod: (time: Int64, travel: Double)?
    private var neutral: TrialPose?
    private var anchor: Vector?
    private var takes: [HeadTurn: TrialTake] = [:]
    private var lastStamp: Int64?
    private var missedMap = false
    private var tracked: (subject: ForegroundFace, time: Int64)?
    private var needsFrontCheck = false
    private var interruptedByCrowd = false
    private var returning: (time: Int64, sample: Vector)?
    private var lastProgress: Int64?
    private var interruptedAt: Int64?
    private var rejected: (time: Int64, turn: HeadTurn?, candidate: Vector?)?
    private var lastTurn: HeadTurn?
    #if MVPASS_FACE_CHECK
    private(set) var reading = CaptureReading()
    #endif

    init(gallery: [[Vector]] = []) { self.gallery = gallery }

    mutating func restart() {
        self = CircularEnrollment(gallery:gallery)
    }

    // Keep already verified views. A new sensor orientation changes the
    // image coordinates, so require the original visitor again before
    // contributing another sample. Do not combine short-lived depth tracks.
    mutating func cameraRotated() {
        breakTrack()
        guide.distanceCM = nil
        guide.cue = nil
        status.holding = false
        prompt(at:lastStamp ?? 0)
    }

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
        case nil: status.instruction = "코끝으로 원을 그려 주세요"
        }
    }

    // A single lost camera frame should not make the instructions flicker.
    // No rejected frame can fill the ring or contribute to a template.
    private mutating func pause(_ message: String, at now: Int64, immediate: Bool = false) {
        #if MVPASS_FACE_CHECK
        if reading.issue == nil { reading.issue = message }
        #endif
        status.holding = false
        if interruptedAt == nil { interruptedAt = now }
        guard immediate || now - (interruptedAt ?? now) >= 300 else { return }
        guide.cue = nil
        status.interrupted = true
        status.instruction = message
    }

    private mutating func breakTrack() {
        comparison = EnrollmentComparison()
        returning = nil
        lastNod = nil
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
            lowerFront.removeAll()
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
        let priorNod = lastNod
        lastNod = nil
        if let rejected, now-rejected.time > 550 { self.rejected = nil }
        status.holding = false
        status.captureCheck = nil
        let foreground = ForegroundFace(faces,rgb:rgb,surface:surface)
        #if MVPASS_FACE_CHECK
        reading = CaptureReading(foreground, count:faces.count)
        #endif
        subjectIndex = foreground?.detectionIndex
        if foreground == nil && !faces.isEmpty {
            breakTrack()
            interruptedByCrowd = anchor != nil
            guide.distanceCM = nil
            pause("등록할 분만 한 걸음 앞으로 와 주세요",at:now,immediate:true)
            return
        }
        if let returning, now-returning.time > 550 { self.returning = nil }
        if let tracked, now - tracked.time > 1200 { breakTrack() }
        guard let foreground else {
            returning = nil
            guide.distanceCM = nil
            comparison = EnrollmentComparison()
            depthTrack = DepthTrack()
            narrow = NarrowTrack()
            pause("카메라를 바라봐 주세요",at:now)
            if status.interrupted { guide.marker = nil }
            return
        }
        var face = foreground.face
        if let tracked, foreground.changed(from:tracked.subject,singleMotion:0.45) {
            breakTrack()
            if faces.count > 1 { interruptedByCrowd = anchor != nil }
        }
        let distance = foreground.distance
        guide.distanceCM = distance.map { Int(($0*20).rounded())*5 }
        let sizeIssue = quality.distance(face,width:rgb.width)
        if let issue = sizeIssue {
            if issue == "closer", narrow.skipJitter(surface,face:face,rgb:rgb,now:now) {
                depthTrack = DepthTrack()
                return
            }
            depthTrack = DepthTrack()
            narrow = NarrowTrack()
            if issue == "closer", let distance, distance <= 1.05 {
                pause(distance < 0.28 ? quality.hint("farther") : "얼굴이 잘리지 않게 해 주세요",at:now)
            } else {
                pause(quality.hint(issue),at:now)
            }
            return
        }
        guard let pose = try? TrialPose(face) else {
            depthTrack = DepthTrack()
            narrow = NarrowTrack()
            let incomplete = face.marks.count != 5
            let hint = guide.ready ? "두 눈이 보이도록 조금 덜 돌려 주세요" : "눈과 코, 입이 보이게 해 주세요"
            pause(incomplete ? hint : "카메라 렌즈를 정면으로 바라봐 주세요",at:now)
            return
        }
        tracked = (foreground,now)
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
        let lower = CheekDepth(surface,face,rgb,belowLenses:true)
        let upperTilt = cheeks?.tilt(from:neutralDepth)
        let lowerTilt = lower?.tilt(from:lowerReference)
        let tilt = upperTilt ?? lowerTilt
        let lateral = cheeks?.turn(from:neutralDepth) ?? lower?.turn(from:lowerReference)
        // Keep depth confirmation continuous over transition frames. Only
        // synchronized, well-shaped surfaces of the same track can contribute.
        let sideView = abs(pose.offset) >= 0.11
        let evidence = surface?.captureEvidence(face,rgb:rgb,sideView:sideView) ?? .sparse
        let normal = depthTrack.confirm(evidence,face:face,now:now)
        let depth = narrow.enrollment(normal,surface:surface,face:face,pose:pose,videoWidth:rgb.width,now:now)
        #if MVPASS_FACE_CHECK
        reading.depth = depth
        #endif
        let observed = neutral.flatMap { reference in
            lower?.movement(from:lowerReference,pose:pose,neutral:reference)
                ?? cheeks?.movement(from:neutralDepth,pose:pose,neutral:reference)
                ?? cheeks?.nod(from:neutralDepth,pose:pose,neutral:reference)
                ?? lower?.nod(from:lowerReference,pose:pose,neutral:reference)
        }
        let sweep = tilt != nil || lateral != nil || observed != nil ? pose : nil
        let measuredDepth = normal == .relief && (cheeks != nil || lower != nil)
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
            var previousNod: Double?
            if depth == .relief, let tilt, abs(tilt) >= 0.00375, tilt*y > 0 {
                if let priorNod, now-priorNod.time <= 125 { previousNod = priorNod.travel }
                lastNod = (now,pose.vertical-neutral.vertical)
            }
            let candidates = guide.missing.filter {
                if $0 == observed { return true }
                return pose.covers($0,from:neutral,tilt:tilt,lateral:lateral,
                            secondTilt:upperTilt != nil && measuredDepth ? lowerTilt : nil,
                            levelRows:measuredDepth && cheeks?.levelOnBothRows == true,
                            continuing:lastTurn == $0 && takes[$0] != nil,previousNod:previousNod)
            }
            // Prefer the dominant axis, not the first side in storage order.
            // A diagonal can cover two sectors, but its image can only count
            // once. Use the other unfinished axis if the first is cooling down.
            let vertical = abs(y) > abs(x)
            let usable = candidates.filter {
                takes[$0]?.canSample(at:now,moving:sweep,measuredDepth:measuredDepth) ?? true
            }
            turn = usable.first { ($0 == .up || $0 == .down) == vertical } ?? usable.first ?? candidates.first
            lastTurn = turn
            guard turn != nil else {
                prompt(at:now)
                return
            }
        } else {
            // A missing depth observation has its own actionable hint below.
            // At this point both eyes have already passed the landmark checks.
            if depth == .relief && !pose.frontFacing(cheeks,measuredDepth:measuredDepth)
                && !pose.frontFacing(lower,measuredDepth:measuredDepth) {
                let horizontal = abs(pose.offset) >= 0.08 || abs(pose.yaw ?? 0) > 12
                pause(horizontal ? "카메라 렌즈를 정면으로 바라봐 주세요" : "카메라와 눈높이를 맞춰 주세요",at:now)
                return
            }
            turn = nil
        }
        guard depth == .relief else {
            if normal == .tooSmall && narrow.active {
                pause(narrow.waitingForMovement ? "얼굴을 옆으로 살짝 움직여 주세요" : "얼굴을 확인하고 있어요",at:now)
                return
            }
            let hint: String
            if let distance, distance < 0.28 {
                hint = quality.hint("farther")
            } else if depth == .tooSmall, let distance, distance <= 1.05 {
                hint = "카메라 렌즈를 정면으로 바라봐 주세요"
            } else if depth == .subtle {
                hint = "얼굴을 확인하고 있어요"
            } else if depth == .uncertain || depth == .sparse {
                hint = guide.ready ? "조금 더 천천히 돌려 주세요" : "정면을 보며 턱을 살짝 움직여 주세요"
            } else {
                hint = depth.hint
            }
            pause(hint,at:now)
            return
        }
        var take = turn.map { takes[$0] ?? TrialTake() } ?? front
        let moving = turn == nil ? nil : sweep
        if let rejected, !needsFrontCheck, now-rejected.time < 160 { return }
        guard comparison.ready(at:now,turn:turn) else { return }
        guard needsFrontCheck || take.canSample(at:now,moving:moving,measuredDepth:measuredDepth) else {
            prompt(at:now)
            return
        }

        var aligned: [Float] = []
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as:UInt8.self,repeating:0) } }
        let score: Double
        do {
            aligned = try rgb.align(face,quality,border:.sfaceEnrollment)
            score = try TrialQuality.score(aligned)
            #if MVPASS_FACE_CHECK
            reading.score = score
            #endif
        } catch let issue as Retry {
            #if MVPASS_FACE_CHECK
            reading.issue = issue.reason
            #endif
            let hint = guide.ready ? "조금 더 천천히 돌려 주세요" : "얼굴에 빛이 고르게 닿도록 해 주세요"
            pause(issue.reason == "blur" ? hint : quality.hint(issue.reason),at:now)
            return
        }

        let vector = try extract(aligned)
        if needsFrontCheck, let anchor, anchor.similarity(vector) < LocalMatch.reference {
            // A different visitor entering the frame is not evidence about
            // the member who started this sweep.
            comparison = EnrollmentComparison()
            returning = nil
            pause("정면을 한 번 더 확인할게요",at:now,immediate:true)
            return
        }
        guard try comparison.accepts(vector,at:now,turn:turn,in:gallery) else {
            // Keep only previously cleared samples. Vary the pose a little
            // rather than treating repeated weak hits as independent people.
            rejected = nil
            returning = nil
            let hint = turn == nil ? "정면을 보며 턱을 살짝 움직여 주세요" : "고개를 조금 덜 돌려 주세요"
            pause(comparison.needsHelp(at:now) ? "조명이나 각도를 바꿔 보세요. 다시하기로 촬영을 새로 시작할 수 있어요." : hint,at:now)
            if status.interrupted { guide.cue = turn }
            return
        }
        if needsFrontCheck {
            // After a bystander enters, require two fresh, live frontal
            // observations. Both must match the original visitor and each
            // other. Neither can fill a missing directional sample.
            if interruptedByCrowd {
                guard let first = returning else {
                    returning = (now,vector)
                    prompt(at:now)
                    return
                }
                guard now-first.time >= 160 else { return }
                guard first.sample.similarity(vector) >= LocalMatch.reference else {
                    returning = nil
                    prompt(at:now)
                    return
                }
                interruptedByCrowd = false
                returning = nil
            }
            needsFrontCheck = false
            rejected = nil
            prompt(at:now)
            return
        }
        guard take.consider(vector,quality:score,time:now,anchor:anchor,moving:moving,measuredDepth:measuredDepth) else {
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
            lowerFront.append(lower)
            guide.front = take.count
            if let vector = take.selected() {
                neutral = TrialPose.reference(in:frontPoses)
                neutralDepth = CheekDepth.reference(in:frontDepths)
                lowerReference = CheekDepth.reference(in:lowerFront)
                anchor = vector
                frontPoses.removeAll()
                frontDepths.removeAll()
                lowerFront.removeAll()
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
