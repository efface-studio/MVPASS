import SwiftUI

struct TerminalHome: View {
    @ObservedObject var kiosk: Kiosk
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
            ServiceEntry(kiosk:kiosk)
        case .desk, .receipt:
            if let page = kiosk.deskPage {
                DeskView(kiosk:kiosk,page:page).id(kiosk.deskVersion)
            }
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
            KioskTile(title:title,icon:image,wide:wide,large:true)
        }.buttonStyle(KioskMenuStyle()).accessibilityLabel(step == .login ? "회원 아이디로 로그인" : title)
    }

    private func service(_ entry: DeskShortcut, wide: Bool) -> some View {
        Button { kiosk.startService(entry) } label: {
            KioskTile(title:entry.title,icon:entry.icon,wide:wide)
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }

    private func deskLink(_ title: String, _ image: String, _ destination: DeskShortcut?) -> some View {
        Button { kiosk.startService(destination) } label: {
            Label(title,systemImage:image).font(.title3.weight(.semibold))
                .frame(maxWidth:.infinity,minHeight:72).contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }
}

struct KioskTile: View {
    let title: String
    let icon: String
    let wide: Bool
    var large = false
    var horizontal = false
    @Environment(\.kioskBrand) private var brand

    var body: some View {
        let layout = horizontal ? AnyLayout(HStackLayout(spacing:18)) : AnyLayout(VStackLayout(spacing:wide ? 22 : 14))
        layout {
            Image(systemName:icon)
                .font(.system(size:wide ? (large ? 68 : 48) : (horizontal ? 36 : 40),weight:.medium))
                .foregroundStyle(large ? brand.ink : Palette.ink).accessibilityHidden(true)
                .frame(height:wide ? (large ? 78 : 54) : 46)
            Text(title).font(wide ? .system(size:large ? 26 : 23,weight:.bold) : .headline)
                .multilineTextAlignment(.center).fixedSize(horizontal:false,vertical:true)
        }
        .padding(.vertical,14).padding(.horizontal,8)
        .frame(maxWidth:.infinity,minHeight:wide ? (large ? 212 : 158) : (horizontal ? 102 : 136))
        .overlay { RoundedRectangle(cornerRadius:18,style:.continuous).strokeBorder(Palette.line,lineWidth:1.6) }
        .contentShape(Rectangle())
    }
}

struct KioskMenuStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(Palette.ink)
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.6 : 1)
            .background(configuration.isPressed ? Palette.paper : Color.clear, in:RoundedRectangle(cornerRadius:14))
    }
}

extension DeskShortcut {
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

    @Environment(\.kioskBrand) private var brand
    private var purpose: String {
        kiosk.serviceIntent ? kiosk.shortcut?.title ?? "현장 접수" : "출석 체크"
    }

    var body: some View {
        GeometryReader { frame in
            let wide = frame.size.width >= 540
            ScrollView {
                VStack(alignment:.leading,spacing:wide ? 30 : 20) {
                    VStack(alignment:.leading,spacing:wide ? 12 : 8) {
                        Text(purpose).font(wide ? .title2.weight(.semibold) : .headline)
                            .foregroundStyle(brand.ink)
                        Text("회원 로그인").font(wide ? .system(size:42,weight:.bold) : .title.bold())
                            .tracking(-1).accessibilityAddTraits(.isHeader)
                        Text(kiosk.serviceIntent ? "회원 웹에서 사용하는 아이디와 비밀번호를 입력해 주세요." : "회원 웹과 같은 아이디와 비밀번호로 출석합니다.")
                            .font(wide ? .title3 : .body).foregroundStyle(Palette.muted)
                            .fixedSize(horizontal:false,vertical:true)
                    }.padding(.bottom,wide ? 8 : 0)

                    VStack(alignment:.leading,spacing:12) {
                        Text("아이디").font(wide ? .title2.bold() : .headline)
                        TextField("아이디",text:$login,prompt:Text("아이디 입력").foregroundColor(Palette.muted))
                            .keyboardType(.asciiCapable).focused($focus,equals:.account)
                            .submitLabel(.next).onSubmit { focus = .secret }
                            .modifier(KioskInput(wide:wide,active:focus == .account))
                            .contentShape(Rectangle()).onTapGesture { focus = .account }
                        if !login.isEmpty && !AttendanceOptions.validLogin(login.clean) {
                            Text("아이디는 영문, 숫자, 점, 밑줄, 붙임표로 64자까지 입력할 수 있어요.")
                                .font(wide ? .body : .callout).foregroundStyle(Palette.warning)
                        }
                    }
                    VStack(alignment:.leading,spacing:12) {
                        Text("비밀번호").font(wide ? .title2.bold() : .headline)
                        SecureField("비밀번호",text:$password,prompt:Text("비밀번호 입력").foregroundColor(Palette.muted))
                            .focused($focus,equals:.secret).submitLabel(.go).onSubmit(send)
                            .modifier(KioskInput(wide:wide,active:focus == .secret))
                            .contentShape(Rectangle()).onTapGesture { focus = .secret }
                    }
                    VStack(spacing:wide ? 18 : 12) {
                        Button(action:send) {
                            Text(kiosk.serviceIntent ? "로그인하고 계속" : "로그인하고 출석")
                                .font(wide ? .system(size:26,weight:.bold) : .title3.bold())
                                .frame(maxWidth:.infinity,minHeight:wide ? 86 : 64)
                                .foregroundStyle(valid ? brand.label : Palette.muted)
                                .background(valid ? brand.fill : Palette.line, in:RoundedRectangle(cornerRadius:14))
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain).disabled(!valid)
                        Label("입력한 정보는 저장하지 않습니다.",systemImage:"lock")
                            .font(wide ? .title3 : .callout).foregroundStyle(Palette.muted)
                    }.padding(.top,wide ? 6 : 0)
                }.textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.oneTimeCode)
                    .privacySensitive().padding(.vertical,wide ? 32 : 12)
                    .frame(maxWidth:700)
                    .frame(maxWidth:.infinity,minHeight:frame.size.height)
            }.scrollDismissesKeyboard(.interactively)
        }
        DeskFooter(kiosk:kiosk,back:kiosk.serviceIntent,done:false)
            .onChange(of:login) { _ in kiosk.touch() }
            .onChange(of:password) { _ in kiosk.touch() }
            .onDisappear { login = ""; password = "" }
    }
}

struct KioskInput: ViewModifier {
    let wide: Bool
    let active: Bool
    @Environment(\.kioskBrand) private var brand

    func body(content: Content) -> some View {
        content.font(wide ? .system(size:26) : .title3)
            .padding(.horizontal,wide ? 22 : 16).padding(.vertical,12)
            .frame(maxWidth:.infinity,minHeight:wide ? 84 : 62,alignment:.leading)
            .overlay {
                RoundedRectangle(cornerRadius:12)
                    .strokeBorder(active ? brand.ink : Palette.muted.opacity(0.65),lineWidth:active ? 2.5 : 1.3)
                    .allowsHitTesting(false)
            }
    }
}
