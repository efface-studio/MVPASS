import AVFoundation
import SwiftUI

/// A tab owns one short-lived operator session. Only the encrypted device
/// connection survives switching tabs, locking the phone or leaving the app.
struct MoveFaceView: View {
    let registering: Bool
    private enum Step { case opening, connect, waiting, unlock, member, consent, recognize, confirm, done, error }
    private enum Field { case login, secret, key }

    @Environment(\.scenePhase) private var scene
    @FocusState private var focus: Field?
    @State private var visible = false
    @State private var recorded = UIScreen.main.isCaptured
    @State private var step: Step = .opening
    @State private var service: MoveFaceService?
    @State private var site: MoveFaceSite?
    @State private var task: Task<Void,Never>?
    @State private var expiry: Task<Void,Never>?
    @State private var busy: String?
    @State private var error: String?
    @State private var login = ""
    @State private var secret = ""
    @State private var key = ""
    @State private var name = ""
    @State private var personal = false
    @State private var biometric = false
    @State private var confirming = false
    @State private var asking = false
    @State private var granted = false
    @State private var camera: PilotCamera?
    @State private var candidate: [Vector] = []

    static let hasCamera = AVCaptureDevice.default(.builtInTrueDepthCamera,for:.video,position:.front) != nil
    // The approved MovePass pilot currently distinguishes iPhone from iPadOS.
    private static let supportsService = UIDevice.current.userInterfaceIdiom == .phone && hasCamera

    private var title: String { registering ? "실제 등록" : "얼굴 인식" }
    private var canSubmit: Bool { !login.isEmpty && !secret.isEmpty && busy == nil }

