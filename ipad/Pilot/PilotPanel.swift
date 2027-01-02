import SwiftUI
import AVFoundation

enum PilotTask: String, Identifiable {
    case enrollment = "회원 얼굴 등록"
    case attendance = "얼굴 인증"
    case withdrawal = "얼굴 등록 철회"
    var id: String { rawValue }
    var admin: Bool { self != .attendance }
}

struct PilotPanel: View {
    @ObservedObject var kiosk: Kiosk
    let permit: PilotPermit
    let task: PilotTask
    let close: () -> Void
    @Environment(\.kioskBrand) private var brand
    @Environment(\.visitor) private var t
    @State private var camera: PilotCamera?
    private enum Stage: Equatable {
        case login, loading, review, scanning, finish, empty, manager, enrolled, linked, failure(String)
    }
    @State private var stage = Stage.loading
    @State private var member: PilotMember?
    @State private var personal = false
    @State private var biometric = false
    @State private var active = false
    @State private var request = UUID()
    @State private var next = EnrollmentSession.Action.login
    @State private var key = ""
    @State private var loginHint: String?
    @State private var pending: [Vector] = []
    @State private var timing: EnrollmentSession.Timing?
    @State private var elapsed: EnrollmentSession.Timing.Durations?
    @State private var lockID = UUID()

    var body: some View {
        VStack(spacing:16) {
            if stage != .scanning {
                HStack {
                    Text(t(task.rawValue)).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                        .lineLimit(2).minimumScaleFactor(0.8)
                    Spacer()
                    if stage != .loading {
                        Button(t(task.admin ? "잠그고 나가기" : "이전"), action:close)
                            .font(.headline).frame(minHeight:44)
                    }
                }
            }
            switch stage {
            case .login:
                if let loginHint {
                    Text(t(loginHint)).font(.subheadline).foregroundStyle(Palette.muted)
                        .multilineTextAlignment(.center).fixedSize(horizontal:false,vertical:true)
                }
                MemberLogin(confirm:login,cancel:close,kiosk:kiosk)
            case .manager:
                ScrollView {
                    VStack(spacing:24) {
                        Text(t(pending.isEmpty ? "계속하려면 관리자 키를 입력해 주세요." :
                                "촬영을 마쳤어요. 저장하려면 관리자 키를 다시 입력해 주세요."))
                            .multilineTextAlignment(.center).font(.title3)
                        OperatorPad(value:$key,busy:kiosk.submitting,failure:kiosk.operatorError) { code in
                            kiosk.unlock(code) {
                                if active, stage == .manager { key = ""; resumeEnrollment() }
                            }
                        }
                    }.padding(.vertical,16)
                }
            case .review:
                if let member { review(member) }
            case .scanning:
                if let camera {
                    FaceCaptureView(camera:camera,enrolling:task == .enrollment,title:t(task.rawValue),
                                    exitTitle:t(task.admin ? "잠그고 나가기":"이전"),close:close,
                                    text:t.callAsFunction)
                        .clipShape(RoundedRectangle(cornerRadius:task.admin ? 0:28,style:.continuous))
                }
            case .loading:
                KioskSkeleton(.result)
            case .finish:
                result(title:task == .withdrawal ? "얼굴 등록을 철회했습니다" : "얼굴 등록 완료",
                       detail:task == .withdrawal ? "등록한 얼굴 특징값을 삭제했습니다." : "출석할 때 얼굴 인증을 선택해 주세요.",success:true)
            case .empty:
                result(title:"먼저 얼굴을 등록해 주세요", detail:"오른쪽 위 설정에서 관리자 키를 입력하고 ‘회원 얼굴 등록’을 선택해 주세요.",success:false)
            case .enrolled:
                result(title:"이미 등록된 얼굴입니다.",detail:"새로 저장하지 않았어요. 등록 정보를 바꾸려면 관리자에게 문의해 주세요.",success:false)
            case .linked:
                result(title:"이 계정에는 이미 얼굴이 등록되어 있습니다.",detail:"얼굴 인증으로 출석할 수 있어요. 등록 정보를 바꾸려면 관리자에게 문의해 주세요.",success:false)
            case .failure(let message):
                result(title:task == .attendance ? "얼굴 인증을 마치지 못했어요" : "다시 확인해 주세요",detail:message,success:false)
            }
        }
        .frame(maxWidth:stage == .scanning || stage == .login ? .infinity : 700,maxHeight:.infinity)
        .padding(.horizontal,task.admin && stage != .scanning ? 20:0)
        .padding(.vertical,task.admin && stage != .scanning ? 12:0)
        .frame(maxWidth:task.admin && stage == .scanning ? .infinity : nil)
        .background {
            if stage == .scanning && task.admin { FaceCaptureView.background.ignoresSafeArea() }
        }
        .privacySensitive()
        .onAppear {
            guard !active else { return }
            active = true
            if task.admin {
                if task == .enrollment { resumeEnrollment(); return }
                guard let expiry = kiosk.authorization?.expires else { close(); return }
                stage = .login
                DispatchQueue.main.asyncAfter(deadline:.now()+Double(min(180,max(0,expiry-epoch())))) {
                    if active { close() }
                }
            } else { prepare() }
        }
        .onChange(of:kiosk.screen.services.pilot) { if $0 != permit { close() } }
        .onChange(of:kiosk.screen.online) { if !$0 { close() } }
        .onChange(of:stage) { _ in armLock() }
        .onChange(of:key) { _ in if stage == .manager { armLock() } }
        .onDisappear {
            active = false
            clearEnrollment()
        }
    }

