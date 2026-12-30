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
    // The first verified capture is scoped to this enrollment, never a
    // credential. Resuming requires a fresh, independent liveness check.
    private var enrollmentAnchor: Vector?
    private var advancedAt: Int64?
    private var repeatedSector = false
    private var presentation = PresentationCheck()
    private let tablet: Bool
    private var passive = TabletPresence()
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
        var resuming = false
    }
    var preparation: Preparation? {
        if tablet && !enrolling { return Preparation(percent:passive.percent,prompting:false) }
        if checkingPresence {
            if enrollmentAnchor != nil {
                return Preparation(percent:80 + guide.frontPercent/5,
                                   prompting:challenge != nil,resuming:true)
            }
            return Preparation(percent:enrolling ? progress*4/5 : progress, prompting:challenge != nil)
        }
        guard enrolling, !guide.ready else { return nil }
        return Preparation(percent:80 + guide.frontPercent/5,prompting:false)
    }

    init(enrolling: Bool, gallery: [[Vector]], tablet: Bool = false) {
        self.tablet = tablet
        self.enrolling = enrolling
        self.gallery = gallery
        self.status = TrialStatus(step:enrolling ? .register : .compare)
    }

    mutating func reset(_ instruction: String = "정면을 바라봐 주세요") {
        self = RGBSession(enrolling:enrolling,gallery:gallery,tablet:tablet)
        status.instruction = instruction
    }

    mutating func cameraRotated() {
        interrupt()
    }

    private mutating func interrupt(_ hint: String = "정면을 한 번 더 확인할게요") {
        guard enrolling, enrollmentAnchor != nil else { reset(hint); return }
        // Retain only accepted poses and their original identity. In particular,
        // do not carry over challenge timing, PAD votes or duplicate decisions.
        priorFace = nil
        subjectIndex = nil
        boxes.removeAll()
        validated = nil
        reference = nil
        baseline = nil
        front.removeAll()
        firstReading = nil
        lastGood = nil
        challenge = nil
        presentation = PresentationCheck()
        comparison = EnrollmentComparison()
        guide.marker = nil
        guide.cue = nil
        status.instruction = hint
    }

    // Apparent face size is a proxy, not a distance measurement. Prefer
    // independent agreement from the eye span, and abstain on contradictions.
    private static func eyeSpan(_ face: Face) -> Double? {
        guard face.marks.count >= 2 else { return nil }
        let a = face.marks[0], b = face.marks[1]
        let span = face.originalEyeSpan ?? hypot(a.x-b.x,a.y-b.y)
        return (0.20...0.65).contains(span/face.width) ? span : nil
    }

    // The pose detector can return the same people in a different order.
    // Only borrow angles for a unique match in both directions. A newly
    // detected person still participates in the foreground safety check.
    static func addingAngles(to people: [Face], from poses: [Face]) -> [Face] {
        var result = people
        for (j,source) in poses.enumerated() {
            guard let index = source.correspondingIndex(in:people),
                  people[index].correspondingIndex(in:poses) == j else {
                result.append(source)
                continue
            }
            if result[index].pitch == nil { result[index].pitch = source.pitch }
            if !result[index].yaw.isFinite { result[index].yaw = source.yaw }
        }
        return result
    }

    // Never promote an easier-to-match bystander. A tie or uncertain foreground
    // restarts the check instead of guessing from face order.
    static func foreground(_ faces: [Face]) -> Int? {
        guard !faces.isEmpty, faces.allSatisfy({
            $0.width.isFinite && $0.width > 0 && $0.center.x.isFinite && $0.center.y.isFinite &&
            ($0.height.map { $0.isFinite && $0 > 0 } ?? true)
        }),
              let i = faces.indices.max(by:{ faces[$0].width < faces[$1].width }) else { return nil }
        let primary = faces[i]
        for j in faces.indices where i != j {
            let other = faces[j]
            let ratio = primary.width/other.width
            guard hypot(primary.center.x-other.center.x,primary.center.y-other.center.y)
                    > (primary.width+other.width)*0.45 else { return nil }
            if let height = primary.height, let second = other.height, height <= second { return nil }
            if let eyes = eyeSpan(primary), let next = eyeSpan(other) {
                guard eyes > next*1.08,
                      ratio > 1.35 || (ratio > 1.20 && eyes > next*1.25 &&
                        (primary.height ?? 0) > (other.height ?? .infinity)*1.20) else { return nil }
            } else if ratio <= 1.35 { return nil }
        }
        return i
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, now: Int64,
                        assess: (Face,RgbFrame) throws -> Float,
                        assessCrop: ((Face,RgbFrame) throws -> Float)? = nil,
                        extract: ([Float]) throws -> Vector) throws -> LocalMatch? {
        guard !complete else { return nil }
        if let previous, now <= previous { interrupt(); return nil }
        if let lastGood, now-lastGood > 520 { interrupt() }
        if let validated, now-validated > (enrolling ? 18000 : 1900) { interrupt() }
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
            } else { interrupt("인증할 분만 한 걸음 앞으로 와 주세요") }
            return nil
        }
        subjectIndex = i
        var face = faces[i]
        if let prior = priorFace {
            let limit = min(prior.width,face.width)*(faces.count > 1 ? 0.24 : 0.30)
            guard abs(prior.width-face.width) < limit,
                  hypot(prior.center.x-face.center.x,prior.center.y-face.center.y) < limit else {
                interrupt(); return nil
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

        if tablet && !enrolling && !passive.due(now) { return nil }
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
        if let anchor = enrollmentAnchor, anchor.similarity(vector) < LocalMatch.reference {
            interrupt("처음 촬영한 분이 같은 방향으로 다시 시도해 주세요")
            return nil
        }
        if let reference, reference.similarity(vector) < LocalMatch.reference {
            interrupt()
            return nil
        }
        priorFace = face
        var captureAllowed = true
        if tablet {
            guard let assessCrop else { throw Retry("model") }
            let crop: Float
            do { crop = try assessCrop(face,rgb) }
            catch let failure as Retry where failure.reason == "center" {
                status.instruction = quality.hint("center")
                return nil
            }
            guard (0...1).contains(crop) else { throw Retry("model") }
            if !enrolling {
                if reference == nil { reference = vector }
                lastGood = now
                status.instruction = "얼굴을 확인하고 있습니다"
                do {
                    guard let verified = try passive.observe(face,vector:vector,at:now,
                                                             context:assess(face,rgb),crop:crop) else {
                        if passive.percent >= 90 { status.instruction = "카메라를 직접 바라봐 주세요" }
                        return nil
                    }
                    let result = LocalMatch.identify(verified,gallery:gallery)
                    complete = true
                    tint = result.reason == .match && result.index != nil ? .verified : .rejected
                    return result
                } catch { tint = .rejected; throw error }
            }
            // Enrollment retains the random turn, measured relief and per-view
            // context check. Require tight-crop evidence before accepting a view.
            // During the turn only, continue tracking the same face through
            // oblique views. No sample can be saved until both checks pass.
            captureAllowed = crop >= 0.80
            guard captureAllowed || (checkingPresence && challenge != nil && crop > 0.50) else {
                status.instruction = "카메라를 직접 바라봐 주세요"
                return nil
            }
        }
        if checkingPresence {
            // Use the detector's original angles. The fallback yaw above is
            // for pixel alignment only and is not independent pose evidence.
            guard let reading = RGBPresence.Reading(faces[i]) else {
                status.instruction = "눈과 입이 보이도록 해 주세요"
                return nil
            }
            if challenge == nil {
                if let hint = reading.restHint {
                    if !enrolling || firstReading.map({ now-$0 > 520 }) != false {
                        front.removeAll(); firstReading = nil; reference = nil
                        presentation = PresentationCheck()
                    }
                    status.instruction = tablet ? (RGBPresence.frontHint(pose) ?? "편하게 정면을 바라봐 주세요") : hint
                    return nil
                }
                if let first = front.first, !reading.pose.stable(since:first.pose) {
                    front.removeAll(); firstReading = nil; reference = nil
                    presentation = PresentationCheck()
                }
                _ = try presentation.observe(at:now,phase:.front) { try assess(face,rgb) }
                lastGood = now
                if reference == nil { reference = vector; firstReading = now }
                if front.count < 3 { front.append(reading) }
                status.instruction = "정면을 바라봐 주세요"
                guard front.count == 3, let firstReading, now-firstReading >= 110 else { return nil }
                guard front[1].expression.bridge != nil, front[1].pose.yaw != nil else {
                    interrupt("눈과 입이 보이도록 해 주세요")
                    return nil
                }
                challenge = RGBPresence(front:front[1],now:now,turnOnly:tablet)
                status.instruction = challenge?.message ?? "정면을 바라봐 주세요"
                return nil
            }
            guard let response = challenge?.observe(reading,at:now) else { return nil }
            switch response {
            case .restart: interrupt(); return nil
            case .waiting:
                let phase: PresentationCheck.Phase = challenge?.measuredTurn == true ? .turn : .action
                do { _ = try presentation.observe(at:now,phase:phase) { try assess(face,rgb) } }
                catch { tint = .rejected; throw error }
                lastGood = now
                status.instruction = challenge?.message ?? "정면을 바라봐 주세요"
                return nil
            case .passed:
                break
            }
        }
        guard captureAllowed else {
            status.instruction = "카메라를 직접 바라봐 주세요"
            return nil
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
            advancedAt = now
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
        guard let base = baseline else { interrupt(); return }
        let turn: HeadTurn?
        if guide.ready {
            let x = -(pose.offset-base.offset)/0.175, y = (pose.vertical-base.vertical)/0.075
            guide.follow(x:x,y:y)
            // Share the geometric tests with the depth camera, including
            // oblique nods. Never fabricate tilt or depth in an RGB session.
            let choices = guide.missing.filter {
                pose.coversRGB($0,from:base,continuing:guide.counts[$0] != nil)
            }
            turn = choices.first { ($0 == .up || $0 == .down) == (abs(y)>abs(x)) } ?? choices.first
            guard turn != nil else { guideVisitor(at:now); return }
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
            if let turn, !repeatedSector,
               take.canRecollect(after:vector,anchor:frontal.selected(),in:gallery) {
                retry(turn,at:now)
            } else {
                interrupt()
            }
            return
        }
        advancedAt = now
        if let turn {
            takes[turn] = take
            guide.counts[turn] = take.count
        } else {
            frontal = take
            if enrollmentAnchor == nil { enrollmentAnchor = vector }
            guide.front = take.count
        }
        guideVisitor(at:now)
        guard guide.ready, guide.missing.isEmpty, let front = frontal.selected() else { return }
        let views = [front] + RotationGuide.turns.compactMap { takes[$0]?.selected() }
        guard views.count == 5 else { throw Retry("inconsistent") }
        guard !LocalMatch.overlaps(views,gallery:gallery) else { throw Retry("similar") }
        guard LocalMatch.consistent(views) else {
            let weak = LocalMatch.unsupported(views)
            guard !repeatedSector, weak.count == 1, let i = weak.first, i > 0,
                  views.dropFirst().allSatisfy({ front.similarity($0) >= LocalMatch.reference })
            else { throw Retry("inconsistent") }
            retry(RotationGuide.turns[i-1],at:now)
            return
        }
        complete = true
        samples = views
        status.step = .registered
        status.instruction = "얼굴 촬영을 마쳤어요"
    }

    private mutating func retry(_ turn: HeadTurn, at now: Int64) {
        repeatedSector = true
        takes[turn] = nil
        guide.counts[turn] = nil
        guide.cue = turn
        guideVisitor(at:now)
    }

    private mutating func guideVisitor(at now: Int64) {
        status.percent = guide.percent
        status.progress = (guide.ready ? 1 : 0) + RotationGuide.turns.count-guide.missing.count
        guard guide.ready else { status.instruction = "정면을 바라봐 주세요"; return }
        if let cue = guide.cue, !guide.missing.contains(cue) { guide.cue = nil }
        if guide.cue == nil, guide.missing.count <= 2 || now-(advancedAt ?? now) >= 1300 {
            guide.cue = guide.missing.first
        }
        switch guide.cue {
        case .left: status.instruction = "왼쪽으로 조금만 더 돌려 주세요"
        case .right: status.instruction = "오른쪽으로 조금만 더 돌려 주세요"
        case .up: status.instruction = "화면을 보며 턱을 살짝 들어 주세요"
        case .down: status.instruction = "턱을 살짝 내려 주세요"
        case nil: status.instruction = "코끝으로 원을 그려 주세요"
        }
    }
}