    var body: some View {
        Group {
            if recorded {
                Label("화면 녹화나 미러링을 종료해 주세요.",systemImage:"eye.slash")
                    .font(.headline).padding(24)
            } else if let camera {
                FaceCaptureView(camera:camera,enrolling:registering,title:title,exitTitle:"종료",
                                close:open,stop:open)
                    .toolbar(.hidden,for:.tabBar)
            } else {
                VStack(spacing:0) {
                    header
                    ScrollView {
                        VStack(alignment:.leading,spacing:20) {
                            if let site {
                                Label(site.organization + " · " + site.site,systemImage:"building.2")
                                    .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                            }
                            content
                            if let error, step != .error {
                                Label(error,systemImage:"exclamationmark.circle")
                                    .font(.callout).foregroundStyle(Color.red)
                                    .accessibilityIdentifier("moveface.error")
                            }
                            if let busy {
                                ProgressView(busy).font(.callout).frame(maxWidth:.infinity)
                            }
                        }
                        .frame(maxWidth:.infinity,alignment:.leading)
                        .padding(.top,22).padding(.bottom,28)
                        .disabled(busy != nil || asking)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .scrollIndicators(.hidden)
                }
                .padding(.horizontal,22).frame(maxWidth:600)
            }
        }
        .privacySensitive()
        .opacity(scene == .active ? 1 : 0)
        .onAppear {
            visible = true
            recorded = UIScreen.main.isCaptured
            open()
        }
        .onDisappear { visible = false; clear() }
        .onChange(of:scene) { phase in
            guard visible else { return }
            if phase == .background || (phase == .inactive && !asking) { clear() }
        }
        // The iOS 16 onChange closure can still see the old scenePhase.
        // Resume with the new environment and never reopen an old session.
        .task(id:scene) {
            guard visible, scene == .active else { return }
            if asking && granted { prepare() }
            else if step == .opening && service == nil { open() }
        }
        .onReceive(NotificationCenter.default.publisher(for:UIScreen.capturedDidChangeNotification)) { _ in
            recorded = UIScreen.main.isCaptured
            if recorded { clear() } else if visible { open() }
        }
        .confirmationDialog("무브페이스 전용으로 연결할까요?",isPresented:$confirming,titleVisibility:.visible) {
            Button("전용 기기로 연결") { submitCredentials() }
            Button("취소",role:.cancel) {}
        } message: {
            Text("이 계정은 출석용 키오스크에 연결할 수 없게 돼요. 다른 기기로 옮기려면 기관 관리자가 기기를 교체해야 해요.")
        }
    }

    private var header: some View {
        HStack {
            Image(systemName:registering ? "person.badge.plus" : "faceid").foregroundStyle(Palette.blue)
            Text(title).font(.headline)
            Spacer()
            if ![.opening,.connect,.waiting,.unlock,.done,.error].contains(step) {
                Button("종료",action:open).frame(minWidth:48,minHeight:44)
                    .disabled(step == .confirm && busy != nil)
            }
        }.frame(minHeight:44)
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .opening: EmptyView()
        case .connect:
            heading(registering ? "무브패스에\n얼굴을 등록해요" : "등록된 얼굴과\n비교해요",
                    registering ? "기관 전용 계정을 먼저 연결해 주세요. 관리자 확인과 회원 동의를 거친 뒤 실제로 등록돼요." :
                    "기관에서 승인한 얼굴 정보와 이 기기에서 대조해요. 인식해도 출석 기록은 남지 않아요.")
            if UIDevice.current.userInterfaceIdiom == .phone { credentials }
            if !Self.supportsService {
                Label("실제 등록과 인식에는 TrueDepth 카메라가 있는 iPhone이 필요해요.",systemImage:"camera")
                    .font(.callout).foregroundStyle(.secondary)
            }
        case .waiting:
            heading("기기 승인을 기다리고 있어요","연결을 마쳤어요. 운영자가 이 기기와 앱 버전을 승인한 뒤에 사용할 수 있어요.")
            Text(MoveFaceService.version).font(.callout.monospaced()).foregroundStyle(.secondary)
            primary("승인 상태 확인",action:open)
        case .unlock:
            heading("관리자 키를\n입력해 주세요","기관 관리자가 이 기기에 발급한 6자리 숫자를 입력해 주세요.")
            SecureField("관리자 키 6자리",text:$key)
                .keyboardType(.numberPad).textContentType(.oneTimeCode)
                .focused($focus,equals:.key).modifier(InputStyle())
                .onChange(of:key) { key = String($0.filter { $0.isASCII && $0.isNumber }.prefix(6)) }
            primary("관리자 확인",disabled:key.count != 6,action:unlock)
            Text("탭을 이동하거나 앱을 벗어나면 다시 확인해야 해요.")
                .font(.callout).foregroundStyle(.secondary)
        case .member:
            heading("얼굴을 등록할\n회원으로 로그인하세요","이 지점에서 이용 중인 무브패스 회원 계정으로 본인을 확인해요.")
            credentials
        case .consent:
            heading(name + "님,\n등록 내용을 확인해 주세요","무브패스 키오스크에서 얼굴로 출석할 수 있어요. 이 앱에서는 출석을 기록하지 않아요.")
            if let site {
                Text("기기에서 추출한 얼굴 특징값을 회원 정보와 연결해 서버에 암호화해 보관해요. 사진과 깊이 영상은 저장하거나 전송하지 않아요.")
                Text(site.sharesWithinOrganization
                     ? "이 기관에서 이용 권한이 있는 지점의 승인된 기기에 얼굴 특징값을 동기화해요."
                     : "이 지점의 승인된 기기에만 얼굴 특징값을 동기화해요.")
                Text("등록 유효 기간은 \(Date(timeIntervalSince1970:Double(site.expires)).formatted(date:.abbreviated,time:.shortened))까지예요. 동의 시각이 기록되며, 키오스크 관리자 메뉴에서 등록을 철회할 수 있어요. 동의하지 않아도 회원 로그인이나 QR로 출석할 수 있어요.")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Divider()
            Toggle("회원 정보와 키오스크 출석 기록 처리에 동의합니다 (필수)",isOn:$personal)
            Toggle("얼굴 특징값 수집·보관 및 승인 기기 동기화에 동의합니다 (필수)",isOn:$biometric)
            primary("동의하고 촬영 시작",disabled:!personal || !biometric,action:requestCamera)
        case .recognize:
            heading("카메라를 바라봐 주세요","이 기관에서 이용 권한이 있는 회원의 얼굴과 기기에서 비교해요. 출석하거나 인식 결과를 서버에 보내지 않아요.")
            primary("얼굴 인식 시작",action:requestCamera)
        case .confirm:
            heading(name + "님으로\n등록할까요?","촬영을 마쳤어요. 아래에서 등록을 확정하면 이 회원 계정에 얼굴 특징값이 저장돼요.")
            primary("무브패스에 등록",action:save)
            Button("등록하지 않고 종료",action:open).frame(maxWidth:.infinity,minHeight:48)
        case .done:
            Image(systemName:"checkmark.circle.fill").font(.system(size:60)).foregroundStyle(.green)
            heading(registering ? "얼굴을 등록했어요" : "등록된 얼굴과 일치해요",
                    registering ? "무브패스에 등록을 마쳤어요. 출석은 기록되지 않았어요." : "출석 기록을 남기지 않고 얼굴만 확인했어요.")
            primary("확인",action:open)
        case .error:
            heading(registering ? "등록을 확인해 주세요" : "인식을 마치지 못했어요",error ?? "잠시 후 다시 시도해 주세요.")
            primary("다시 시작",action:open)
        }
    }

    private func heading(_ text: String, _ detail: String) -> some View {
        VStack(alignment:.leading,spacing:12) {
            Text(text).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            Text(detail).foregroundStyle(.secondary).lineSpacing(4)
        }.fixedSize(horizontal:false,vertical:true)
    }

    private var credentials: some View {
        VStack(alignment:.leading,spacing:12) {
            Text(step == .connect ? "키오스크 계정" : "회원 계정").font(.headline)
            TextField(step == .connect ? "기관주소.키오스크아이디" : "회원 아이디",text:$login)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .keyboardType(step == .connect ? .default : .asciiCapable).focused($focus,equals:.login)
                .modifier(InputStyle()).submitLabel(.next).onSubmit { focus = .secret }
            SecureField("비밀번호",text:$secret).textContentType(.password)
                .focused($focus,equals:.secret).modifier(InputStyle())
                .submitLabel(.go).onSubmit { if canSubmit { submit() } }
            primary(step == .connect ? "기기 연결" : "회원 확인",disabled:!canSubmit,action:submit)
        }
    }

    private struct InputStyle: ViewModifier {
        func body(content: Content) -> some View {
            content.font(.body).padding(.horizontal,16).frame(minHeight:56)
                .background(Color(uiColor:.secondarySystemBackground),in:RoundedRectangle(cornerRadius:14))
        }
    }

    private func primary(_ title: String, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action:action) {
            Text(title).font(.headline).frame(maxWidth:.infinity,minHeight:40)
        }.buttonStyle(.borderedProminent).controlSize(.large).disabled(disabled)
    }