    // A public kiosk must not retain a previous visitor's answers or face
    // indefinitely. Lock abandoned prompts in place. While scanning, the
    // camera's face-presence check owns this decision instead.
    private func armLock() {
        let id = UUID()
        lockID = id
        guard task == .enrollment, active, stage != .scanning, stage != .loading,
              stage != .finish, stage != .enrolled, stage != .linked else { return }
        DispatchQueue.main.asyncAfter(deadline:.now()+180) {
            guard active, lockID == id, !kiosk.submitting else { return }
            clearEnrollment()
            stage = .manager
        }
    }

    private func clearEnrollment() {
        request = UUID()
        lockID = UUID()
        kiosk.passwordStep = false
        camera?.cancel()
        camera = nil
        if let member { kiosk.pilot(permit,admin:false,operation:{ $0.end(member) }) { _ in } }
        member = nil
        personal = false
        biometric = false
        pending.removeAll()
        timing = nil
        elapsed = nil
        next = .login
        key = ""
        loginHint = nil
    }

    private func review(_ account: PilotMember) -> some View {
        ScrollView {
            VStack(alignment:.leading,spacing:18) {
                Text(account.name + (t == .ko ? "님" : "")).font(.title.bold())
                if task == .withdrawal {
                    Text(t("등록한 얼굴 특징값을 서버에서 삭제합니다. 기존 출석 기록은 유지됩니다."))
                        .font(.title3)
                    Button(t("얼굴 등록 철회하기"),role:.destructive) {
                        perform({ try $0.withdraw(account) }) { finish() }
                    }.buttonStyle(MainAction())
                } else {
                    Text(t("얼굴 출석을 위해 본인의 얼굴을 등록해 주세요."))
                        .font(.headline)
                    Text(t("얼굴 사진과 깊이 영상은 저장하거나 전송하지 않습니다. 얼굴 특징값은 서버에 암호화해 보관하며 대조는 기기에서 진행합니다."))
                    Text(t(permit.sharing == "organization"
                        ? "이 기관에서 이용 권한이 있는 지점의 승인된 키오스크에 얼굴 특징값을 동기화합니다."
                        : "이 지점의 승인된 키오스크에 얼굴 특징값을 동기화합니다."))
                    Text(t("등록은 {date}까지 유효하며 관리자 메뉴에서 철회할 수 있습니다. 서버에 동의 시각과 출석 기록이 남습니다.").replacingOccurrences(of:"{date}",with:KioskTime.validUntil(permit.expires)))
                    Text(t("동의하지 않아도 회원 로그인이나 QR로 출석할 수 있습니다.")).foregroundStyle(Palette.muted)
                    Divider()
                    Toggle(t("[필수] 회원 정보와 출석 기록 처리에 동의합니다"),isOn:$personal).accessibilityIdentifier("trial.personal")
                    Divider()
                    Toggle(t("[필수] 얼굴 특징값 수집·보관 및 키오스크 동기화에 동의합니다"),isOn:$biometric).accessibilityIdentifier("trial.biometric")
                    Button(t("동의하고 촬영 시작")) {
                        next = .capture
                        resumeEnrollment()
                    }.buttonStyle(MainAction())
                        .disabled(!personal || !biometric)
                }
            }.font(.body).lineSpacing(5).padding(.vertical,8)
        }
    }

