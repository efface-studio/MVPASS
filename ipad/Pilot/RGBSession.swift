import Foundation

/// Built only into the explicitly approved general-camera kiosk. There is no
/// call into the depth evidence path, including when a depth stream drops out.
struct RGBSession {
    let enrolling: Bool
    private let gallery: [[Vector]]
    private let quality = TrialAlignment()
    private(set) var status: TrialStatus
    private(set) var guide = RotationGuide()
    private(set) var samples: [Vector] = []
    private(set) var boxes: [FaceBox] = []
    private(set) var subjectIndex: Int?
    private(set) var challenge: RGBPresence?
    private var front: [RGBPresence.Reading] = []
    private var firstReading: Int64?
    private var validated: Int64?
    private var previous: Int64?
    private var lastGood: Int64?
    private var priorFace: Face?
    private var reference: Vector?
    private var presentation = PresentationCheck()
    private var recent: [Int] = []
    private var probes: [Vector] = []
    private var previousProbe: Int64?
    private var comparison = EnrollmentComparison()
    private var takes: [HeadTurn: TrialTake] = [:]
    private var frontal = TrialTake()
    private var baseline: TrialPose?
    private var complete = false
    var checkingPresence: Bool { validated == nil }
    var progress: Int { challenge?.progress ?? min(18,front.count*6) }

    // One continuous meter through the initial pose, the two live prompts
    // and the three independent frontal captures. Only accepted frames count.
    struct Preparation: Equatable {
        let percent: Int
        let prompting: Bool
    }
    var preparation: Preparation? {
        if checkingPresence {
            return Preparation(percent:enrolling ? progress*4/5 : progress, prompting:challenge != nil)
        }
        guard enrolling, !guide.ready else { return nil }
        return Preparation(percent:80 + guide.frontPercent/5,prompting:false)
    }

    init(enrolling: Bool, gallery: [[Vector]]) {
        self.enrolling = enrolling
        self.gallery = gallery
        self.status = TrialStatus(step:enrolling ? .register : .compare)
    }

    mutating func reset(_ instruction: String = "정면을 바라봐 주세요") {
        self = RGBSession(enrolling:enrolling,gallery:gallery)
        status.instruction = instruction
    }

