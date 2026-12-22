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
                ScrollView {
                    VStack(spacing: 26) {
                        VStack(spacing: 10) {
                            Text(options.heading).font(.headline).foregroundStyle(Palette.muted)
                            Text(options.kinds.isEmpty ? "출석 방법을 선택하세요" : "이용할 서비스를 선택하세요").font(.title.bold()).tracking(-0.8)
                        }.multilineTextAlignment(.center)
                        if screen.state == "ready" || options.face || options.qr {
                            HStack(spacing: 12) {
                                if screen.state == "ready" || options.face {
                                    method("얼굴인식","faceid",.face)
                                }
                                if options.qr {
                                    method("QR 출석","qrcode.viewfinder",.qr).disabled(!screen.online)
                                }
                            }
                        }
                        if options.login {
                            Button { kiosk.choose(.login) } label: {
                                Label("회원 아이디로 로그인",systemImage: "person.crop.circle")
                            }.buttonStyle(MainAction()).disabled(!screen.online)
                        }
                        if !options.kinds.isEmpty {
                            Divider()
                            Button { kiosk.choose(.service) } label: {
                                Label("현장 접수 · 내역 확인",systemImage:"list.clipboard")
                                    .frame(maxWidth:.infinity,minHeight:56)
                            }.buttonStyle(.bordered).font(.title3.bold()).disabled(!screen.online)
                        }
                        if !screen.online {
                            Text("회원 확인과 현장 접수는 인터넷 연결이 필요합니다.")
                                .foregroundStyle(Palette.warning)
                        }
                    }.frame(maxWidth: 520).frame(maxWidth: .infinity,minHeight: proxy.size.height)
                }
            }
        case .service:
            Spacer()
            Text("현장 접수").font(.title.bold())
            Text("일반 출석과 별도로 처리합니다.").foregroundStyle(Palette.muted)
            if options.login {
                Button("회원 로그인") { kiosk.choose(.login) }.buttonStyle(MainAction())
            }
            if options.qr {
                Button("회원 QR로 확인") { kiosk.choose(.qr) }.buttonStyle(MainAction())
            }
            Button("비회원 접수 · 접수번호 조회") { kiosk.openDesk() }.buttonStyle(MainAction())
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
            Text(Date(timeIntervalSince1970:Double(time)),format:.dateTime.month().day().hour().minute().second())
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

    private func method(_ title: String, _ image: String, _ step: AttendanceStep) -> some View {
        Button { kiosk.choose(step) } label: {
            VStack(spacing:14) {
                Image(systemName:image).font(.system(size:56)).accessibilityHidden(true)
                Text(title).font(.title3.bold())
            }.frame(maxWidth:.infinity,minHeight:162).background(brand.fill.opacity(0.06),
                                                               in:RoundedRectangle(cornerRadius:20))
        }.accessibilityLabel(title)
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