    private func result(title: String, detail: String, success: Bool) -> some View {
        let body = VStack(spacing:22) {
            Spacer()
            Image(systemName:success ? "checkmark.circle.fill" : stage == .empty ? "faceid" : "exclamationmark.circle.fill")
                .font(.system(size:74,weight:.medium))
                .foregroundStyle(success ? Palette.green : stage == .empty ? brand.ink : Color.red)
                .accessibilityHidden(true)
            Text(t(title)).font(.title2.bold())
            Text(t(detail)).foregroundStyle(Palette.muted).font(.title3).lineSpacing(5)
                .fixedSize(horizontal:false,vertical:true)
            if success, let elapsed {
                VStack(spacing:6) {
                    Text(t("얼굴 감지부터 완료까지 {전체}초").replacingOccurrences(of:"{전체}",with:seconds(elapsed.total)))
                        .font(.headline)
                    Text(t("정면 {정면}초 · 회전 {회전}초 · 저장 {저장}초")
                        .replacingOccurrences(of:"{정면}",with:seconds(elapsed.front))
                        .replacingOccurrences(of:"{회전}",with:seconds(elapsed.turn))
                        .replacingOccurrences(of:"{저장}",with:seconds(elapsed.save)))
                        .font(.subheadline).foregroundStyle(Palette.muted)
                }.monospacedDigit().fixedSize(horizontal:false,vertical:true)
            }
            Spacer()
            if task != .withdrawal, case .failure = stage {
                Button(t("다시하기"),action:retry)
                    .buttonStyle(MainAction()).accessibilityIdentifier("trial.retry")
                Button(t(task.admin ? "잠그고 나가기" : "다른 출석 방법 선택"),action:close)
                    .font(.headline).frame(minHeight:48)
            } else {
                Button(t(task.admin ? "잠그고 나가기" : "다른 출석 방법 선택"),action:close).buttonStyle(MainAction())
            }
        }.multilineTextAlignment(.center)
        return ViewThatFits(in:.vertical) {
            body
            ScrollView { body.fixedSize(horizontal:false,vertical:true) }
        }
    }

    private func seconds(_ milliseconds: Int64) -> String {
        String(format:"%.2f",Double(milliseconds)/1000)
    }

    private func retry() {
        guard active, case .failure = stage else { return }
        switch task {
        case .attendance: prepare()
        case .enrollment:
            next = EnrollmentSession.retryAction(hasMember:member != nil,personal:personal,biometric:biometric)
            resumeEnrollment()
        case .withdrawal: break
        }
    }

    private func login(_ name: String,_ password: String) {
        kiosk.passwordStep = false
        if task == .enrollment,
           EnrollmentSession.requirement(for:.login,managerUntil:kiosk.authorization?.expires,
                                         memberUntil:nil,now:epoch()) == .manager {
            stage = .manager
            return
        }
        perform({ try $0.login(name,password:password) }) { account in
            if let original = member,
               !EnrollmentSession.sameMember(originalLogin:original.login,originalName:original.name,
                                              login:account.login,name:account.name) {
                kiosk.pilot(permit,admin:false,operation:{ $0.end(account) }) { _ in }
                loginHint = "촬영을 시작한 회원의 아이디로 다시 로그인해 주세요."
                stage = .login
                return
            }
            member = account
            loginHint = nil
            if next == .login { stage = .review }
            else { resumeEnrollment() }
        }
    }