    // Never promote an easier-to-match bystander. A tie or uncertain foreground
    // restarts the check instead of guessing from face order.
    static func foreground(_ faces: [Face]) -> Int? {
        guard !faces.isEmpty, faces.allSatisfy({ $0.width.isFinite && $0.width > 0 }),
              let i = faces.indices.max(by:{ faces[$0].width < faces[$1].width }) else { return nil }
        let primary = faces[i]
        for j in faces.indices where i != j {
            let other = faces[j]
            guard primary.width > other.width*1.35,
                  hypot(primary.center.x-other.center.x,primary.center.y-other.center.y)
                    > (primary.width+other.width)*0.45 else { return nil }
        }
        return i
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, now: Int64,
                        assess: (Face,RgbFrame) throws -> Float,
                        extract: ([Float]) throws -> Vector) throws -> LocalMatch? {
        guard !complete else { return nil }
        if let previous, now <= previous { reset(); return nil }
        if let lastGood, now-lastGood > 520 { reset() }
        if let validated, now-validated > (enrolling ? 18000 : 1900) { reset() }
        previous = now
        var tint = FaceBox.State.detected
        defer {
            boxes = FaceBox.detections(faces,in:CGRect(x:0,y:0,width:rgb.width,height:rgb.height),
                                       subject:subjectIndex,state:tint)
        }
        guard let i = Self.foreground(faces) else {
            if faces.isEmpty {
                subjectIndex = nil
                status.instruction = "카메라를 바라봐 주세요"
            } else { reset("인증할 분만 한 걸음 앞으로 와 주세요") }
            return nil
        }
        subjectIndex = i
        var face = faces[i]
        if let prior = priorFace {
            let limit = min(prior.width,face.width)*0.30
            guard abs(prior.width-face.width) < limit,
                  hypot(prior.center.x-face.center.x,prior.center.y-face.center.y) < limit else {
                reset(); return nil
            }
        }
        if let issue = quality.distance(face,width:rgb.width) {
            status.instruction = quality.hint(issue)
            return nil
        }
        guard let pose = try? TrialPose(face) else {
            status.instruction = quality.hint("landmarks"); return nil
        }
        if !face.yaw.isFinite { face.yaw = pose.offset*65 }

        var pixels: [Float] = []
        defer { _ = pixels.withUnsafeMutableBytes { $0.initializeMemory(as:UInt8.self,repeating:0) } }
        let score: Double
        do {
            pixels = try rgb.align(face,quality,border:enrolling ? .sfaceEnrollment : .sfaceContext)
            score = try TrialQuality.score(pixels)
        } catch let problem as Retry {
            status.instruction = quality.hint(problem.reason)
            return nil
        }
        // Ignore duplicate exposures even if delivered with new timestamps.
        // Keep a small process-randomized signature window only for this visit.
        var hasher = Hasher()
        for j in stride(from:0,to:pixels.count,by:109) { hasher.combine(pixels[j].bitPattern) }
        let key = hasher.finalize()
        guard !recent.contains(key) else { return nil }
        if recent.count == 72 { recent.removeFirst() }
        recent.append(key)

        let vector = try extract(pixels)
        if let reference, reference.similarity(vector) < LocalMatch.reference {
            reset("정면을 한 번 더 확인할게요")
            return nil
        }
        priorFace = face
        if checkingPresence {
            // Use the detector's original angles. The fallback yaw above is
            // for pixel alignment only and is not independent pose evidence.
            guard let reading = RGBPresence.Reading(faces[i]) else {
                status.instruction = "눈과 입이 보이도록 해 주세요"
                return nil
            }
            lastGood = now
            if challenge == nil {
                if let hint = reading.restHint {
                    front.removeAll(); firstReading = nil; reference = nil
                    presentation = PresentationCheck()
                    status.instruction = hint
                    return nil
                }
                if let first = front.first, !reading.pose.stable(since:first.pose) {
                    front.removeAll(); firstReading = nil; reference = nil
                    presentation = PresentationCheck()
                }
                _ = try presentation.observe(at:now,phase:.front) { try assess(face,rgb) }
                if reference == nil { reference = vector; firstReading = now }
                if front.count < 3 { front.append(reading) }
                status.instruction = "정면을 바라봐 주세요"
                guard front.count == 3, let firstReading, now-firstReading >= 110 else { return nil }
                guard front[1].expression.bridge != nil, front[1].pose.yaw != nil else {
                    reset("눈과 입이 보이도록 해 주세요")
                    return nil
                }
                challenge = RGBPresence(front:front[1],now:now)
                status.instruction = challenge?.message ?? "정면을 바라봐 주세요"
                return nil
            }
            guard let response = challenge?.observe(reading,at:now) else { return nil }
            switch response {
            case .restart: reset("정면을 한 번 더 확인할게요"); return nil
            case .waiting:
                let phase: PresentationCheck.Phase = challenge?.measuredTurn == true ? .turn : .action
                do { _ = try presentation.observe(at:now,phase:phase) { try assess(face,rgb) } }
                catch { tint = .rejected; throw error }
                status.instruction = challenge?.message ?? "정면을 바라봐 주세요"
                return nil
            case .passed:
                break
            }
        }
        guard challenge?.complete == true, challenge?.relief != nil, let reference else { return nil }
        do {
            let live = try presentation.observe(at:now,phase:.capture) { try assess(face,rgb) }
            guard presentation.supported, validated != nil || live else { throw Retry("presentation") }
            guard live else {
                status.instruction = "카메라를 직접 바라봐 주세요"
                return nil
            }
        } catch { tint = .rejected; throw error }
        if validated == nil {
            validated = now
            baseline = TrialPose.reference(in:front.map(\.pose))
            front.removeAll()
        }
        lastGood = now
        if enrolling {
            do { try collect(vector,score:score,pose:pose,now:now,anchor:reference) }
            catch { tint = .rejected; throw error }
            return nil
        }

        guard let base = baseline, abs(pose.offset-base.offset) <= 0.16 else {
            status.instruction = "다시 정면을 바라봐 주세요"
            return nil
        }
        if let previousProbe {
            if now-previousProbe < AttendanceScan.probeSpacing { return nil }
            if now-previousProbe > 550 { probes.removeAll() }
        }
        previousProbe = now
        probes.append(vector)
        status.holding = true
        status.percent = probes.count*100/3
        status.instruction = "얼굴을 확인하고 있습니다"
        guard probes.count == 3 else { return nil }
        complete = true
        let result = LocalMatch.identify(probes,gallery:gallery)
        tint = result.reason == .match && result.index != nil ? .verified : .rejected
        return result
    }

