import SwiftUI
import LocalAuthentication

@main
struct FacePassLab: App {
    var body: some Scene { WindowGroup { LabView() } }
}

private let mint = Color(red: 0.43, green: 0.94, blue: 0.81)
private let navy = Color(red: 0.047, green: 0.137, blue: 0.196)

private struct Primary: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).frame(maxWidth: .infinity, minHeight: 54)
            .background(mint, in: RoundedRectangle(cornerRadius: 15))
            .foregroundStyle(navy).opacity(configuration.isPressed ? 0.75 : 1)
    }
}

struct LabView: View {
    @StateObject private var camera = TrialCamera()
    @Environment(\.scenePhase) private var phase
    @State private var captured = UIScreen.main.isCaptured
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var identity = ""
    @State private var challenge: LAContext?
    @State private var consent = false
    private var state: TrialStatus { camera.status }

    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Image(systemName: "viewfinder").foregroundStyle(mint)
                Text("FacePass").fontWeight(.bold)
                Text("LAB  0.1.2").font(.caption.bold()).foregroundStyle(mint)
                Spacer()
                TimelineView(.periodic(from: .now, by: 1)) { t in
                    Text(t.date, format: .dateTime.hour().minute()).monospacedDigit()
                }.font(.subheadline)
            }.font(.title2)
            if !camera.active { welcome }
            else if !camera.ready { Spacer(); ProgressView("카메라 준비 중"); Spacer() }
            else if case .result(let result) = state.step { outcome(result) }
            else { scanner }
            if camera.active {
                Button("종료하고 모두 지우기") { reset() }
                    .font(.subheadline.weight(.medium)).foregroundStyle(.white).frame(minHeight: 44)
            }
            Text("기기 안에서만 처리 · 출입 승인 차단").font(.caption).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 22).padding(.vertical, 14).frame(maxWidth: 640)
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(navy.ignoresSafeArea())
        .preferredColorScheme(.dark).tint(mint)
        .overlay {
            if phase != .active || captured {
                navy.ignoresSafeArea().overlay {
                    if captured { Text("화면 녹화와 미러링을 종료해 주세요.") }
                }
            }
        }
        .onChange(of: phase) { value in if value == .background { reset() } }
        .onChange(of: camera.active) { active in if !active { clearChallenge() } }
        .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
            captured = UIScreen.main.isCaptured
            if captured { reset() }
        }
        .alert("추가로 얼굴을 등록할까요?", isPresented: $consent) {
            Button("취소", role: .cancel) {}
            Button("동의하고 등록") { clearChallenge(); camera.next(register: true) }
        } message: {
            Text("촬영되는 본인이 동의할 때만 진행하세요. 등록한 특징값은 이 체험 중에만 사용하는 정보입니다.")
        }
    }

    @ViewBuilder private var welcome: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Image(systemName: "person.crop.circle.viewfinder").font(.system(size: 70, weight: .light))
                    .foregroundStyle(mint).accessibilityHidden(true).padding(.top, 28)
                Text("내 얼굴로 키오스크를\n체험해 보세요").font(.largeTitle.bold()).fixedSize(horizontal: false, vertical: true)
                label("01", "정면과 양쪽 얼굴을 등록합니다.")
                label("02", "카메라를 다시 보고 닮은 정도를 확인합니다.")
                label("03", "원하면 Apple Face ID도 따로 시험할 수 있습니다.")
                Divider()
                Text("본인 얼굴만 촬영하세요. 사진은 저장하거나 전송하지 않습니다. 얼굴 특징값은 메모리에서만 비교하고 종료, 앱 전환 또는 5분 경과 시 지웁니다.")
                    .font(.subheadline).foregroundStyle(.secondary).lineSpacing(4)
                if let error = camera.error {
                    Text(error).foregroundStyle(.orange).accessibilityAddTraits(.isStaticText)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
        Button { camera.begin() } label: {
            Label("동의하고 얼굴 등록 시작", systemImage: "camera")
        }.buttonStyle(Primary())
    }

    private func label(_ count: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Text(count).font(.system(.subheadline, design: .monospaced)).foregroundStyle(mint)
            Text(value).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var scanner: some View {
        VStack(spacing: 9) {
            HStack {
                Text(state.step == .compare ? "재인식" : "얼굴 등록").font(.headline)
                Spacer()
                Text("체험 사용자 \(state.people + (state.step == .register ? 1 : 0))").font(.subheadline)
            }
            GeometryReader { size in
                let width = min(size.size.width*0.72, size.size.height*0.62)
                ZStack {
                    Feed(session: camera.session).accessibilityHidden(true)
                    Ellipse().stroke(state.holding || state.step == .registered ? mint : .white,
                                     style: StrokeStyle(lineWidth: 3.5, lineCap: .round, dash: [45, 14]))
                        .frame(width: width, height: width*1.28).shadow(radius: 3)
                }
            }.clipShape(RoundedRectangle(cornerRadius: 22))
            HStack(spacing: 12) {
                ForEach(0..<3, id: \.self) { i in
                    let amount = state.percentages[i]
                    let title = state.steps[i]
                    let color: Color = i <= state.progress ? mint : .white.opacity(0.62)
                    VStack(alignment: .leading, spacing: 5) {
                        Text(title).font(.subheadline.weight(.semibold))
                        HStack(spacing: 5) {
                            Text("\(amount)%").font(.title3.monospacedDigit().weight(.semibold))
                            if amount == 100 {
                                Image(systemName: "checkmark.circle.fill").font(.caption)
                            }
                        }.lineLimit(1).minimumScaleFactor(0.75)
                        GeometryReader { track in
                            ZStack(alignment: .leading) {
                                Capsule().fill(.white.opacity(0.16))
                                Capsule().fill(mint).frame(width: track.size.width * CGFloat(amount)/100)
                                    .animation(reduceMotion ? nil : .linear(duration: 0.09),value: amount)
                            }
                        }.frame(height: 7)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .foregroundStyle(color)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Text(title))
                    .accessibilityValue(Text("\(amount)퍼센트"))
                }
            }.padding(.vertical, 4)
            Text(state.instruction).font(.title2.bold()).multilineTextAlignment(.center)
                .foregroundStyle(state.holding || state.step == .registered ? mint : .white)
                .frame(minHeight: 56).onChange(of: state.instruction) { text in
                    UIAccessibility.post(notification: .announcement, argument: text)
                }
            if state.step == .registered {
                Text("곧 재인식을 시작합니다").font(.subheadline)
            } else if state.frontalOnly {
                Text("정면 연속 촬영  ·  \(min(3,state.progress+1)) / 3")
                    .font(.subheadline).foregroundStyle(mint)
            } else {
                HStack {
                    if state.progress > 0 {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(state.progress == 2 && state.step == .compare ? "정면으로 돌아오기" : "회전 감지")
                                .font(.caption)
                            ProgressView(value: Double(state.movement),total: 100).tint(mint)
                        }
                    } else { Text("정면 → 한쪽 → 반대쪽").font(.caption) }
                    Spacer()
                    Button("정면만으로 체험") { camera.frontOnly() }
                        .font(.subheadline.weight(.semibold)).buttonStyle(.bordered)
                }.frame(minHeight: 44)
            }
        }
    }

    @ViewBuilder private func outcome(_ result: TrialResult) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Image(systemName: "person.text.rectangle").font(.largeTitle).foregroundStyle(mint)
                Text("얼굴 비교 완료").font(.title.bold())
                Text("등록 \(state.people)명 중 가장 가까운 얼굴").foregroundStyle(.secondary)
                Text("체험 사용자 \(result.index)").font(.title2.bold())
                HStack(alignment: .firstTextBaseline) {
                    Text("코사인 유사도")
                    Spacer()
                    Text(String(format: "%.3f", result.score ?? 0)).font(.title.monospacedDigit()).foregroundStyle(mint)
                }
                if let next = result.second { Text(String(format: "다음 후보 %.3f", next)) }
                Text("특징 추출과 검색 \(result.milliseconds)ms · 카메라 꺼짐").font(.caption)
                Text("1에 가까울수록 비슷합니다. 미등록자도 가까운 후보가 나옵니다. 위조 방지와 인증 기준이 검증되기 전에는 동일인으로 판정하지 않습니다.")
                    .font(.subheadline).foregroundStyle(.secondary)
                Divider()
                Button { verifyDevice() } label: {
                    Label("기기 소유자 Face ID 인증", systemImage: "faceid").frame(minHeight: 44)
                }.disabled(challenge != nil)
                Text(identity.isEmpty ? "Apple에 등록한 기기 소유자만 따로 확인합니다." : identity)
                    .font(.subheadline).foregroundStyle(identity.isEmpty ? Color.secondary : mint)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 12)
        }
        if state.people < 8 {
            Button("다른 얼굴 추가 등록") { consent = true }.frame(minHeight: 40)
        }
        Button("다시 인식하기") { clearChallenge(); camera.next(register: false) }.buttonStyle(Primary())
    }

    private func verifyDevice() {
        let auth = LAContext()
        auth.localizedFallbackTitle = ""
        guard auth.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil),
              auth.biometryType == .faceID else {
            identity = "Face ID 설정과 이용 가능 상태를 확인해 주세요."
            return
        }
        challenge = auth
        auth.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,
                            localizedReason: "FacePass 체험에서 기기 소유자를 별도로 확인합니다.") { valid, _ in
            DispatchQueue.main.async {
                guard challenge === auth else { return }
                identity = valid ? "기기 소유자 인증 성공 · Apple Face ID" : "기기 소유자 인증을 마치지 못했습니다."
                challenge = nil
            }
        }
    }

    private func clearChallenge() {
        challenge?.invalidate()
        challenge = nil
        identity = ""
        consent = false
    }

    private func reset() { clearChallenge(); camera.finish() }
}
