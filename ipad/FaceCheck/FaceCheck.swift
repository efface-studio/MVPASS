import AVFoundation
import SwiftUI

// The shared camera uses monotonic milliseconds for capture intervals.
func uptime() -> Int64 { Int64(ProcessInfo.processInfo.systemUptime * 1000) }
func epoch() -> Int64 { Int64(Date().timeIntervalSince1970) }
enum Palette {
    static let blue = Color(red:0.35,green:0.25,blue:0.82)
}

// FaceCheck only. Keep aggregate measurements in memory for this run.
// Never retain image buffers, coordinates, landmarks or embeddings here.
struct CaptureReading: Equatable {
    var count: Int
    var width, distance, yaw, pitch, landmarks: Int?
    var depth: DepthEvidence?
    var score, fps: Double?
    var issue: String?
    var probes = 0

    init(_ subject: ForegroundFace? = nil, count: Int = 0) {
        self.count = count
        guard let subject else { return }
        func rounded(_ value: Double) -> Int? { Int(exactly:value.rounded()) }
        width = rounded(subject.face.width)
        distance = subject.distance.flatMap { rounded($0*100) }
        yaw = rounded(subject.face.yaw)
        pitch = subject.face.pitch.flatMap(rounded)
        landmarks = subject.face.marks.count
    }

    var relief: String {
        switch depth {
        case .relief: return "입체 확인"
        case .subtle: return "굴곡 약함"
        case .uncertain: return "판정 보류"
        case .tooSmall: return "영역 작음"
        case .sparse: return "표본 부족"
        case .flat: return "평면"
        case .format: return "형식 오류"
        case nil: return "—"
        }
    }

    var reason: String? {
        guard let issue else { return nil }
        let descriptions = ["blur":"선명도 부족","landmarks":"특징점 부족","light":"밝기 부적합",
                            "motion":"얼굴 위치 변화","multiple":"대상 선택 보류","absent":"얼굴 미검출",
                            "closer":"얼굴 크기 부족","farther":"얼굴이 너무 가까움","plane":"평면 감지",
                            "depth":"깊이 판정 보류","format":"깊이 형식 오류","clock":"프레임 순서 오류"]
        return descriptions[issue] ?? issue
    }
}

struct CaptureReadout: View {
    @ObservedObject var camera: PilotCamera
    let enrolling: Bool
    private var sample: CaptureReading { camera.reading }
    private func unit(_ value: Int?, _ suffix: String) -> String {
        value.map { String($0)+suffix } ?? "—"
    }
    private var samples: String {
        guard enrolling else { return "비교 표본  \(sample.probes)/3" }
        let guide = camera.guide
        let total = TrialTake.requiredSamples
        let turns: [(HeadTurn,String)] = [(.left,"좌"),(.right,"우"),(.up,"상"),(.down,"하")]
        return (["정면 \(guide.front)/\(total)"] + turns.map {
            "\($1) \(guide.counts[$0,default:0])/\(total)"
        }).joined(separator:"   ")
    }

    private func metric(_ label: String, _ value: String) -> some View {
        VStack(alignment:.leading,spacing:2) {
            Text(label).font(.caption2).foregroundStyle(.white.opacity(0.66))
            Text(value).font(.subheadline.weight(.semibold))
        }.frame(maxWidth:.infinity,alignment:.leading)
        .accessibilityElement(children:.combine)
    }

    var body: some View {
        let resolution = camera.captureSize.map { "\(Int($0.width))×\(Int($0.height))" } ?? "—"
        let reason = sample.reason ?? camera.status.captureCheck
        VStack(alignment:.leading,spacing:8) {
            HStack {
                Text("TrueDepth  " + resolution)
                Spacer()
                Text(sample.fps.map { String(format:"분석 %.1f fps",$0) } ?? "분석 — fps")
            }.foregroundStyle(.white.opacity(0.78))
            HStack(spacing:4) {
                metric("얼굴 폭",unit(sample.width," px"))
                metric("거리",unit(sample.distance," cm"))
                metric("좌우",unit(sample.yaw,"°"))
                metric("상하",unit(sample.pitch,"°"))
            }
            HStack(spacing:4) {
                metric("검출","\(sample.count)명")
                metric("특징점",unit(sample.landmarks,"/5"))
                metric("깊이",sample.relief)
                metric("화질 점수",sample.score.map { String(format:"%.3f",$0) } ?? "—")
            }
            Divider().overlay(Color.white.opacity(0.18))
            Text(samples).foregroundStyle(RotationOverlay.accepted)
            Text(reason ?? (sample.count == 0 ? "카메라 입력 대기" : "표본 확인 중"))
                .foregroundStyle(reason == nil ? Color.white : .orange)
                .lineLimit(2,reservesSpace:true)
        }
        .font(.caption.weight(.medium)).monospacedDigit()
        .lineLimit(1).minimumScaleFactor(0.65)
        .padding(12).background(.white.opacity(0.075),in:RoundedRectangle(cornerRadius:16))
        .accessibilityElement(children:.contain)
    }
}

