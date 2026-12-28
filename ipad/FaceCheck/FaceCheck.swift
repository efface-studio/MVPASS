import AVFoundation
import SwiftUI

// The shared camera uses monotonic milliseconds for capture intervals.
func uptime() -> Int64 { Int64(ProcessInfo.processInfo.systemUptime * 1000) }
func epoch() -> Int64 { Int64(Date().timeIntervalSince1970) }
enum Palette {
    static let blue = Color(red:0.35,green:0.25,blue:0.82)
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
    @State private var started: Int64?
    @State private var frontAt: Int64?
    @State private var matched = false
    @State private var requesting = false
    @State private var pendingCapture: Bool?
    @State private var expiry: Task<Void,Never>?
    @State private var request = UUID()
    @State private var recorded = UIScreen.main.isCaptured

    var body: some View {
        VStack(spacing:12) {
            HStack {
                Image(systemName:"viewfinder").foregroundStyle(Palette.blue)
                Text("얼굴인식 테스트").font(.headline)
                Spacer()
                if camera != nil || !reference.isEmpty || result != nil {
                    Button("종료",action:clear).frame(minWidth:50,minHeight:44)
                }
            }.frame(minHeight:44)
            if recorded {
                Spacer()
                Text("화면 녹화나 미러링을 종료한 뒤 다시 시도해 주세요.")
                    .multilineTextAlignment(.center)
                Spacer()
            } else if let camera {
                CheckCapture(camera:camera,enrolling:reference.isEmpty) { ready in
                    frontAt = ready ? uptime() : nil
                }
                Button("촬영 중단") { stop(camera) }.frame(minWidth:130,minHeight:50)
            } else {
                startScreen
            }
        }
        .padding(.horizontal,22).padding(.bottom,12)
        .frame(maxWidth:720,maxHeight:.infinity)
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
                    Image(systemName:reference.isEmpty ? "faceid" : matched ? "checkmark.circle.fill" : "person.crop.circle.badge.checkmark")
                        .font(.system(size:60,weight:.medium))
                        .foregroundStyle(matched ? Color.green : Palette.blue)
                        .accessibilityHidden(true)
                    Text(result ?? "한 바퀴 가볍게\n얼굴을 움직여 보세요")
                        .font(.largeTitle.bold()).fixedSize(horizontal:false,vertical:true)
                    if let timing {
                        Text(timing).font(.headline.monospacedDigit()).foregroundStyle(Palette.blue)
                            .fixedSize(horizontal:false,vertical:true).lineSpacing(3)
                    }
                    Text(reference.isEmpty
                         ? "정면을 잠깐 보고 고개를 작게 돌리세요. 흰 눈금이 남은 방향만 다시 움직이면 돼요. 여러 명이면 카메라에 가장 가까운 분이 대상이에요."
                         : "안경을 쓰거나 벗고, 거리를 바꿔서 비교해 보세요. 다음 비교에는 방금 촬영한 얼굴만 사용해요.")
                        .font(.body).foregroundStyle(.secondary).lineSpacing(4)
                    Spacer(minLength:20)
                    Label("이 기기에서만 테스트",systemImage:"lock")
                        .font(.subheadline.bold())
                    Text("회원 가입이나 출석 기록을 남기지 않아요. 촬영한 사진은 저장하지 않으며, 비교용 얼굴 정보는 종료하거나 앱을 벗어나면 지워져요. 2분 동안 사용하지 않아도 지워져요.")
                        .font(.callout).foregroundStyle(.secondary)
                        .fixedSize(horizontal:false,vertical:true)
                    Button { begin(comparing:!reference.isEmpty) } label: {
                        Text(reference.isEmpty ? (result == nil ? "테스트 시작" : "다시 촬영") : "같은 사람인지 비교")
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
        started = nil
        frontAt = nil
        matched = false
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
        result = nil
        timing = nil
        matched = false
        let started = uptime()
        self.started = started
        frontAt = nil
        active.start(templates:comparing ? [reference] : nil) { [weak active] outcome in
            guard request == id, scene == .active, !recorded else { return }
            let ended = uptime()
            let elapsed = Double(ended-started)/1000
            camera = nil
            switch outcome {
            case .success(.enrollment(let views)) where !comparing && views.count == 5 && LocalMatch.consistent(views):
                reference = views
                result = "촬영을 마쳤어요"
                timing = String(format:"촬영 시작부터 %.1f초",elapsed)
                if let t = active?.completedTiming, let front = t.frontal, let captured = t.captured {
                    timing = String(format:"전체 %.1f초 · 정면까지 %.1f초 · 회전 %.1f초",
                                    elapsed,Double(front-started)/1000,Double(captured-front)/1000)
                }
            case .success(.matched(0)) where comparing:
                matched = true
                result = "같은 사람으로 확인했어요"
                timing = String(format:"비교 시작부터 %.1f초",elapsed)
            case .failure(let error):
                timing = report(from:started,until:ended,guide:comparing ? nil : active?.guide)
                switch (error as? Retry)?.reason {
                case "depth": result = "TrueDepth 카메라를 확인해 주세요"
                case "unattended": clear(); return
                case "timeout": result = "시간이 지났어요. 다시 비교해 주세요"
                case "unknown","ambiguous": result = "같은 사람인지 확인하지 못했어요"
                case "heat": result = "기기가 식은 후 다시 시도해 주세요"
                default: result = "촬영을 다시 시도해 주세요"
                }
            default: result = "얼굴을 다시 확인해 주세요"
            }
            expireWhenIdle()
        }
    }
}

private struct CheckCapture: View {
    @ObservedObject var camera: PilotCamera
    let enrolling: Bool
    let readyChanged: (Bool) -> Void

    var body: some View {
        GeometryReader { frame in
            let wide = frame.size.width > frame.size.height
            let layout = wide ? AnyLayout(HStackLayout(spacing:18)) : AnyLayout(VStackLayout(spacing:14))
            layout {
                if camera.live {
                    Feed(session:camera.session,fullFrame:true)
                        .aspectRatio(camera.captureSize.map { $0.width / $0.height } ?? (wide ? 4.0/3 : 3.0/4),contentMode:.fit)
                        .background(.black)
                        .overlay {
                            if enrolling && camera.captureSize != nil { RotationOverlay(guide:camera.guide) }
                        }
                        .clipShape(RoundedRectangle(cornerRadius:22))
                        .frame(maxWidth:.infinity,maxHeight:.infinity)
                } else {
                    RoundedRectangle(cornerRadius:22).fill(Color.secondary.opacity(0.1))
                }
                VStack(spacing:8) {
                    if enrolling && !camera.guide.ready {
                        Text("정면 확인  \(camera.guide.front)/\(TrialTake.requiredSamples)")
                            .font(.headline.monospacedDigit()).foregroundStyle(Palette.blue)
                    }
                    Text(camera.live ? camera.status.instruction : "카메라 준비 중")
                        .font(.title3.bold()).fixedSize(horizontal:false,vertical:true)
                    if let cm = camera.guide.distanceCM {
                        Text("카메라까지 약 \(cm) cm").font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(.center)
                .frame(width:wide ? max(170,frame.size.width*0.39) : nil)
                .frame(minHeight:85)
            }
            .frame(width:frame.size.width,height:frame.size.height)
        }
        .onChange(of:camera.guide.ready,perform:readyChanged)
    }
}