    private func resumeEnrollment() {
        guard active, task == .enrollment, permit.valid, kiosk.editing else { close(); return }
        switch EnrollmentSession.requirement(for:next,managerUntil:kiosk.authorization?.expires,
                                             memberUntil:member?.expires,now:epoch()) {
        case .manager:
            key = ""
            stage = .manager
        case .member:
            loginHint = "촬영을 시작한 회원의 아이디로 다시 로그인해 주세요."
            stage = .login
        case .proceed:
            switch next {
            case .login: stage = .login
            case .capture: prepare()
            case .save:
                guard personal, biometric, let member, pending.count == 5 else { close(); return }
                let samples = pending
                let saving = uptime()
                perform({ try $0.register(member,samples:samples) }) {
                    FaceSound.saved.play()
                    elapsed = timing?.durations(saving:saving,finished:uptime())
                    finish()
                }
            }
        }
    }

    private func perform<T>(_ operation: @escaping (PilotContext) throws -> T, recording: Bool = false, done: @escaping (T) -> Void) {
        guard active else { return }
        let current = UUID()
        request = current
        if camera?.feedback == nil { stage = .loading }
        kiosk.pilot(permit,admin:task.admin,operation:operation) { response in
            guard active, request == current else { return }
            do { done(try response.get()) }
            catch { failed(error,recording:recording) }
        }
    }

    private func prepare() {
        guard task == .attendance || (task == .enrollment && member != nil && personal && biometric) else { return }
        if task == .attendance { kiosk.touch() }
        perform({ try $0.gallery() }) { gallery in
            if task == .attendance && gallery.refs.isEmpty { stage = .empty; return }
            if task == .enrollment && gallery.refs.count >= 32 { failed(Retry("full")); return }
            switch AVCaptureDevice.authorizationStatus(for:.video) {
            case .authorized: start(gallery)
            case .notDetermined:
                kiosk.askingPilotCamera = true
                AVCaptureDevice.requestAccess(for:.video) { allowed in
                    DispatchQueue.main.async {
                        kiosk.askingPilotCamera = false
                        guard active else { return }
                        if allowed { start(gallery) } else { failed(Retry("permission")) }
                    }
                }
            default: failed(Retry("permission"))
            }
        }
    }

    private func start(_ gallery: PilotGallery) {
        guard active, permit.valid else { close(); return }
        if task == .attendance && !(0...30).contains(epoch()-gallery.checked) { failed(Retry("timeout")); return }
        let camera = PilotCamera(camera:permit.camera)
        self.camera = camera
        stage = .scanning
        let deadline = task == .attendance ? gallery.deadline(permit) : permit.expires
        camera.start(templates:task == .attendance ? gallery.templates : nil,
                     existing:task == .enrollment ? gallery.templates : [],deadline:deadline,
                     didOpen:{ if active { kiosk.pilotCameraCheck(.ready,permit:permit) } }) { answer in
            guard active, stage == .scanning else { return }
            timing = self.camera?.completedTiming
            if camera.feedback == nil { self.camera = nil }
            switch answer {
            case .failure(let error):
                guard camera.feedback != nil else { failed(error); return }
                FaceSound.failure((error as? Retry)?.reason,enrolling:task == .enrollment).play()
                DispatchQueue.main.asyncAfter(deadline:.now()+FaceFeedback.duration) {
                    guard active, self.camera === camera, stage == .scanning else { return }
                    self.camera = nil
                    failed(error,played:true)
                }
            case .success(.enrollment(let vectors)):
                guard task == .enrollment, member != nil, personal && biometric else { close(); return }
                guard LocalMatch.consistent(vectors) else { failed(Retry("inconsistent")); return }
                guard !LocalMatch.overlaps(vectors,gallery:gallery.templates) else { failed(Retry("similar")); return }
                pending = vectors
                next = .save
                resumeEnrollment()
            case .success(.matched(let index)):
                guard task == .attendance else { close(); return }
                // Submit now. Only the screen transition waits for face feedback.
                let until = DispatchTime.now() + (camera.feedback == nil ? 0 : FaceFeedback.duration)
                if camera.feedback != nil {
                    DispatchQueue.main.asyncAfter(deadline:until) {
                        guard self.camera === camera else { return }
                        self.camera = nil
                        if stage == .scanning { stage = .loading }
                    }
                }
                perform({ try $0.attend(index,gallery:gallery) },recording:true) { result in
                    (result.repeated ? FaceSound.attended : .confirmed).play()
                    let current = request
                    DispatchQueue.main.asyncAfter(deadline:until) {
                        guard active, request == current else { return }
                        kiosk.choose(.done(result.repeated ? "오늘 이미 출석했습니다" : "출석 완료",
                                           result.greeting,Int64(result.moment.timeIntervalSince1970)))
                    }
                }
            }
        }
    }

