import SwiftUI
#if MVPASS_FACE_TRIAL
import AVFoundation
#endif

@main
struct FacePassApp: App {
    var body: some Scene { WindowGroup { StationView() } }
}

private let instructions = [
    "unpaired":"키오스크를 연결해 주세요", "paired":"단말이 연결되었습니다",
    "account_storage":"저장된 연결 정보를 확인할 수 없습니다. 기기를 잠금 해제하고 다시 시도해 주세요.",
    "account_invalid":"키오스크 아이디와 비밀번호를 확인해 주세요.",
    "account_in_use":"연결되었거나 중지된 계정입니다. 새 기기는 관리자 페이지에서 교체해 주세요.",
    "account_disabled":"관리자에게 키오스크 사용 권한을 확인해 주세요.",
    "account_platform":"관리자 페이지에서 키오스크 운영체제를 확인해 주세요. iPad는 iPadOS, iPhone은 iOS를 선택하세요.",
    "account_wait":"로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.",
    "account_network":"네트워크 연결을 확인하고 다시 시도해 주세요.",
    "blocked":"사용이 중지된 단말입니다", "pending":"얼굴 인증을 준비하고 있습니다",
    "wiped":"단말 데이터를 폐기했습니다", "allow":"출입이 승인되었습니다",
    "attended":"출석을 기록했습니다", "redeemed":"예약 확인이 끝났습니다",
    "already_attended":"오늘 이미 출석했습니다", "already_used":"이미 사용한 예약입니다",
    "no_reservation":"지금 이용할 예약이 없습니다", "online_required":"예약 확인에는 연결이 필요합니다",
    "queued":"출석 동기화를 기다리고 있습니다", "registered":"사용자를 등록했습니다",
    "absent":"카메라를 바라봐 주세요", "center":"얼굴을 중앙에 맞춰 주세요",
    "closer":"조금 더 가까이 와 주세요", "farther":"한 걸음 물러나 주세요",
    "landmarks":"눈과 코, 입이 보이게 해 주세요", "blur":"잠시 멈춰 주세요",
    "multiple":"한 분씩 서 주세요", "scanning":"확인하고 있습니다",
    "light":"얼굴에 빛이 고르게 들도록 해 주세요", "left":"고개를 왼쪽으로 살짝 돌려 주세요",
    "right":"고개를 오른쪽으로 살짝 돌려 주세요", "front":"정면을 바라봐 주세요",
    "ticket":"등록 코드를 확인해 주세요", "enrolled":"얼굴 등록을 마쳤습니다",
    "inconsistent":"같은 분이 다시 촬영해 주세요", "spoof":"실제 얼굴을 확인할 수 없습니다",
    "unknown":"등록 정보를 찾지 못했습니다", "forbidden":"이용 기간을 확인해 주세요",
    "thermal":"단말을 식히고 있습니다", "memory":"기기 상태를 점검하고 있습니다",
    "offline":"네트워크 연결을 확인해 주세요", "expired":"이용 정보를 갱신해야 합니다",
    "sync_error":"동기화할 수 없습니다", "pair_error":"단말을 연결할 수 없습니다",
    "hardware_key":"기기 보안 키를 사용할 수 없습니다",
    "camera":"전면 카메라를 확인해 주세요", "permission":"카메라 권한이 필요합니다",
    "start":"카메라를 켜 주세요"
]

struct StationView: View {
    @StateObject private var kiosk = Kiosk()
    @Environment(\.horizontalSizeClass) private var widthClass
    @Environment(\.scenePhase) private var phase
    @State private var configuring = false
    @State private var recorded = UIScreen.main.isCaptured
    @State private var recordedAt = Date()
    private var screen: Screen { kiosk.screen }

    private var welcoming: Bool { screen.hasMenu && kiosk.step == .home }