struct CaptureSummary {
    private var frames = 0, detected = 0, selected = 0, scored = 0
    private var low = Int.max, high = 0
    private var quality = 0.0
    private var issues: [String:Int] = [:]

    mutating func observe(_ reading: CaptureReading) {
        frames += 1
        if reading.count > 0 { detected += 1 }
        if let width = reading.width {
            selected += 1
            low = min(low,width)
            high = max(high,width)
        }
        if let score = reading.score { scored += 1; quality += score }
        if let reason = reading.reason { issues[reason,default:0] += 1 }
    }

    var report: String? {
        guard frames > 0 else { return nil }
        var lines = ["분석 \(frames) · 얼굴 검출 \(detected) · 대상 선택 \(selected) 프레임"]
        if selected > 0 { lines.append("얼굴 폭 \(low)–\(high) px") }
        if scored > 0 {
            lines.append(String(format:"화질 점수 평균 %.3f · %d회 측정",quality/Double(scored),scored))
        }
        for (message,count) in issues.sorted(by:{ $0.value > $1.value }).prefix(3) {
            lines.append("\(message) · \(count) 프레임")
        }
        return lines.joined(separator:"\n")
    }
}

@main
struct FaceCheck: App {
    var body: some Scene {
        WindowGroup { CheckView().tint(Palette.blue) }
    }
}

private struct CheckView: View {
    @Environment(\.scenePhase) private var scene
    @State private var camera: PilotCamera?
    @State private var reference: [Vector] = []
    @State private var result: String?
    @State private var timing: String?
    @State private var diagnostics: String?
    @State private var started: Int64?
    @State private var frontAt: Int64?
    @State private var matched = false
    @State private var rejected = false
    @State private var requesting = false
    @State private var pendingCapture: Bool?
    @State private var expiry: Task<Void,Never>?
    @State private var request = UUID()
    @State private var recorded = UIScreen.main.isCaptured

    var body: some View {
        Group {
            if let camera, !recorded {
                FaceCaptureView(camera:camera,enrolling:reference.isEmpty,
                                title:reference.isEmpty ? "얼굴 등록 테스트":"얼굴 비교 테스트",
                                exitTitle:"종료",close:clear,stop:{ stop(camera) })
                    .onReceive(camera.$guide.map(\.ready).removeDuplicates()) { ready in
                        if ready && frontAt == nil { frontAt = uptime() }
                        if !ready && frontAt != nil { frontAt = nil }
                    }
            } else {
                VStack(spacing:12) {
                    HStack {
                        Image(systemName:"viewfinder").foregroundStyle(Palette.blue)
                        Text("얼굴인식 테스트").font(.headline)
                        Spacer()
                        if !reference.isEmpty || result != nil {
                            Button("종료",action:clear).frame(minWidth:50,minHeight:44)
                        }
                    }.frame(minHeight:44)
                    if recorded {
                        Spacer()
                        Text("화면 녹화나 미러링을 종료한 뒤 다시 시도해 주세요.")
                            .multilineTextAlignment(.center)
                        Spacer()
                    } else {
                        startScreen
                    }
                }
                .padding(.horizontal,22).padding(.bottom,12)
                .frame(maxWidth:720,maxHeight:.infinity)
            }
        }
        .privacySensitive()
        .opacity(scene == .active ? 1 : 0)
        .onChange(of:scene) { phase in
            if phase == .background || (phase == .inactive && !requesting) { clear() }
            if phase == .active { startIfReady() }
        }
        .onReceive(NotificationCenter.default.publisher(for:UIScreen.capturedDidChangeNotification)) { _ in
            recorded = UIScreen.main.isCaptured
            if recorded { clear() }
        }
        .onDisappear(perform:clear)
    }

