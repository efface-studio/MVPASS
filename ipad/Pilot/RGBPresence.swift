import Foundation

/// Short-lived challenge for cameras without a depth sensor. These observations
/// are never accepted as a depth map and never leave the camera queue.
struct RGBPresence {
    // Vision's 76 point constellation also includes two lateral points in
    // noseCrest. The lowest of those can change sides on a stationary face.
    // Both 65 and 76 point observations share the midline of the bridge.
    // Use an observed point only, including on mirrored and cropped requests.
    static func ridge(crest: [Point], midline: [Point], eyes: [Point]) -> (tip:Point,bridge:Point)? {
        guard eyes.count == 2 else { return nil }
        let a = eyes[0], b = eyes[1]
        let dx = b.x-a.x, dy = b.y-a.y
        guard dx > 0, dx.isFinite, dy.isFinite else { return nil }
        let bridge = crest.filter { point in
            midline.contains { $0.x == point.x && $0.y == point.y }
        }
        guard bridge.count >= 3, bridge.allSatisfy({ $0.x.isFinite && $0.y.isFinite }) else { return nil }
        func height(_ p: Point) -> Double { (p.y-a.y)*dx - (p.x-a.x)*dy }
        let ordered = bridge.sorted { height($0) > height($1) }
        guard height(ordered[0])-height(ordered[1]) > 0.05*(dx*dx+dy*dy) else { return nil }
        return (ordered[0],ordered[1])
    }

    enum Cue: Equatable {
        case left, right, blink, mouth

        var message: String {
            switch self {
            case .left: return "고개를 왼쪽으로 돌리고 기다려 주세요"
            case .right: return "고개를 오른쪽으로 돌리고 기다려 주세요"
            case .blink: return "두 눈을 잠깐 감았다 떠 주세요"
            case .mouth: return "입을 살짝 벌렸다 닫아 주세요"
            }
        }
        var isTurn: Bool { self == .left || self == .right }
    }

    struct Reading {
        let pose: TrialPose
        let expression: Face.Expression
        let nose: Double

        init?(_ face: Face) {
            guard let pose = try? TrialPose(face), let e = face.expression,
                  (0...0.85).contains(e.smallerEye), (e.smallerEye...0.85).contains(e.largerEye),
                  (0...0.72).contains(e.innerLipGap),
                  let nose = RGBPresence.projectedNose(face.marks) else { return nil }
            self.pose = pose
            expression = e
            self.nose = nose
        }

        var restHint: String? {
            if let hint = RGBPresence.frontHint(pose) { return hint }
            if expression.smallerEye < 0.12 { return "눈을 떠 주세요" }
            if expression.innerLipGap >= 0.095 { return "입을 다물어 주세요" }
            return nil
        }
        var atRest: Bool { restHint == nil }
    }

    // A centred nose can sit close to the mouth in a front-facing view.
    // Accept that proportion only when the measured yaw, nose and lip axes
    // independently agree. Keep the original horizontal and pitch limits.
    static func frontHint(_ pose: TrialPose) -> String? {
        if pose.isFrontal { return nil }
        guard abs(pose.offset) < 0.08, abs(pose.yaw ?? 0) <= 12 else {
            return "카메라 렌즈를 정면으로 바라봐 주세요"
        }
        guard pose.yaw != nil, abs(pose.pitch ?? 0) <= 13,
              (0.28...0.72).contains(pose.vertical),
              abs(pose.noseFromMidline) <= 0.07, abs(pose.lipOffset) <= 0.10 else {
            return "카메라와 눈높이를 맞춰 주세요"
        }
        return nil
    }

    // Map the two eyes and mouth corners to a unit square. Under a planar
    // camera transform the nose stays at the same coordinates, even if a
    // print is panned, rotated, scaled or tilted. Reject unstable quadrilaterals.
    static func projectedNose(_ p: [Point]) -> Double? {
        guard p.count == 5 else { return nil }
        return projectedFeature(p,landmark:p[2])?.x
    }

    static func projectedFeature(_ p: [Point], landmark n: Point) -> Point? {
        guard p.count == 5 else { return nil }
        let a = p[0], b = p[1], c = p[4], d = p[3]
        let x1 = b.x-c.x, x2 = d.x-c.x, x3 = a.x-b.x+c.x-d.x
        let y1 = b.y-c.y, y2 = d.y-c.y, y3 = a.y-b.y+c.y-d.y
        let det = x1*y2-x2*y1
        let scale = (b.x-a.x)*(b.x-a.x) + (b.y-a.y)*(b.y-a.y)
        guard scale > 0, abs(det) > 0.20*scale else { return nil }
        let g = (x3*y2-x2*y3)/det, h = (x1*y3-x3*y1)/det
        let ux = b.x-a.x+g*(b.x-n.x), uy = b.y-a.y+g*(b.y-n.y)
        let vx = d.x-a.x+h*(d.x-n.x), vy = d.y-a.y+h*(d.y-n.y)
        let area = ux*vy-uy*vx
        guard area > 0.20*scale else { return nil }
        let u = ((n.x-a.x)*vy-(n.y-a.y)*vx)/area
        let v = (ux*(n.y-a.y)-uy*(n.x-a.x))/area
        guard (-0.15...1.15).contains(u), (0.05...0.95).contains(v) else { return nil }
        return Point(x:u,y:v)
    }