    private var connection: some View {
        GeometryReader { bounds in
            ScrollView {
                VStack(spacing:22) {
                    Text("키오스크를 연결해 주세요")
                        .font(widthClass == .regular ? .largeTitle.bold() : .title2.bold())
                        .accessibilityAddTraits(.isHeader)
                    Text("기관 관리자가 이 키오스크에 발급한\n아이디와 비밀번호로 로그인하세요.")
                        .font(.title3).foregroundStyle(Palette.muted)
                    if reason != "unpaired", let message = instructions[reason] {
                        Text(message).font(.headline).foregroundStyle(Palette.ink)
                    }
                    Button("키오스크 로그인") { kiosk.choose(.login) }.buttonStyle(MainAction())
                    Button("일회용 연결 정보로 연결") {
                        kiosk.beginEditing()
                        configuring = true
                    }.font(.headline).frame(minHeight:52)
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth:600)
                .frame(maxWidth:.infinity,minHeight:bounds.size.height)
            }
        }
    }

    private var reason: String {
        if ["pair_error","hardware_key","wiped","unpaired","registered","blocked"].contains(screen.message) {
            return screen.message
        }
        if screen.hasMenu && kiosk.step != .face { return "menu" }
        guard screen.enrolling || kiosk.step == .face else { return screen.message }
        return kiosk.cameraIssue ?? screen.message
    }

    private var success: Bool { ["attended","redeemed","enrolled","registered","allow"].contains(reason) }

    private var service: String {
        ["attendance":"출석 체크","reservation":"예약 확인","access":"출입 인증"][screen.purpose] ?? "출석 체크"
    }

    private var turn: HeadTurn? {
        screen.percentages.count == 3 ? HeadTurn(rawValue: reason) : nil
    }

    private var holding: Bool { screen.percentages.contains { $0 > 0 && $0 < 100 } }

    private var hint: String {
        if turn != nil && !holding { return "화살표 쪽으로 코가 향하게 해 주세요" }
        switch reason {
        case "unpaired": return "관리자 메뉴에서 사업장을 연결하세요."
        case "pair_error": return "인터넷 연결과 일회용 연결 정보의 유효 시간을 확인해 주세요."
        case "hardware_key": return "Secure Enclave를 지원하는 iPhone 또는 iPad에서 연결해 주세요."
        case "pending": return "단말과 인증 모델의 검증이 필요합니다."
        case "permission": return "설정에서 MovePass의 카메라 접근을 허용하세요."
        case "unknown","spoof","inconsistent","denied","no_reservation":
            return "다시 시도하거나 담당자에게 확인해 주세요."
        case "registered": return "얼굴 등록 상태는 관리자 웹에서 확인할 수 있습니다."
        case "queued": return "온라인 복구 후 최종 출석 여부를 확인해 주세요."
        case "start": return "사진은 기기에 저장하지 않습니다."
        default: return screen.enrolling || kiosk.step == .face ? "얼굴 사진을 저장하거나 전송하지 않습니다." : "도움이 필요하면 관리자에게 문의해 주세요."
        }
    }

    var body: some View {
        GeometryReader { bounds in
            let horizontal = bounds.size.width >= 960 && bounds.size.width > bounds.size.height
            let capture = horizontal && kiosk.step == .face && screen.hasMenu && screen.services.pilotEnabled
            terminal(maxWidth:capture ? .infinity : horizontal ? 1200 : (welcoming ? 960 : 896),capture:capture,horizontal:horizontal)
        }
    }