    private var startScreen: some View {
        GeometryReader { frame in
            ScrollView {
                VStack(alignment:.leading,spacing:16) {
                    Spacer(minLength:4)
                    Image(systemName:rejected ? "xmark.circle.fill" : reference.isEmpty ? "faceid" : matched ? "checkmark.circle.fill" : "person.crop.circle.badge.checkmark")
                        .font(.system(size:60,weight:.medium))
                        .foregroundStyle(rejected ? Color.red : matched ? Color.green : Palette.blue)
                        .accessibilityHidden(true)
                    Text(result ?? "한 바퀴 가볍게\n얼굴을 움직여 보세요")
                        .font(.largeTitle.bold()).fixedSize(horizontal:false,vertical:true)
                    if let timing {
                        Text(timing).font(.headline.monospacedDigit()).foregroundStyle(Palette.blue)
                            .fixedSize(horizontal:false,vertical:true).lineSpacing(3)
                    }
                    if let diagnostics {
                        Text(diagnostics).font(.subheadline.monospacedDigit())
                            .fixedSize(horizontal:false,vertical:true).lineSpacing(4)
                    }
                    Text(reference.isEmpty
                         ? "정면을 잠깐 보고 고개를 작게 돌리세요. 흰 선이 남은 방향만 다시 움직이면 돼요. 여러 명이면 카메라에 가장 가까운 분이 대상이에요."
                         : "안경을 쓰거나 벗고, 거리를 바꿔서 비교해 보세요. 다음 비교에는 방금 촬영한 얼굴만 사용해요.")
                        .font(.body).foregroundStyle(.secondary).lineSpacing(4)
                    Spacer(minLength:20)
                    Label("이 기기에서만 테스트",systemImage:"lock")
                        .font(.subheadline.bold())
                    Text("회원 가입이나 출석 기록을 남기지 않아요. 촬영한 사진은 저장하지 않으며, 비교용 얼굴 정보는 종료하거나 앱을 벗어나면 지워져요. 2분 동안 사용하지 않아도 지워져요.")
                        .font(.callout).foregroundStyle(.secondary)
                        .fixedSize(horizontal:false,vertical:true)
                    Button { begin(comparing:!reference.isEmpty) } label: {
                        Text(rejected ? "다시하기" : reference.isEmpty ? (result == nil ? "테스트 시작" : "다시 촬영") : "같은 사람인지 비교")
                            .font(.headline).frame(maxWidth:.infinity,minHeight:40)
                    }
                    .buttonStyle(.borderedProminent).controlSize(.large)
                    .disabled(requesting)
                    if !reference.isEmpty {
                        Button("처음부터 다시 촬영") { begin(comparing:false) }
                            .frame(maxWidth:.infinity,minHeight:48).disabled(requesting)
                    }
                }.frame(minHeight:frame.size.height,alignment:.leading)
            }.scrollIndicators(.hidden)
        }
    }

    private func clear() {
        request = UUID()
        expiry?.cancel()
        expiry = nil
        camera?.cancel()
        camera = nil
        reference.removeAll()
        requesting = false
        pendingCapture = nil
        result = nil
        timing = nil
        diagnostics = nil
        started = nil
        frontAt = nil
        matched = false
        rejected = false
    }

    private func expireWhenIdle() {
        expiry?.cancel()
        guard !reference.isEmpty || result != nil else { return }
        expiry = Task { @MainActor in
            do { try await Task.sleep(nanoseconds:120_000_000_000) } catch { return }
            if !Task.isCancelled, camera == nil { clear() }
        }
    }

    private func stop(_ active: PilotCamera) {
        request = UUID()
        result = reference.isEmpty ? "촬영을 멈췄어요" : "비교를 멈췄어요"
        if let started {
            timing = report(from:started,until:uptime(),guide:reference.isEmpty ? active.guide : nil)
        }
        diagnostics = active.summary.report
        active.cancel()
        camera = nil
        expireWhenIdle()
    }