    private mutating func collect(_ vector: Vector, score: Double, pose: TrialPose, now: Int64,
                                  anchor: Vector) throws {
        guard let base = baseline else { reset(); return }
        let turn: HeadTurn?
        if guide.ready {
            let x = -(pose.offset-base.offset)/0.175, y = (pose.vertical-base.vertical)/0.075
            guide.follow(x:x,y:y)
            let choices = guide.missing.filter { pose.reaches($0,from:base,holding:guide.counts[$0] != nil) }
            turn = choices.first { ($0 == .up || $0 == .down) == (abs(y)>abs(x)) } ?? choices.first
            guard turn != nil else { guideVisitor(); return }
        } else {
            if let hint = RGBPresence.frontHint(pose) { status.instruction = hint; return }
            turn = nil
        }
        var take = turn.map { takes[$0] ?? TrialTake() } ?? frontal
        guard take.canSample(at:now,moving:turn == nil ? nil:pose) else { return }
        guard try comparison.accepts(vector,at:now,turn:turn,in:gallery) else {
            if comparison.needsHelp(at:now) { throw Retry("similar") }
            status.instruction = "정면을 한 번 더 확인할게요"
            return
        }
        guard take.consider(vector,quality:score,time:now,anchor:frontal.selected() ?? anchor,
                            moving:turn == nil ? nil:pose) else {
            reset("정면을 한 번 더 확인할게요")
            return
        }
        if let turn {
            takes[turn] = take
            guide.counts[turn] = take.count
        } else {
            frontal = take
            guide.front = take.count
        }
        status.percent = guide.percent
        status.progress = (guide.ready ? 1 : 0) + RotationGuide.turns.count-guide.missing.count
        guard guide.ready, guide.missing.isEmpty, let front = frontal.selected() else {
            guideVisitor(); return
        }
        let views = [front] + RotationGuide.turns.compactMap { takes[$0]?.selected() }
        guard views.count == 5, LocalMatch.consistent(views) else { throw Retry("inconsistent") }
        guard !LocalMatch.overlaps(views,gallery:gallery) else { throw Retry("similar") }
        complete = true
        samples = views
        status.step = .registered
        status.instruction = "얼굴 촬영을 마쳤어요"
    }

    private mutating func guideVisitor() {
        guard guide.ready else { status.instruction = "정면을 바라봐 주세요"; return }
        guide.cue = guide.missing.count <= 2 ? guide.missing.first : nil
        switch guide.cue {
        case .left: status.instruction = "왼쪽으로 조금만 더 돌려 주세요"
        case .right: status.instruction = "오른쪽으로 조금만 더 돌려 주세요"
        case .up: status.instruction = "화면을 보며 턱을 살짝 들어 주세요"
        case .down: status.instruction = "턱을 살짝 내려 주세요"
        case nil: status.instruction = "코끝으로 원을 그려 주세요"
        }
    }
}