    private func terminal(maxWidth: CGFloat,capture: Bool,horizontal: Bool) -> some View {
        VStack(spacing: capture ? 6 : 16) {
            if !capture {
                KioskHeader(status: kiosk.language(screen.online ? "온라인" : "오프라인"), available: screen.online) {
                    kiosk.beginEditing()
                    configuring = true
                }
                .disabled(kiosk.linking || kiosk.step == .sending || (screen.services.pilotEnabled && kiosk.step == .face))
            }
            if kiosk.linking || reason == "starting" || reason == "loading" {
                KioskSkeleton(.startup)
            } else if !screen.paired {
                if kiosk.step == .login {
                    MemberLogin(confirm:kiosk.loginKiosk, cancel:{ kiosk.choose(.home) },
                                kiosk:kiosk,connecting:true)
                } else {
                    connection
                }
            } else if screen.hasMenu && (kiosk.step != .face || screen.services.pilotEnabled) {
                TerminalHome(kiosk: kiosk)
            } else if kiosk.step == .face || screen.enrolling {
                faceView(centered:horizontal && !screen.enrolling)
                if screen.hasMenu {
                    Button(kiosk.language("처음으로")) { kiosk.choose(.home) }.frame(minHeight: 44)
                }
            } else {
                Spacer()
                Text(instructions[reason] ?? "기기 연결을 확인해 주세요").font(.title.bold())
                Text(hint).font(.title3).foregroundStyle(Palette.muted)
                Spacer()
            }
            if screen.hasMenu && !kiosk.linking { AssistanceBar(kiosk:kiosk) }
        }
        .environment(\.visitor,kiosk.language)
        .environment(\.locale,Locale(identifier:kiosk.language.locale))
        .dynamicTypeSize((kiosk.largeText ? DynamicTypeSize.xxxLarge : .xSmall)...)
        .padding(.horizontal,capture ? 16 : widthClass == .regular ? 48 : 20).padding(.vertical,capture ? 6 : 16)
        .frame(maxWidth:maxWidth)
        .frame(maxWidth: .infinity,maxHeight: .infinity)
        .background { if welcoming { WelcomeBackground(style:kiosk.welcome.background) } else { Color.white.ignoresSafeArea() } }
        .foregroundStyle(Palette.ink).preferredColorScheme(.light).tint(screen.brand.ink).environment(\.kioskBrand,screen.brand)
        .managementPanel(isPresented:$configuring,onDismiss:kiosk.endEditing) {
            OperatorPanel(kiosk: kiosk)
                .interactiveDismissDisabled(kiosk.submitting)
        }
        .overlay { if phase != .active || recorded { Palette.paper.ignoresSafeArea() } }
        .onAppear { if phase == .active && !recorded { kiosk.start() } }
        .onChange(of: phase) { value in
            if value == .active && !recorded { kiosk.start() }
            else if value == .background || !kiosk.askingPilotCamera { configuring = false; kiosk.stop() }
        }
        .onChange(of: reason) { value in
            if success { recordedAt = Date() }
            if let text = instructions[value] { UIAccessibility.post(notification: .announcement,argument: text) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
            recorded = UIScreen.main.isCaptured
            if recorded { configuring = false; kiosk.stop() }
            else if phase == .active { kiosk.start() }
        }
    }

    @ViewBuilder private func faceView(centered: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(screen.enrolling ? "얼굴 등록" : service).font(.title.bold()).tracking(-0.9)
            Spacer()
            TimelineView(.periodic(from: .now,by: 1)) { context in
                Text(KioskTime.clock(context.date)).font(.headline.monospacedDigit())
            }
        }
        if success {
            VStack(spacing: 18) {
                Image(systemName: "checkmark.circle.fill").font(.system(size: 70))
                if let greeting = screen.greeting, reason == "attended", phase == .active, !recorded {
                    Text(greeting).font(.title.bold()).tracking(-0.7).foregroundStyle(Palette.ink)
                        .multilineTextAlignment(.center).lineLimit(4).minimumScaleFactor(0.72)
                        .privacySensitive().padding(.horizontal,20)
                }
                Text(KioskTime.clock(recordedAt, seconds: true)).font(.title.monospacedDigit())
            }.foregroundStyle(Palette.green).frame(maxWidth: .infinity,maxHeight: .infinity)
                .background(Palette.green.opacity(0.075),in: RoundedRectangle(cornerRadius: 23))
        } else {
            CameraWindow(session: kiosk.session,active: kiosk.cameraIssue == nil && screen.paired &&
                            !configuring && !["blocked","wiped"].contains(reason),
                         highlight: reason == "scanning" || holding,
                         message: screen.paired ? "카메라 대기 중" : "사업장 연결 대기",direction: turn,fullFrame:centered)
        }
        if screen.enrolling && !screen.percentages.isEmpty {
            CaptureMeters(titles: ["정면","왼쪽","오른쪽"],values: screen.percentages)
        }
        let singleLine = centered && !success && kiosk.cameraIssue == nil
        VStack(spacing: 9) {
            Text(holding && turn != nil ? "그대로 잠시 멈춰 주세요" : instructions[reason] ?? "얼굴을 확인할 수 없습니다").font(singleLine ? .title.bold() : .title2.bold())
                .lineLimit(singleLine ? 1 : nil).minimumScaleFactor(0.65)
                .tracking(-0.6).foregroundStyle(success ? Palette.green : Palette.ink)
            if !singleLine { Text(hint).font(.subheadline).foregroundStyle(Palette.muted) }
        }.multilineTextAlignment(.center).frame(minHeight: singleLine ? 52 : 76)
        if !screen.paired {
            Button("단말 연결") { kiosk.beginEditing(); configuring = true }.buttonStyle(MainAction())
        } else if kiosk.cameraIssue != nil {
            Button(reason == "permission" ? "설정 열기" : "카메라 시작") { kiosk.cameraAccess() }.buttonStyle(MainAction())
        }
    }
}