    private func finish() {
        member = nil
        pending.removeAll()
        stage = .finish
        DispatchQueue.main.asyncAfter(deadline:.now()+4) { if active { close() } }
    }

    private func failed(_ error: Error, recording: Bool = false, played: Bool = false) {
        let reason = (error as? Retry)?.reason
        if !played, task != .withdrawal, reason != "key", reason != "credentials", reason != "limited" {
            FaceSound.failure(reason,enrolling:task == .enrollment,recording:recording).play()
        }
        if task == .enrollment {
            switch reason {
            case "enrolled", "linked":
                clearEnrollment()
                stage = reason == "enrolled" ? .enrolled : .linked
                return
            case "unattended":
                clearEnrollment()
                stage = .manager
                return
            case "key":
                stage = .manager
                return
            case "credentials":
                loginHint = "아이디 또는 비밀번호를 확인해 주세요."
                stage = .login
                return
            default: pending.removeAll()
            }
        }
        if let reason, ["permission","camera","depth"].contains(reason) {
            kiosk.pilotCameraCheck(.failed,permit:permit)
        }
        let message: String
        switch reason {
        case "key": message = "관리자 인증 시간이 지났습니다. 다시 인증해 주세요."
        case "limited": message = "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요."
        case "credentials": message = "아이디 또는 비밀번호를 확인해 주세요."
        case "permission": message = "설정에서 무브패스의 카메라 접근을 허용해 주세요."
        case "full": message = "시험 등록 인원을 모두 채웠어요."
        case "presentation": message = "실제 얼굴인지 확인하지 못했어요. 밝은 곳에서 카메라를 직접 바라봐 주세요."
        case "model": message = "얼굴 확인 기능을 불러오지 못했어요. 관리자에게 알려 주세요."
        case "similar": message = "얼굴을 다시 확인해야 해요. 정면을 보고 다시 시도해 주세요."
        case "heat": message = "기기가 뜨겁습니다. 잠시 후 다시 시도해 주세요."
        case "depth","camera":
            message = permit.camera == .motion ? "전면 카메라를 사용할 수 없습니다." : "전면 깊이 카메라를 사용할 수 없습니다."
        case "inconsistent": message = "촬영 중 얼굴이 일관되게 확인되지 않았어요. 한 분만 화면을 바라봐 주세요."
        case "ambiguous","unknown": message = "등록된 한 사람의 얼굴을 확인할 수 없어요. 정면에서 다시 시도해 주세요."
        case "timeout": message = "촬영 시간이 지났습니다. 다시 시도해 주세요."
        default: message = "연결 상태와 회원의 이용 권한을 확인한 뒤 다시 시도해 주세요."
        }
        stage = .failure(message)
        if task == .attendance { kiosk.touch() }
        guard task == .withdrawal else { return }
        DispatchQueue.main.asyncAfter(deadline:.now()+12) { if active { close() } }
    }
}
