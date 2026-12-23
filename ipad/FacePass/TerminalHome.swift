import SwiftUI

struct TerminalHome: View {
    @ObservedObject var kiosk: Kiosk
    @Environment(\.kioskBrand) private var brand
    private var screen: Screen { kiosk.screen }
    private var options: AttendanceOptions { screen.services }

    var body: some View {
        switch kiosk.step {
        case .home:
            GeometryReader { proxy in
                let wide = proxy.size.width >= 560
                ScrollView {
                    VStack(alignment:.leading, spacing:wide ? 30 : 18) {
                        VStack(alignment:.leading, spacing:10) {
                            Text(options.heading).font(wide ? .title3.weight(.medium) : .headline).foregroundStyle(Palette.muted)
                            Text(options.shortcuts.isEmpty ? "출석 방법을 선택하세요" : "이용할 서비스를 선택하세요")
                                .font(wide ? .largeTitle.bold() : .title2.bold()).tracking(-0.9)
                        }
                        if screen.state == "ready" || options.face || options.qr || options.login {
                            VStack(alignment:.leading, spacing:12) {
                                if !options.shortcuts.isEmpty { sectionTitle("출석 체크") }
                                HStack(spacing:12) {
                                    if screen.state == "ready" || options.face {
                                        method("얼굴인식","faceid",.face,wide)
                                    }
                                    if options.qr {
                                        method("QR 출석","qrcode.viewfinder",.qr,wide).disabled(!screen.online)
                                    }
                                    if options.login && (wide || (!options.qr && !options.face && screen.state != "ready")) {
                                        method("회원 로그인","person.crop.circle",.login,wide).disabled(!screen.online)
                                    }
                                }
                                if !wide && options.login && (options.qr || options.face || screen.state == "ready") {
                                    Button { kiosk.choose(.login) } label: {
                                        Label("회원 아이디로 로그인",systemImage:"person.crop.circle")
                                    }.buttonStyle(MainAction()).disabled(!screen.online)
                                }
                            }
                        }
                        if !options.shortcuts.isEmpty {
                            Divider()
                            VStack(alignment:.leading, spacing:12) {
                                sectionTitle("이용 신청")
                                let count = options.shortcuts.count
                                let columns = wide && count == 3 ? 3 : min(count,2)
                                LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:12),count:columns),spacing:12) {
                                    ForEach(options.shortcuts,id:\.rawValue) { entry in
                                        service(entry,wide:wide)
                                    }
                                }
                            }
                            Divider()
                            HStack(spacing:12) {
                                deskLink("신청 내역","doc.text.magnifyingglass",.history)
                                Divider().frame(height:30)
                                deskLink("현장 접수","person.2",nil)
                            }
                        }
                        if !screen.online {
                            Text("회원 확인과 현장 접수는 인터넷 연결이 필요합니다.")
                                .foregroundStyle(Palette.warning)
                        }
                    }
                    .padding(.vertical,18)
                    .frame(maxWidth: 700)
                    .frame(maxWidth:.infinity,minHeight:proxy.size.height)
                }
            }
        case .service:
            Spacer()
            Text(kiosk.shortcut?.title ?? "현장 접수").font(.title.bold())
            Text("본인 확인 방법을 선택하세요. 일반 출석은 기록되지 않습니다.")
                .multilineTextAlignment(.center).foregroundStyle(Palette.muted)
            if options.login {
                Button("회원 로그인") { kiosk.choose(.login) }.buttonStyle(MainAction())
            }
            if options.qr {
                Button("회원 QR로 확인") { kiosk.choose(.qr) }.buttonStyle(MainAction())
            }
            Button(kiosk.shortcut == .history ? "접수번호로 조회" : "비회원으로 계속") {
                kiosk.openDesk()
            }.buttonStyle(MainAction())
            Spacer()
            home
        case .desk, .receipt:
            if let page = kiosk.deskPage { DeskView(kiosk:kiosk,page:page) }
            home
        case .face: EmptyView()
        case .login: MemberLogin(kiosk:kiosk)
        case .qr:
            Text("회원 QR을 카메라에 보여 주세요").font(.title2.bold()).multilineTextAlignment(.center)
            if kiosk.cameraIssue == nil {
                Feed(session:kiosk.session).accessibilityHidden(true)
                    .overlay {
                        RoundedRectangle(cornerRadius: 24).stroke(.white,lineWidth: 3)
                            .aspectRatio(1,contentMode:.fit).padding(32)
                    }.clipShape(RoundedRectangle(cornerRadius:20))
                Text("회원 웹에 로그인하고 QR 코드 생성을 눌러 주세요.")
                    .foregroundStyle(Palette.muted).multilineTextAlignment(.center)
            } else {
                Spacer()
                Text("전면 카메라를 켜 주세요.").font(.headline)
                Button("카메라 설정") { kiosk.cameraAccess() }.buttonStyle(MainAction())
                Spacer()
            }
            home
        case .sending:
            ProgressView("확인하고 있습니다").frame(maxHeight:.infinity)
        case let .done(message,name,time):
            Spacer()
            Image(systemName:"checkmark.circle.fill").font(.system(size:74)).foregroundStyle(Palette.green)
            Text(message).font(.title2.bold()).foregroundStyle(Palette.green)
            Text(name).privacySensitive().font(.title.bold()).multilineTextAlignment(.center)
                .lineLimit(4).minimumScaleFactor(0.7)
            Text(KioskTime.checkIn(time))
                .font(.title3.monospacedDigit()).foregroundStyle(Palette.muted)
            Spacer()
            Button("다음 사람 출석") { kiosk.choose(.home) }.buttonStyle(MainAction())
        case .error(let text):
            Spacer()
            Image(systemName:"exclamationmark.circle").font(.system(size:50)).foregroundStyle(Palette.warning)
            Text(text).font(.title2.bold()).multilineTextAlignment(.center)
            Spacer()
            home
        }
    }

    private var home: some View {
        Button("처음으로") { kiosk.choose(.home) }.frame(minHeight:44)
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text).font(.title3.weight(.semibold)).foregroundStyle(Palette.muted).accessibilityAddTraits(.isHeader)
    }

    private func method(_ title: String, _ image: String, _ step: AttendanceStep, _ wide: Bool) -> some View {
        Button { kiosk.choose(step) } label: {
            VStack(spacing:wide ? 24 : 16) {
                Image(systemName:image).font(.system(size:wide ? 84 : 53,weight:.medium))
                    .foregroundStyle(brand.ink).accessibilityHidden(true)
                Text(title).font(wide ? .title.bold() : .title3.bold())
            }.frame(maxWidth:.infinity,minHeight:wide ? 222 : 140)
                .contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle()).accessibilityLabel(step == .login ? "회원 아이디로 로그인" : title)
    }

    private func service(_ entry: DeskShortcut, wide: Bool) -> some View {
        Button { kiosk.startService(entry) } label: {
            VStack(spacing:14) {
                Image(systemName:entry.icon).font(.system(size:wide ? 50 : 33, weight:.regular))
                    .frame(height:wide ? 62 : 42).accessibilityHidden(true)
                Text(entry.title).font(wide ? .title2.bold() : .headline)
            }
            .frame(maxWidth:.infinity,minHeight:wide ? 162 : 110)
            .contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }

    private func deskLink(_ title: String, _ image: String, _ destination: DeskShortcut?) -> some View {
        Button { kiosk.startService(destination) } label: {
            Label(title,systemImage:image).font(.title3.weight(.semibold))
                .frame(maxWidth:.infinity,minHeight:72).contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }
}

private struct KioskMenuStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(Palette.ink)
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.6 : 1)
            .background(configuration.isPressed ? Palette.paper : Color.clear, in:RoundedRectangle(cornerRadius:14))
    }
}