private extension View {
    @ViewBuilder
    func managementPanel<Content: View>(isPresented: Binding<Bool>, onDismiss: @escaping () -> Void,
                                        @ViewBuilder content: @escaping () -> Content) -> some View {
        // Choose the presentation once per device. Changing orientation must
        // not dismiss the panel and revoke the current administrator grant.
        if UIDevice.current.userInterfaceIdiom == .pad {
            fullScreenCover(isPresented:isPresented,onDismiss:onDismiss,content:content)
        } else {
            sheet(isPresented:isPresented,onDismiss:onDismiss,content:content)
        }
    }
}

private struct OperatorPanel: View {
    @ObservedObject var kiosk: Kiosk
    private var faceSetupMessage: String {
        switch kiosk.screen.services.faceStatus {
        case "model": return "이 지점에 승인된 얼굴 인식 모델이 필요합니다. 모델을 설정한 뒤 단말 승인을 확인해 주세요."
        case "device": return "단말의 얼굴 인증 승인이 필요합니다. 앱 버전과 기기 승인 상태를 확인해 주세요."
        default: return "기기와 얼굴 인식 모델 검증이 끝나면 얼굴 등록을 이용할 수 있습니다."
        }
    }
    @Environment(\.dismiss) private var dismiss
    @State private var raw = ""
    @State private var name = ""
    @State private var affiliation = ""
    @State private var consent = ""
    @State private var focus: String?
    @State private var answers = [String:String]()
    @State private var enroll = false
    @State private var account = AssistedMember()
    #if MVPASS_FACE_TRIAL
    @State private var pilotTask: PilotTask?
    #endif
    private enum Page { case dashboard, signup, ticket }
    @State private var page: Page = .dashboard
    @State private var timer = UUID()

    private func reset() {
        focus = nil
        raw = ""
        name = ""
        affiliation = ""
        answers.removeAll()
        consent = ""
        account = AssistedMember()
        enroll = false
        page = .dashboard
    }

    private var connection: FormEntry {
        FormEntry(field:DeskPage.Field(key:"@configuration",label:"단말 연결 정보",type:"invite",
                  hint:"",initial:"",options:[],required:true),value:$raw)
    }

    private var accountInputs: [FormEntry] {
        func field(_ key: String, _ label: String, _ value: Binding<String>, password: Bool) -> FormEntry {
            FormEntry(field:DeskPage.Field(key:key,label:label,type:password ? "password" : "login",
                                          hint:"",initial:"",options:[],required:password),value:value)
        }
        var items = [field("@memberLogin","회원 아이디",$account.login,password:false)]
        if !account.login.isEmpty {
            items.append(field("@memberPassword","회원 비밀번호",$account.password,password:true))
            items.append(field("@memberRepeat","회원 비밀번호 확인",$account.confirmation,password:true))
        }
        return items
    }

    private func inputs(_ grant: RegistrationGrant) -> [FormEntry] {
        var items: [FormEntry] = [.text("@name","이름",$name),.text("@affiliation","소속",$affiliation)]
        if grant.canIssueMember { items += accountInputs }
        for field in grant.form.fields {
            items.append(FormEntry(field:field,value:Binding(get:{ answers[field.key,default:""] },
                                                         set:{ answers[field.key] = $0 })))
        }
        if grant.biometric && enroll { items.append(.text("@consent","별도 동의 증빙 번호",$consent)) }
        return items
    }