    private func report(from start: Int64, until end: Int64, guide: RotationGuide?) -> String {
        var lines = [String(format:"시작부터 %.1f초",Double(end-start)/1000)]
        if let guide {
            if let frontAt, guide.ready {
                lines.append(String(format:"정면까지 %.1f초",Double(frontAt-start)/1000))
            } else if !guide.ready {
                lines.append("정면 확인  \(guide.front)/\(TrialTake.requiredSamples)")
            }
            if guide.ready, !guide.missing.isEmpty {
                let names: [HeadTurn:String] = [.up:"위",.down:"아래",.left:"왼쪽",.right:"오른쪽"]
                let remaining = guide.missing.map {
                    "\(names[$0] ?? $0.rawValue) \(guide.counts[$0,default:0])/\(TrialTake.requiredSamples)"
                }
                lines.append("방향별 진행  " + remaining.joined(separator:" · "))
            }
        }
        return lines.joined(separator:"\n")
    }

    private func begin(comparing: Bool) {
        guard !requesting, camera == nil, !recorded, scene == .active else { return }
        if !comparing { clear() }
        expiry?.cancel()
        let id = UUID()
        request = id
        requesting = true
        Task { @MainActor in
            let allowed = await AVCaptureDevice.requestAccess(for:.video)
            guard request == id else { return }
            guard allowed, !recorded else {
                if !recorded { FaceSound.unavailable.play() }
                clear()
                result = "설정에서 카메라 접근을 허용해 주세요"
                return
            }
            // The permission sheet can finish just before the scene is
            // active. Only resume this explicit tap, never a backgrounded one.
            pendingCapture = comparing
            startIfReady()
        }
    }

    private func startIfReady() {
        guard requesting, let comparing = pendingCapture, scene == .active,
              !recorded, camera == nil else { return }
        pendingCapture = nil
        requesting = false
        capture(comparing:comparing,id:request)
    }

    private func capture(comparing: Bool, id: UUID) {
        let active = PilotCamera()
        camera = active
        diagnostics = nil
        result = nil
        timing = nil
        matched = false
        rejected = false
        let started = uptime()
        self.started = started
        frontAt = nil
        active.start(templates:comparing ? [reference] : nil) { [weak active] outcome in
            guard request == id, scene == .active, !recorded else { return }
            let ended = uptime()
            let elapsed = Double(ended-started)/1000
            diagnostics = active?.summary.report
            if active?.feedback != nil {
                DispatchQueue.main.asyncAfter(deadline:.now()+FaceFeedback.duration) {
                    if request == id { camera = nil }
                }
            } else { camera = nil }
            switch outcome {
            case .success(.enrollment(let views)) where !comparing && views.count == 5 && LocalMatch.consistent(views):
                FaceSound.saved.play()
                reference = views
                result = "촬영을 마쳤어요"
                timing = String(format:"촬영 시작부터 %.1f초",elapsed)
                if let t = active?.completedTiming, let front = t.frontal, let captured = t.captured {
                    timing = String(format:"전체 %.1f초 · 정면까지 %.1f초 · 회전 %.1f초",
                                    elapsed,Double(front-started)/1000,Double(captured-front)/1000)
                }
            case .success(.matched(0)) where comparing:
                FaceSound.confirmed.play()
                matched = true
                result = "인증됨"
                timing = String(format:"비교 시작부터 %.1f초",elapsed)
            case .failure(let error):
                FaceSound.failure((error as? Retry)?.reason,enrolling:!comparing).play()
                rejected = comparing
                timing = report(from:started,until:ended,guide:comparing ? nil : active?.guide)
                switch (error as? Retry)?.reason {
                case "depth": result = "TrueDepth 카메라를 확인해 주세요"
                case "unattended": clear(); return
                case "timeout": result = "시간이 지났어요. 다시 비교해 주세요"
                case "unknown","ambiguous": result = "같은 사람인지 확인하지 못했어요"
                case "heat": result = "기기가 식은 후 다시 시도해 주세요"
                default: result = "촬영을 다시 시도해 주세요"
                }
            default:
                FaceSound.failure(nil,enrolling:!comparing).play()
                result = "얼굴을 다시 확인해 주세요"
            }
            expireWhenIdle()
        }
    }
}