private extension DeskShortcut {
    var icon: String {
        switch self {
        case .room: return "door.left.hand.open"
        case .visitor: return "calendar.badge.plus"
        case .item: return "shippingbox"
        case .history: return "doc.text.magnifyingglass"
        }
    }
}

private struct MemberLogin: View {
    @ObservedObject var kiosk: Kiosk
    @State private var login = ""
    @State private var password = ""
    @FocusState private var focus: Field?
    enum Field { case account, secret }

    private var valid: Bool {
        AttendanceOptions.validLogin(login.clean) && (1...256).contains(password.count)
    }

    private func send() {
        guard valid else { return }
        focus = nil
        kiosk.login(login.clean,password)
        login = ""
        password = ""
    }

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:12) {
                Text("회원 로그인").font(.title.bold())
                Text(kiosk.serviceIntent ? "본인 확인 후 현장 접수와 신청 내역을 이용합니다." : "회원 웹과 같은 아이디와 비밀번호로 출석합니다.")
                    .foregroundStyle(Palette.muted).padding(.bottom,16)
                Text("아이디").font(.headline)
                TextField("아이디 입력",text:$login).keyboardType(.asciiCapable)
                    .focused($focus,equals:.account).submitLabel(.next).onSubmit { focus = .secret }
                    .padding().background(Palette.paper,in:RoundedRectangle(cornerRadius:12))
                if !login.isEmpty && !AttendanceOptions.validLogin(login.clean) {
                    Text("영문, 숫자, 점, 밑줄, 붙임표로 64자 이내로 입력하세요.").font(.footnote)
                        .foregroundStyle(Palette.warning)
                }
                Text("비밀번호").font(.headline).padding(.top,6)
                SecureField("비밀번호 입력",text:$password)
                    .focused($focus,equals:.secret).submitLabel(.go).onSubmit(send)
                    .padding().background(Palette.paper,in:RoundedRectangle(cornerRadius:12))
                Button(kiosk.serviceIntent ? "로그인하고 접수 메뉴 열기" : "로그인하고 출석",action:send).buttonStyle(MainAction()).disabled(!valid).padding(.top,12)
                Text("입력한 정보는 저장하지 않습니다. 60초 동안 입력이 없으면 처음으로 돌아갑니다.")
                    .font(.footnote).foregroundStyle(Palette.muted)
                Button("취소") { kiosk.choose(.home) }.frame(maxWidth:.infinity,minHeight:48)
            }.textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.oneTimeCode)
                .privacySensitive().frame(maxWidth:460).frame(maxWidth:.infinity).padding(.vertical,12)
        }
        .onChange(of:login) { _ in kiosk.touch() }
        .onChange(of:password) { _ in kiosk.touch() }
        .onDisappear { login = ""; password = "" }
    }
}