    @ViewBuilder private func registration(_ grant: RegistrationGrant) -> some View {
        let items = inputs(grant)
        Section {
            LabeledContent("사업장",value: grant.site)
            LabeledContent("이용 종료") {
                Text(KioskTime.validUntil(grant.validUntil))
            }
        }
        Section {
            ForEach(items.prefix(2)) { item in
                DeskControl(field:item.field,value:item.value,focus:$focus).id(item.id)
            }
        } header: { Text("사용자 정보") }
        if grant.canIssueMember {
            Section {
                ForEach(accountInputs) { item in
                    DeskControl(field:item.field,value:item.value,focus:$focus).id(item.id)
                }
            } header: { Text("회원 로그인 계정") }
            footer: {
                if let message = account.problem {
                    Text(message).foregroundStyle(Palette.warning)
                } else if account.login.isEmpty {
                    Text("아이디를 비워 두면 사용자 명부에만 등록됩니다.")
                }
            }
            .privacySensitive()
            .onChange(of:account.login) { login in
                if login.isEmpty { account = AssistedMember() }
            }
        }
        if !grant.form.fields.isEmpty || !grant.form.instructions.isEmpty {
            Section {
                if !grant.form.instructions.isEmpty { Text(grant.form.instructions) }
                ForEach(items.dropFirst(2 + (grant.canIssueMember ? accountInputs.count : 0)).prefix(grant.form.fields.count)) { item in
                    DeskControl(field:item.field,value:item.value,focus:$focus).id(item.id)
                }
            } header: { Text("기관 가입 항목") }
            footer: {
                if let problem = grant.form.problem(answers) {
                    Text(problem).foregroundStyle(Palette.warning)
                }
            }.privacySensitive()
        }
        if grant.biometric {
            Section {
                Toggle("얼굴도 함께 등록",isOn:$enroll).onChange(of:enroll) { _ in focus = nil }
                if enroll, let item = items.last {
                    DeskControl(field:item.field,value:item.value,focus:$focus).id(item.id)
                }
            } footer: { Text("본인 확인과 생체정보 별도 동의가 끝난 경우에만 얼굴을 등록하세요.") }
        } else if grant.panel?.face == true {
            Section { Text("사용자 정보만 등록합니다. 기기와 모델 검증이 끝나면 얼굴을 등록할 수 있습니다.") }
        }
        Button(enroll ? "정보 저장 후 촬영" : "사용자 등록") {
            kiosk.register(name: name.clean,affiliation: affiliation.clean,consent: enroll ? consent.clean : nil,
                           answers:answers,member:account)
            focus = nil
            account = AssistedMember()
        }.disabled(account.problem != nil || grant.form.problem(answers) != nil || !name.validRegistrationField || !affiliation.validRegistrationField ||
                   (enroll && (!grant.biometric || !consent.validRegistrationField)) || kiosk.submitting)
    }