    private func clear() {
        service?.close()
        service = nil
        task?.cancel()
        task = nil
        expiry?.cancel()
        expiry = nil
        camera?.cancel()
        camera = nil
        candidate.removeAll()
        asking = false
        granted = false
        confirming = false
        personal = false
        biometric = false
        focus = nil
        login = ""
        secret = ""
        key = ""
        name = ""
        busy = nil
        site = nil
        error = nil
        step = .opening
    }

    private func open() {
        clear()
        guard visible, !recorded, scene == .active else { return }
        service = MoveFaceService()
        // No network or account claim on a simulator / unsupported device.
        guard Self.supportsService else { step = .connect; return }
        perform("기기 연결 확인 중",{ try $0.restore() }) { show($0) }
    }

    private func show(_ info: MoveFaceSite?) {
        site = info
        if let info { step = info.available ? .unlock : .waiting }
        else { step = .connect }
    }

    private func perform<T>(_ message: String, _ operation: @escaping (MoveFaceService) throws -> T,
                            _ done: @escaping (T) -> Void) {
        guard let service, visible, !recorded, scene == .active, busy == nil else { return }
        error = nil
        busy = message
        focus = nil
        task = Task { @MainActor in
            do {
                let value = try await service.run(operation)
                guard !Task.isCancelled, service === self.service, scene == .active else { return }
                busy = nil
                done(value)
            } catch {
                guard !Task.isCancelled, service === self.service else { return }
                busy = nil
                let reason = (error as? Retry)?.reason ?? "sync_error"
                if ["account_invalid","account_platform","account_in_use","account_wait",
                    "operator","credentials","limited"].contains(reason) {
                    self.error = Self.message(reason)
                } else { fail(reason) }
            }
        }
    }