    private let baseline: Reading
    private let order: [Cue]
    private let began: Int64
    private var requested: Int64
    private var last: Int64
    private var responses = 0
    private var firstAction: Int64?
    private var firstRest: Int64?
    private var returning = false
    private let holdTime: Int64
    private var turnStart: RelativeDepth?
    private var lastTurn: Int64?
    private var turnSamples = 0
    private var returnPrompt: Int64?
    private(set) var relief: RelativeDepth?
    private(set) var complete = false

    init(front: Reading, now: Int64, turnOnly: Bool = false) {
        baseline = front
        // Each fresh attempt gets a new side, expression and order. Pick a
        // mouth challenge if the open-eye baseline is too small for blinks.
        let side: Cue = Bool.random() ? .left : .right
        let gesture: Cue = front.expression.smallerEye >= 0.18 && Bool.random() ? .blink : .mouth
        order = turnOnly ? [side] : (Bool.random() ? [side, gesture] : [gesture, side])
        holdTime = Int64.random(in:240...580)
        requested = now
        began = now
        last = now
    }

    var cue: Cue? { complete ? nil : order[responses] }
    var holdingTurn: Bool { cue?.isTurn == true && turnStart != nil && !returning }
    var measuredTurn: Bool { lastTurn == last }
    var message: String {
        guard let cue else { return "얼굴을 확인하고 있습니다" }
        if holdingTurn { return "그대로 잠시 멈춰 주세요" }
        guard returning else { return cue.message }
        switch cue {
        case .left, .right: return "다시 정면을 바라봐 주세요"
        case .blink: return "눈을 떠 주세요"
        case .mouth: return "입을 다물어 주세요"
        }
    }
    var progress: Int {
        let step = 80/order.count
        return 20 + responses*step + (returning ? step/2 : (turnStart == nil ? 0 : step/4))
    }

    enum Step { case waiting, restart, passed }

    mutating func observe(_ sample: Reading, at now: Int64) -> Step {
        guard !complete, let cue, now > last, now-last <= 520,
              now-requested <= 6000, now-began <= 11000 else { return .restart }
        last = now
        let face = sample.pose, origin = baseline.pose
        let eyes = sample.expression, rest = baseline.expression
        let horizontal = face.offset-origin.offset
        let tip = sample.nose-baseline.nose
        let center = abs(horizontal) < 0.075 && abs(tip) < 0.065 && abs(face.roll-origin.roll) < 0.24
        let neutral = center && Self.frontHint(face) == nil
            && abs(face.vertical-origin.vertical) <= 0.075 && eyes.smallerEye >= rest.smallerEye*0.74
            && eyes.innerLipGap <= rest.innerLipGap+0.042
        // Reject an out-of-order expression or a different deliberate turn.
        // Ignore involuntary blinks outside the blink challenge.
        let openMouth = eyes.innerLipGap >= max(0.12, rest.innerLipGap+0.095)
        if cue != .mouth && openMouth { return .restart }
        if !cue.isTurn && abs(horizontal) >= 0.13 && abs(tip) >= 0.06 { return .restart }
        if cue.isTurn {
            let sign = cue == .left ? 1.0 : -1.0
            if horizontal*sign < -0.13, tip*sign < -0.06 { return .restart }
        }
        if returning {
            if cue.isTurn {
                guard let returnPrompt, now-returnPrompt <= 1900,
                      !center || now-returnPrompt >= 110 else { return .restart }
            }
            guard neutral else { firstRest = nil; return .waiting }
            guard let firstRest else { self.firstRest = now; return .waiting }
            guard now-firstRest >= 65 else { return .waiting }
            responses += 1
            requested = now
            self.firstRest = nil
            firstAction = nil
            returning = false
            turnStart = nil
            returnPrompt = nil
            complete = responses == order.count
            return complete ? (relief == nil ? .restart : .passed) : .waiting
        }

        let active: Bool
        switch cue {
        case .left, .right:
            let sign = cue == .left ? 1.0 : -1.0
            guard horizontal*sign >= 0.105, face.offset*sign >= 0.07,
                  let depth = RelativeDepth(front:baseline,turned:sample,side:cue) else {
                if let lastTurn, center || now-lastTurn > 220 { return .restart }
                return .waiting
            }
            guard now-requested >= 155 else { return .restart }
            guard let firstAction, let turnStart, let lastTurn else {
                firstAction = now
                self.turnStart = depth
                self.lastTurn = now
                turnSamples = 1
                return .waiting
            }
            guard now-lastTurn <= 320 else { return .restart }
            guard depth.agrees(with:turnStart), now-lastTurn >= 42 else { return .waiting }
            self.lastTurn = now
            turnSamples += 1
            // The return cue is unpredictable before this visit. Never count
            // a return recorded before the cue or an isolated landmark jump.
            if turnSamples >= 3, now-firstAction >= holdTime {
                relief = depth
                returnPrompt = now
                returning = true
            }
            return .waiting
        case .blink:
            active = center && eyes.largerEye < rest.smallerEye*0.62
                && eyes.innerLipGap <= rest.innerLipGap+0.045
        case .mouth:
            active = center && eyes.smallerEye > rest.smallerEye*0.62
                && openMouth
        }
        // A response already in progress before the prompt is not a valid answer.
        guard active else { firstAction = nil; return .waiting }
        guard now-requested >= 155 else { return .restart }
        guard let firstAction else { self.firstAction = now; return .waiting }
        if now-firstAction >= (cue == .blink ? 35 : 62) { returning = true }
        return .waiting
    }
}