    @ViewBuilder private func dashboard(_ grant: RegistrationGrant) -> some View {
        Section {
            if grant.purpose != "access" {
                Button { page = .signup } label: {
                    Label("사용자 등록", systemImage:"person.badge.plus").font(.title3.weight(.semibold)).frame(maxWidth:.infinity,minHeight:64,alignment:.leading)
                }
            }
            if grant.biometric {
                Button { page = .ticket } label: {
                    Label("기존 사용자 얼굴 등록",systemImage:"faceid").font(.title3.weight(.semibold)).frame(maxWidth:.infinity,minHeight:64,alignment:.leading)
                }
            } else if grant.panel?.face == true {
                #if MVPASS_FACE_TRIAL
                if kiosk.screen.services.pilotEnabled {
                    Toggle("환영 화면에서 자동 출석",isOn:Binding(
                        get:{ kiosk.automaticPermit != nil },set:kiosk.automaticAttendance
                    ))
                    .disabled(!kiosk.screen.online || (kiosk.automaticPermit == nil &&
                        AVCaptureDevice.authorizationStatus(for:.video) != .authorized))
                    .accessibilityIdentifier("pilot.automatic")
                    Text("얼굴 등록 후 켤 수 있습니다. 카메라가 비면 다음 분의 얼굴을 확인합니다. 앱을 닫거나 연결이 끊기면 꺼집니다.")
                        .font(.footnote).foregroundStyle(Palette.muted)
                    Button { pilotTask = .enrollment } label: {
                        Label("회원 얼굴 등록",systemImage:"faceid").font(.title3.weight(.semibold)).frame(maxWidth:.infinity,minHeight:58,alignment:.leading)
                    }
                    Button { pilotTask = .withdrawal } label: {
                        Label("얼굴 등록 철회",systemImage:"person.crop.circle.badge.minus").frame(maxWidth:.infinity,minHeight:52,alignment:.leading)
                    }
                } else {
                    Label(faceSetupMessage,systemImage:"faceid").foregroundStyle(Palette.muted)
                }
                #else
                Label(faceSetupMessage,systemImage:"faceid").foregroundStyle(Palette.muted)
                #endif
            }
        } header: { Text("회원 관리").font(.headline) }
        Section {
            LabeledContent("사업장",value:grant.site)
            if let state = grant.panel {
                LabeledContent("기기",value:state.name)
                if let checks = state.checks { LabeledContent("오늘 출석",value:"\(checks)건") }
                if let requests = state.requests { LabeledContent("오늘 현장 접수",value:"\(requests)건") }
                Button { kiosk.manage(.inspect) } label: {
                    Label("기기 동기화", systemImage:"arrow.triangle.2.circlepath").font(.title3.weight(.semibold)).frame(maxWidth:.infinity,minHeight:64,alignment:.leading)
                }
            }
        } header: { Text("이 기기의 운영 현황").font(.headline) }
        Section {
            if let error = kiosk.operatorError { Text(error).foregroundStyle(.red) }
            LabeledContent("설치된 앱", value:Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "MVPASS")
            if let version = kiosk.screen.appVersion {
                Button { kiosk.installUpdate() } label: {
                    Label("앱 업데이트 설치 · "+version, systemImage:"arrow.down.app")
                        .font(.title3.weight(.semibold)).frame(maxWidth:.infinity,minHeight:64,alignment:.leading)
                }.disabled(kiosk.submitting)
            }
        } header: { Text("앱 버전").font(.headline) }
          footer: { if kiosk.screen.appVersion != nil { Text("기기에서 설치를 승인하면 앱이 종료될 수 있습니다. 설치가 끝나면 다시 열어 주세요.") } }
        if let state = grant.panel, state.requests != nil {
            Section {
                if state.siteEnabled {
                    Button { kiosk.manage(state.paused ? .resume : .pause) } label: {
                        Label(state.paused ? "이 기기 현장 접수 재개" : "이 기기 현장 접수 중지",
                              systemImage:state.paused ? "play.circle" : "pause.circle").font(.title3.weight(.semibold)).frame(maxWidth:.infinity,minHeight:64,alignment:.leading)
                    }
                } else { Text("사업장에서 현장 접수가 꺼져 있습니다.") }
            } footer: { Text("현장 접수를 중지해도 출석과 다른 기기의 접수는 유지됩니다.") }
        }
        Section { Text("관리자 메뉴는 인증 후 최대 3분간 열려 있습니다.").font(.footnote).foregroundStyle(Palette.muted) }.listRowBackground(Color.clear)
    }