    private func submit() {
        guard canSubmit else { return }
        focus = nil
        if step == .connect {
            guard Self.supportsService else { error = Self.message("hardware_key"); return }
            let id = login.trimmingCharacters(in:.whitespacesAndNewlines).precomposedStringWithCanonicalMapping.lowercased()
            guard id.range(of:"^[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?\\.[a-z0-9][a-z0-9_-]{1,31}$",options:.regularExpression) != nil,
                  (8...256).contains(secret.unicodeScalars.count) else {
                error = Self.message("account_invalid")
                return
            }
            confirming = true
        } else if step == .member { submitCredentials() }
    }

    private func submitCredentials() {
        let id = login.trimmingCharacters(in:.whitespacesAndNewlines), password = secret
        secret = ""
        if step == .connect {
            guard Self.supportsService else { return }
            perform("기기 연결 중",{ try $0.pair(id:id.precomposedStringWithCanonicalMapping,password:password) }) { info in
                login = ""
                show(info)
            }
        } else if step == .member {
            perform("회원 확인 중",{ try $0.authenticate(id:id,password:password) }) { account in
                name = account.0
                login = ""
                step = .consent
                limit(account.1)
            }
        }
    }

    private func unlock() {
        let code = key
        key = ""
        perform("관리자 확인 중",{ try $0.unlock(key:code) }) { until in
            limit(until)
            step = registering ? .member : .recognize
        }
    }

    private func limit(_ end: Int64) {
        expiry?.cancel()
        expiry = Task { @MainActor in
            let seconds = max(0,min(end-epoch(),180))
            do { try await Task.sleep(nanoseconds:UInt64(seconds)*1_000_000_000) }
            catch { return }
            if !Task.isCancelled { fail(step == .confirm && busy != nil ? "uncertain" : "timeout") }
        }
    }

    private func requestCamera() {
        guard !asking, let service, (!registering || (personal && biometric)) else { return }
        asking = true
        task = Task { @MainActor in
            let allowed = await AVCaptureDevice.requestAccess(for:.video)
            guard !Task.isCancelled, service === self.service, visible, !recorded else { return }
            guard allowed else { fail("permission"); return }
            granted = true
            if scene == .active { prepare() }
        }
    }

    private func prepare() {
        guard granted, asking else { return }
        asking = false
        granted = false
        perform("등록 정보 확인 중",{ try $0.roster() }) { roster in
            if !registering && roster.templates.isEmpty { fail("empty"); return }
            if registering && roster.templates.count >= 32 { fail("full"); return }
            capture(roster)
        }
    }

