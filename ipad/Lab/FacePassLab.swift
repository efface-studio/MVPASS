import SwiftUI
import LocalAuthentication

@main
struct FacePassLab: App {
    var body: some Scene { WindowGroup { LabView() } }
}

struct LabView: View {
    @StateObject private var camera = TrialCamera()
    @StateObject private var manager = LocalOperator()
    @Environment(\.scenePhase) private var phase
    @State private var captured = UIScreen.main.isCaptured
    @State private var managing = false
    @State private var registering = false
    @State private var missing = false
    @State private var identity = ""
    @State private var challenge: LAContext?
    @State private var pending: TrialMember?
    @State private var consent = false
    private var state: TrialStatus { camera.status }
    private var scanning: Bool { camera.active && (!camera.ready || state.step == .register || state.step == .compare) }

    var body: some View {
        VStack(spacing: 16) {
            KioskHeader(status: "기기 저장", available: camera.loaded, admin: openManager)
                .disabled(scanning || !camera.loaded || camera.attendance != nil)
            if let attendance = camera.attendance {
                attendanceComplete(attendance.greeting, time: attendance.time)
            } else if !camera.active { welcome }
            else if !camera.ready { Spacer(); ProgressView("카메라를 준비하고 있습니다"); Spacer() }
            else if case .result(let result) = state.step { outcome(result) }
            else if state.step == .registered { saved }
            else { scanner }
        }
        .padding(.horizontal,22).padding(.vertical,14).frame(maxWidth: 630)
        .frame(maxWidth: .infinity,maxHeight: .infinity)
        .background(Color.white.ignoresSafeArea()).foregroundStyle(Palette.ink)
        .preferredColorScheme(.light).tint(Palette.blue)
        .overlay { protection }
        .onAppear { if phase == .active && !captured { load() } }
        .onChange(of: phase) { value in
            if value == .background { protect() }
            else if value == .active && !captured { load() }
        }
        .onChange(of: camera.active) { if !$0 { clearChallenge() } }
        .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
            captured = UIScreen.main.isCaptured
            if captured { protect() } else if phase == .active { load() }
        }
        .sheet(isPresented: $managing, onDismiss: {
            manager.close()
            camera.hideDirectory()
            if let person = pending, phase == .active, !captured {
                camera.finish()
                camera.begin(member: person)
            }
            pending = nil
        }) {
            ManagerView(camera: camera, manager: manager, pending: $pending, startRegistration: registering)
                .overlay { protection }
        }
        .alert("아직 등록된 사용자가 없습니다",isPresented: $missing) {
            Button("닫기",role: .cancel) {}
            Button("사용자 등록") { openRegistration() }
        } message: {
            Text("먼저 이 기기에 얼굴을 등록해 주세요. 임시 등록은 앱을 전환하거나 5분이 지나면 지워집니다.")
        }
        .alert("얼굴로 출석할까요?",isPresented: $consent) {
            Button("취소",role: .cancel) {}
            Button("동의하고 출석 시작") {
                guard phase == .active, !captured else { return }
                clearChallenge()
                camera.finish()
                camera.begin()
            }
        } message: {
            Text("이 기기에 등록된 얼굴과 비교한 뒤 촬영한 사진과 비교용 특징값은 보관하지 않습니다. 동의하지 않아도 담당자에게 출석을 요청할 수 있습니다.")
        }
    }

    @ViewBuilder private var protection: some View {
        if phase != .active || captured {
            Color.white.ignoresSafeArea().overlay {
                if captured { Text("화면 녹화와 미러링을 종료해 주세요.") }
            }
        }
    }

    private func openRegistration() {
        openManager()
        registering = true
    }

    private func beginAttendance() {
        if camera.count == 0 { missing = true } else { consent = true }
    }

    private func openManager() {
        registering = false
        guard !scanning, camera.loaded else { return }
        clearChallenge()
        manager.refresh()
        managing = true
    }

    private func load() {
        camera.load()
        manager.refresh()
    }

    private func protect() {
        clearChallenge()
        pending = nil
        consent = false
        missing = false
        managing = false
        manager.close()
        camera.closeForPrivacy()
    }

    @ViewBuilder private var welcome: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .lastTextBaseline) {
                Text("출석 체크").font(.largeTitle.bold()).tracking(-1)
                Spacer()
                TimelineView(.periodic(from: .now,by: 1)) { t in
                    Text(t.date,format: .dateTime.hour().minute()).font(.headline.monospacedDigit())
                }.foregroundStyle(Palette.muted)
            }.padding(.top,8)
            Spacer(minLength: 14)
            // A single quiet registration mark stays legible at kiosk viewing distance.
            ZStack {
                Circle().fill(Palette.paper)
                Circle().stroke(Palette.line,lineWidth: 1).padding(19)
                Circle().trim(from: 0.07,to: 0.39).stroke(Palette.blue, style: .init(lineWidth: 3,lineCap: .round))
                    .rotationEffect(.degrees(-128)).padding(19)
                Image(systemName: "person.crop.circle.viewfinder")
                    .resizable().scaledToFit().foregroundStyle(Palette.blue).padding(60)
            }.frame(maxWidth: 258,maxHeight: 258).aspectRatio(1,contentMode: .fit)
                .frame(maxWidth: .infinity).accessibilityHidden(true)
            Spacer(minLength: 16)
            VStack(alignment: .leading,spacing: 10) {
                Text(camera.count == 0 ? "처음 방문하셨나요?" : "얼굴로 출석해 주세요")
                    .font(.title2.bold()).tracking(-0.5)
                Text(camera.count == 0
                     ? "아래 사용자 등록을 마친 뒤 출석할 수 있습니다."
                     : "얼굴을 비교한 뒤 담당자가 본인을 확인하면\n이 기기에 출석이 기록됩니다.")
                    .font(.body).lineSpacing(4).foregroundStyle(Palette.muted).fixedSize(horizontal: false,vertical: true)
                if let error = camera.error { Text(error).font(.subheadline).foregroundStyle(Palette.warning) }
                if let notice = camera.notice {
                    Label(notice,systemImage: "checkmark.circle.fill").font(.subheadline).foregroundStyle(Palette.green)
                }
            }
        }
        if !camera.loaded && camera.error != nil {
            Button("다시 연결") { camera.load() }.buttonStyle(MainAction())
        }
        Button(action: beginAttendance) {
            Label("출석하기",systemImage: "person.crop.circle.badge.checkmark")
        }.buttonStyle(MainAction()).disabled(!camera.loaded)
        HStack(spacing: 0) {
            Button(action: openRegistration) {
                Label("사용자 등록",systemImage: "person.badge.plus").frame(maxWidth: .infinity,minHeight: 46)
            }
            Divider().frame(height: 18)
            Button(action: openManager) {
                Label("출석 관리",systemImage: "list.bullet.clipboard").frame(maxWidth: .infinity,minHeight: 46)
            }
        }.font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted).disabled(!camera.loaded)
    }

    @ViewBuilder private func attendanceComplete(_ greeting: String, time: Date) -> some View {
        Spacer()
        Image(systemName: "checkmark.circle.fill").font(.system(size: 84)).foregroundStyle(Palette.green)
            .accessibilityHidden(true)
        Text("출석 완료").font(.headline).foregroundStyle(Palette.green)
        Text(greeting).font(.title.bold()).tracking(-0.7).multilineTextAlignment(.center)
            .minimumScaleFactor(0.72).lineLimit(4).privacySensitive()
        Text(time,format: .dateTime.month().day().hour().minute().second())
            .font(.title3.monospacedDigit()).foregroundStyle(Palette.muted)
        Spacer()
        Button("다음 사람 출석") { camera.finish(); beginAttendance() }.buttonStyle(MainAction())
        Button("처음으로") { camera.finish() }.frame(minHeight: 44)
    }

    @ViewBuilder private var scanner: some View {
        HStack {
            Text(state.step == .compare ? "출석 확인" : "얼굴 등록").font(.title.bold()).tracking(-0.6)
            Spacer()
            Text("\(min(3,state.progress+1)) / 3").font(.headline.monospacedDigit()).foregroundStyle(Palette.muted)
        }
        CameraWindow(session: camera.session,active: true,highlight: state.holding)
        CaptureMeters(titles: state.steps,values: state.percentages)
        VStack(spacing: 7) {
            Text(state.instruction).font(.title3.bold()).tracking(-0.45).multilineTextAlignment(.center)
                .foregroundStyle(state.holding ? Palette.green : Palette.ink)
                .onChange(of: state.instruction) { text in UIAccessibility.post(notification: .announcement,argument: text) }
            if state.progress > 0 && !state.frontalOnly && !state.holding {
                ProgressView(value: Double(state.movement),total: 100).frame(maxWidth: 160).tint(Palette.blue)
                    .accessibilityLabel("얼굴 방향")
            } else {
                Text(state.frontalOnly ? "정면을 세 번 확인합니다" : "눈, 코, 입이 모두 보이게 해 주세요")
                    .font(.subheadline).foregroundStyle(Palette.muted)
            }
        }.frame(minHeight: 62)
        HStack {
            Button("취소") { camera.finish() }.frame(minWidth: 48,minHeight: 44).foregroundStyle(Palette.muted)
            Spacer()
            if !state.frontalOnly {
                Button("정면으로 다시 시작") { camera.frontOnly() }.font(.subheadline.weight(.semibold)).frame(minHeight: 44)
            }
        }
    }

    @ViewBuilder private var saved: some View {
        Spacer()
        Image(systemName: "checkmark.circle.fill").font(.system(size: 80)).foregroundStyle(Palette.green)
        Text("얼굴 등록 완료").font(.title.bold())
        Text("이 기기에 등록했습니다.").foregroundStyle(Palette.muted)
        Spacer()
        CaptureMeters(titles: state.steps,values: state.percentages)
        Button("지금 출석하기",action: beginAttendance).buttonStyle(MainAction())
        Button("다른 사용자 등록",action: openRegistration).frame(minHeight: 44)
        Button("처음으로") { camera.finish() }.foregroundStyle(Palette.muted).frame(minHeight: 44)
    }

    @ViewBuilder private func outcome(_ result: TrialResult) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: "person.text.rectangle").font(.system(size: 48, weight: .light)).foregroundStyle(Palette.blue)
                Text("출석 확인 대기").font(.title.bold()).tracking(-0.65)
                Text("담당자에게 이 화면을 보여 주세요. 이름과 소속을 확인하면 출석이 완료됩니다.")
                    .font(.body).foregroundStyle(Palette.muted).lineSpacing(4)
                Divider()
                LabeledContent("비교 시간",value: "\(result.milliseconds) ms")
                DisclosureGroup("비교 정보") {
                    VStack(spacing: 12) {
                        LabeledContent("코사인 유사도",value: String(format: "%.3f", result.score ?? 0))
                        if let next = result.second { LabeledContent("다음 후보",value: String(format: "%.3f",next)) }
                        Text("미등록자도 가장 가까운 후보가 나옵니다. 유사도는 정확도나 확률을 의미하지 않습니다. 위조 방지와 동일인 기준은 검증 중입니다.")
                            .foregroundStyle(Palette.muted).frame(maxWidth: .infinity,alignment: .leading)
                    }.font(.subheadline).padding(.top,12)
                }
                Divider()
                Button { verifyDevice() } label: { Label("기기 소유자 Face ID 확인",systemImage: "faceid").frame(minHeight: 44) }
                    .disabled(challenge != nil)
                Text(identity.isEmpty ? "Apple 기기 소유자 확인은 출석과 별개입니다." : identity)
                    .font(.subheadline).foregroundStyle(Palette.muted)
            }.padding(.vertical,20).frame(maxWidth: .infinity,alignment: .leading)
        }
        Button("담당자 출석 확인", action: openManager).buttonStyle(MainAction())
        HStack {
            Button("처음으로") { camera.finish() }.foregroundStyle(Palette.muted)
            Spacer()
            Button("다시 인식하기") { consent = true }
        }.frame(minHeight: 44)
    }

    private func verifyDevice() {
        let auth = LAContext()
        auth.localizedFallbackTitle = ""
        guard auth.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,error: nil),
              auth.biometryType == .faceID else { identity = "Face ID 설정을 확인해 주세요."; return }
        challenge = auth
        auth.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,
                            localizedReason: "이 기기의 소유자를 별도로 확인합니다.") { valid,_ in
            DispatchQueue.main.async {
                guard challenge === auth else { return }
                identity = valid ? "기기 소유자를 확인했습니다." : "기기 소유자를 확인하지 못했습니다."
                challenge = nil
            }
        }
    }

    private func clearChallenge() {
        challenge?.invalidate()
        challenge = nil
        identity = ""
    }
}