    var body: some View {
        NavigationStack {
            GeometryReader { bounds in
                let split = focus != nil && bounds.size.width >= 860 && bounds.size.width > bounds.size.height
                let layout = split ? AnyLayout(HStackLayout(spacing:8)) : AnyLayout(VStackLayout(spacing:0))
                layout {
                    ScrollViewReader { proxy in
                        form.font(.title3)
                            .environment(\.defaultMinListRowHeight,58)
                            .followField(focus,proxy:proxy)
                            .onChange(of:bounds.size) { _ in
                                if let focus { DispatchQueue.main.async { proxy.scrollTo(focus,anchor:.center) } }
                            }
                    }
                    if let key = focus, !kiosk.screen.paired {
                        FormDock(inputs:[connection],active:key,focus:$focus,korean:false,touch:{}).id(key)
                            .padding(.horizontal,16).frame(width:split ? min(720,bounds.size.width*0.59) : nil)
                    } else if let key = focus, page == .signup, let grant = kiosk.authorization {
                        FormDock(inputs:inputs(grant),active:key,focus:$focus,korean:true,touch:{}).id(key)
                            .padding(.horizontal,16).frame(width:split ? min(720,bounds.size.width*0.59) : nil)
                    }
                }
                .frame(maxWidth:split ? 1220 : 800,maxHeight:.infinity)
                .frame(maxWidth:.infinity,maxHeight:.infinity)
            }
            .background(Color(.systemGroupedBackground))
            .privacySensitive()
            .disabled(kiosk.submitting)
            .accessibilityHidden(kiosk.submitting)
            .opacity(kiosk.submitting ? 0 : 1)
            .overlay {
                if kiosk.submitting { KioskSkeleton(page == .signup ? .result : .management).padding(24) }
            }
            .navigationTitle(page == .signup ? "사용자 등록" : page == .ticket ? "얼굴 등록" : "관리자 메뉴")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if page != .dashboard { Button("관리자 메뉴로") { reset() }.disabled(kiosk.submitting) }
                    else { Button(kiosk.authorization == nil ? "닫기" : "잠그고 나가기") { dismiss() } }
                }
            }
            #if MVPASS_FACE_TRIAL
            .fullScreenCover(item:$pilotTask, onDismiss:{ kiosk.endEditing(); dismiss() }) { task in
                if let permit = kiosk.screen.services.pilot {
                    PilotPanel(kiosk:kiosk,permit:permit,task:task) { pilotTask = nil }
                        .frame(maxWidth:.infinity,maxHeight:.infinity)
                        .foregroundStyle(Palette.ink)
                        .interactiveDismissDisabled()
                } else {
                    Text("기기의 얼굴 등록 권한이 만료됐습니다.").onAppear { pilotTask = nil }
                }
            }
            #endif
            .onChange(of: kiosk.registered) { value in if value { dismiss() } }
            .onChange(of: kiosk.authorization?.expires) { expiry in
                reset()
                timer = UUID()
                guard let expiry else { return }
                let token = timer
                DispatchQueue.main.asyncAfter(deadline: .now()+Double(min(180,max(0,expiry-epoch())))) {
                    #if MVPASS_FACE_TRIAL
                    // The panel checks both credentials again before saving.
                    // The operator menu remains inaccessible during capture.
                    if pilotTask == .enrollment { return }
                    #endif
                    if timer == token { kiosk.endEditing(); dismiss() }
                }
            }
            .onDisappear { reset(); timer = UUID() }
        }
    }

    private var form: some View {
        Form {
            if !kiosk.screen.paired {
                Section {
                    DeskControl(field:connection.field,value:$raw,focus:$focus).id(connection.id)
                    PasteButton(payloadType:String.self) { items in
                        guard let first = items.first, first.count <= 16384 else { return }
                        focus = nil
                        raw = first.clean
                    }.buttonStyle(.borderless)
                } footer: {
                    Text("관리자 웹에서 이 단말에 발급한 일회용 연결 정보를 붙여 넣어 주세요.")
                }
                Button("사업장 연결") { kiosk.pair(raw); raw = ""; dismiss() }.disabled(raw.clean.isEmpty)
            } else if let grant = kiosk.authorization {
                switch page {
                case .dashboard: dashboard(grant)
                case .signup: registration(grant)
                case .ticket:
                    Section {
                        OperatorPad(value:$raw,busy:kiosk.submitting,failure:nil,ticket:true) { code in
                            kiosk.pair(code)
                            raw = ""
                            dismiss()
                        }
                    } footer: { Text("관리자 웹에서 본인 확인과 별도 동의를 마친 사용자의 코드를 입력하세요.") }
                }
            } else {
                Section {
                    OperatorPad(value:$raw,busy:kiosk.submitting,failure:kiosk.operatorError) { key in
                        kiosk.unlock(key)
                    }.padding(.vertical,8)
                } footer: { Text("관리자 웹의 키오스크 상세 화면에서 이 단말의 키를 발급하세요.") }
            }
        }
    }
}