    private func capture(_ roster: MoveFaceRoster) {
        guard !recorded, scene == .active, epoch() < roster.expires else { fail("timeout"); return }
        let active = PilotCamera()
        active.diagnostics = false
        camera = active
        let enrolling = registering
        active.start(templates:enrolling ? nil : roster.templates,existing:enrolling ? roster.templates : [],
                     deadline:roster.expires) { [weak active] outcome in
            guard let active, active === camera, scene == .active, !recorded else { return }
            active.cancel()
            camera = nil
            guard epoch() < roster.expires else { fail("timeout"); return }
            switch outcome {
            case .success(.enrollment(let samples)) where enrolling && personal && biometric:
                guard samples.count == 5 && LocalMatch.consistent(samples) else { fail("inconsistent"); return }
                guard !LocalMatch.overlaps(samples,gallery:roster.templates) else { fail("similar"); return }
                candidate = samples
                step = .confirm
            case .success(.matched(let index)) where !enrolling && roster.templates.indices.contains(index):
                // A revoked member, changed roster or offline server cannot produce success.
                let fingerprint = roster.fingerprint, end = roster.expires
                perform("이용 권한 확인 중",{ try $0.confirm(fingerprint,expires:end) }) { finish() }
            case .failure(let error):
                let reason = (error as? Retry)?.reason ?? "camera"
                FaceSound.failure(reason,enrolling:enrolling).play()
                fail(reason)
            default: fail("unknown")
            }
        }
    }

    private func save() {
        guard step == .confirm, personal, biometric else { return }
        let views = candidate, first = personal, second = biometric
        perform("등록 정보 저장 중",{ try $0.enroll(views,personal:first,biometric:second) }) { finish() }
    }

    private func finish() {
        clear()
        step = .done
        (registering ? FaceSound.saved : .confirmed).play()
    }

    private func fail(_ reason: String) {
        clear()
        error = Self.message(reason)
        step = .error
    }

    private static func message(_ reason: String) -> String {
        switch reason {
        case "upgrade": return "서버가 무브페이스 연결을 지원하지 않아요. 운영자에게 서버와 앱 버전을 확인해 주세요."
        case "account_invalid": return "키오스크 아이디와 비밀번호를 확인해 주세요."
        case "account_in_use": return "이미 연결됐거나 중지된 계정이에요. 기관 관리자에게 전용 계정을 요청해 주세요."
        case "account_platform": return "기관 관리자에게 이 지점의 iOS 출석용 키오스크 설정을 확인해 주세요."
        case "account_wait","limited": return "확인 횟수를 초과했어요. 잠시 후 다시 시도해 주세요."
        case "account_disabled","blocked": return "기기 또는 기관의 이용 권한을 확인해 주세요."
        case "hardware_key": return "TrueDepth 카메라와 보안 키를 지원하는 기기에서 연결해 주세요."
        case "operator": return "관리자 키와 유효 기간을 확인해 주세요."
        case "credentials": return "이 지점의 회원 아이디와 비밀번호를 확인해 주세요."
        case "unpaired","retired": return "기기 연결이 해제됐어요. 기관 관리자에게 기기 교체를 요청해 주세요."
        case "scope","timeout": return "확인 시간이 끝났거나 권한이 변경됐어요. 다시 확인해 주세요."
        case "permission": return "설정에서 카메라 접근을 허용한 뒤 다시 시도해 주세요."
        case "camera","depth": return "TrueDepth 카메라를 사용할 수 없어요. 카메라를 확인해 주세요."
        case "heat": return "기기가 뜨거워요. 식은 뒤 다시 시작해 주세요."
        case "empty": return "이 기기에서 확인할 수 있는 등록된 얼굴이 없어요."
        case "changed": return "회원 또는 기관 설정이 변경됐어요. 등록 정보를 다시 확인해 주세요."
        case "unknown","ambiguous","inconsistent": return "일치하는 얼굴을 확인하지 못했어요. 한 분씩 다시 시도해 주세요."
        case "linked","similar","enrolled": return "이미 등록된 회원이거나 비슷한 얼굴이 있어요. 기관 관리자에게 확인해 주세요."
        case "full": return "등록 인원이 가득 찼어요. 기관 관리자에게 문의해 주세요."
        case "uncertain": return "저장 결과를 확인하지 못했어요. 다시 등록하기 전에 기관 관리자에게 확인해 주세요."
        case "offline","account_network": return "인터넷 연결이 필요해요. 네트워크를 확인한 뒤 다시 시도해 주세요."
        default: return "기기 연결과 기관의 등록 상태를 확인하고 다시 시도해 주세요."
        }
    }
}
