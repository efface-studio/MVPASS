import SwiftUI

struct TerminalHome: View {
    @Environment(\.visitor) private var t
    @ObservedObject var kiosk: Kiosk
    private var screen: Screen { kiosk.screen }
    private var options: AttendanceOptions { screen.services }

    var body: some View {
        switch kiosk.step {
        case .home:
            GeometryReader { proxy in
                let wide = proxy.size.width >= 560
                ScrollView {
                    VStack(alignment:.leading, spacing:wide ? 22 : 16) {
                        LanguageBar(kiosk:kiosk,width:min(proxy.size.width,700))
                        VStack(alignment:.leading, spacing:10) {
                            Text(options.heading).font(wide ? .title3.weight(.medium) : .headline).foregroundStyle(Palette.muted)
                            Text(t(options.shortcuts.isEmpty ? "출석 방법을 선택하세요" : "이용할 서비스를 선택하세요"))
                                .font(wide ? .largeTitle.bold() : .title2.bold()).tracking(-0.9)
                            if kiosk.largeText {
                                Text(t("원하는 메뉴를 누르면 다음 단계가 표시돼요.")).foregroundStyle(Palette.muted)
                            }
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
                                        Label(t("회원 아이디로 로그인"),systemImage:"person.crop.circle")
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
                        }
                        if options.guestDesk {
                            Divider()
                            HStack(spacing:12) {
                                deskLink("신청 내역","doc.text.magnifyingglass",.history)
                                Divider().frame(height:30)
                                deskLink("현장 접수","person.2",nil)
                            }
                        }
                        if !screen.online {
                            Text(t("회원 확인과 현장 접수는 인터넷 연결이 필요합니다."))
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
            Text(t("회원 QR을 카메라에 보여 주세요")).font(.title2.bold()).multilineTextAlignment(.center)
            if kiosk.cameraIssue == nil {
                Feed(session:kiosk.session).accessibilityHidden(true)
                    .overlay {
                        RoundedRectangle(cornerRadius: 24).stroke(.white,lineWidth: 3)
                            .aspectRatio(1,contentMode:.fit).padding(32)
                    }.clipShape(RoundedRectangle(cornerRadius:20))
                Text(t("회원 웹에 로그인하고 QR 코드 생성을 눌러 주세요."))
                    .foregroundStyle(Palette.muted).multilineTextAlignment(.center)
            } else {
                Spacer()
                Text(t("전면 카메라를 켜 주세요.")).font(.headline)
                Button(t("카메라 설정")) { kiosk.cameraAccess() }.buttonStyle(MainAction())
                Spacer()
            }
            home
        case .sending:
            ProgressView(t("확인하고 있습니다")).frame(maxHeight:.infinity)
        case let .done(message,name,time):
            Spacer()
            Image(systemName:"checkmark.circle.fill").font(.system(size:74)).foregroundStyle(Palette.green)
            Text(t(message)).font(.title2.bold()).foregroundStyle(Palette.green)
            Text(name).privacySensitive().font(.title.bold()).multilineTextAlignment(.center)
                .lineLimit(4).minimumScaleFactor(0.7)
            Text(KioskTime.checkIn(time))
                .font(.title3.monospacedDigit()).foregroundStyle(Palette.muted)
            Spacer()
            Button(t("다음 사람 출석")) { kiosk.choose(.home) }.buttonStyle(MainAction())
        case .error(let text):
            Spacer()
            Image(systemName:"exclamationmark.circle").font(.system(size:50)).foregroundStyle(Palette.warning)
            Text(t(text)).font(.title2.bold()).multilineTextAlignment(.center)
            Spacer()
            home
        }
    }

    private var home: some View {
        Button(t("처음으로")) { kiosk.choose(.home) }.frame(minHeight:44)
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(t(text)).font(.title3.weight(.semibold)).foregroundStyle(Palette.muted).accessibilityAddTraits(.isHeader)
    }

    private func method(_ title: String, _ image: String, _ step: AttendanceStep, _ wide: Bool) -> some View {
        Button { kiosk.choose(step) } label: {
            KioskTile(title:title,icon:image,wide:wide,large:true)
        }.buttonStyle(KioskMenuStyle()).accessibilityLabel(t(step == .login ? "회원 아이디로 로그인" : title))
    }

    private func service(_ entry: DeskShortcut, wide: Bool) -> some View {
        Button { kiosk.startService(entry) } label: {
            KioskTile(title:entry.title,icon:entry.icon,wide:wide)
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }

    private func deskLink(_ title: String, _ image: String, _ destination: DeskShortcut?) -> some View {
        Button { kiosk.startService(destination) } label: {
            Label(t(title),systemImage:image).font(.title3.weight(.semibold))
                .frame(maxWidth:.infinity,minHeight:72).contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }
}

struct KioskTile: View {
    @Environment(\.visitor) private var t
    let title: String
    let icon: String
    let wide: Bool
    var large = false
    var horizontal = false
    @ScaledMetric(relativeTo:.title2) private var tileSize: CGFloat = 23
    @Environment(\.kioskBrand) private var brand

    var body: some View {
        let layout = horizontal ? AnyLayout(HStackLayout(spacing:18)) : AnyLayout(VStackLayout(spacing:wide ? 22 : 14))
        layout {
            Image(systemName:icon)
                .font(.system(size:wide ? (large ? 68 : 48) : (horizontal ? 36 : 40),weight:.medium))
                .foregroundStyle(large ? brand.ink : Palette.ink).accessibilityHidden(true)
                .frame(height:wide ? (large ? 78 : 54) : 46)
            Text(t(title)).font(wide ? .system(size:min(tileSize + (large ? 3 : 0),39),weight:.bold) : .headline)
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
        case .clubs: return "person.3"
        case .history: return "doc.text.magnifyingglass"
        }
    }
}

private struct MemberLogin: View {
    @Environment(\.visitor) private var t
    @ObservedObject var kiosk: Kiosk
    @State private var pad = MemberPad()
    @Environment(\.kioskBrand) private var brand
    @AccessibilityFocusState private var prompting: Bool

    private var purpose: String {
        kiosk.serviceIntent ? kiosk.shortcut?.title ?? "현장 접수" : "출석 체크"
    }
    private var prompt: String { pad.secret ? "비밀번호를 입력해 주세요" : "아이디를 입력해 주세요" }
    private var action: String {
        if !pad.secret { return "다음" }
        return kiosk.serviceIntent ? "로그인하고 계속" : "로그인하고 출석"
    }
    private func previous() {
        if pad.secret { pad.back(); kiosk.passwordStep = false; kiosk.touch(); prompting = true }
        else if kiosk.serviceIntent { kiosk.deskBack() }
        else { kiosk.choose(.home) }
    }
    private func proceed() {
        guard pad.ready else { return }
        kiosk.touch()
        if pad.secret { pad.consume { kiosk.login($0,$1) } }
        else { pad.advance(); kiosk.passwordStep = true; prompting = true }
    }

    var body: some View {
        GeometryReader { frame in
            let wide = frame.size.width >= 540
            let tall = wide && frame.size.height >= 780
            ScrollView {
                VStack(spacing:tall ? 32 : 16) {
                    VStack(spacing:12) {
                        Text(t(purpose) + (pad.secret ? "   2 / 2" : "   1 / 2"))
                            .font(wide ? .title2.bold() : .headline).foregroundStyle(brand.ink)
                        Text(t(prompt))
                            .font(wide ? .system(size:kiosk.largeText ? 46 : 38,weight:.bold) : .title2.bold())
                            .accessibilityAddTraits(.isHeader).accessibilityFocused($prompting)
                            .multilineTextAlignment(.center)
                    }
                    display(wide:wide,tall:tall)
                    MemberKeys(pad:$pad,wide:wide,tall:tall,touch:{ kiosk.touch() })
                    VStack(spacing:16) {
                        HStack(spacing:12) {
                            Button(action:previous) {
                                Text(t("이전")).frame(minWidth:wide ? 165 : 76,minHeight:tall ? 86 : 64)
                                    .background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:14))
                            }
                            Button(action:proceed) {
                                Text(t(action))
                                    .frame(maxWidth:.infinity,minHeight:tall ? 86 : 64)
                                    .foregroundStyle(pad.ready ? brand.label : Palette.muted)
                                    .background(pad.ready ? brand.fill : Palette.line,in:RoundedRectangle(cornerRadius:14))
                            }.disabled(!pad.ready)
                        }.font(wide ? .system(size:25,weight:.bold) : .headline).buttonStyle(KioskMenuStyle())
                        Label(t("입력한 정보는 저장하지 않습니다."),systemImage:"lock")
                            .font(wide ? .title3 : .callout).foregroundStyle(Palette.muted)
                    }
                }.privacySensitive().padding(.vertical,14).frame(maxWidth:700)
                    .frame(maxWidth:.infinity,minHeight:frame.size.height)
            }
        }
        .onDisappear { pad = MemberPad() }
        DeskFooter(kiosk:kiosk,back:false,done:false)
    }

    private func display(wide: Bool,tall: Bool) -> some View {
        let field = t(pad.secret ? "비밀번호" : "아이디")
        return HStack(spacing:0) {
            Color.clear.frame(width:50,height:1)
            Text(pad.display.isEmpty ? field : pad.display)
                .lineLimit(1).truncationMode(.head).font(.system(size:wide ? (kiosk.largeText ? 50 : 40) : 29,weight:.semibold))
                .foregroundStyle(pad.display.isEmpty ? Palette.muted.opacity(0.75) : .primary)
                .frame(maxWidth:.infinity,minHeight:tall ? 92 : 66)
                .accessibilityLabel(pad.secret ? field : pad.display.isEmpty ? field : pad.display)
            Button { pad.press("지우기"); kiosk.touch() } label: {
                Image(systemName:"xmark.circle.fill").font(.system(size:29)).foregroundStyle(Palette.muted)
                    .frame(width:50,height:50).contentShape(Rectangle())
            }.buttonStyle(KioskMenuStyle()).accessibilityLabel(t("전체 지우기"))
        }.overlay(alignment:.bottom) { Rectangle().fill(brand.ink).frame(height:2) }
    }
}

private struct MemberKeys: View {
    @Environment(\.visitor) private var t
    @ScaledMetric private var keyScale: CGFloat = 1
    @Binding var pad: MemberPad
    let wide: Bool
    let tall: Bool
    let touch: () -> Void
    @Environment(\.kioskBrand) private var brand

    var body: some View {
        let rows = pad.rows
        VStack(spacing:wide ? 8 : 4) {
            ForEach(rows.indices,id:\.self) { i in
                HStack(spacing:wide ? 8 : 4) {
                    ForEach(rows[i],id:\.self) { symbol in key(symbol) }
                }.padding(.horizontal,wide && rows[i].count == 9 && rows[i].first != "⇧" ? 34 : 0)
            }
        }
    }

    private func key(_ symbol: String) -> some View {
        let mode = symbol.count > 1 || symbol == "⌫" || symbol == "⇧"
        let active = symbol == "⇧" && pad.shifted
        let numbers = pad.layout == .digits
        let size: CGFloat = mode ? (wide ? 21 : 16) : (numbers ? (wide ? 36 : 28) : (wide ? 25 : 19))
        let height: CGFloat = numbers ? (tall ? 94 : 65) : (tall ? 74 : 54)
        let color = active ? brand.fill : Color(.secondarySystemBackground).opacity(mode ? 1 : 0.72)
        return Button { pad.press(symbol); touch() } label: {
            Group {
                if symbol == "⌫" { Image(systemName:"delete.left") }
                else if symbol == "⇧" { Image(systemName:active ? "shift.fill" : "shift") }
                else { Text(t(symbol)).lineLimit(1).minimumScaleFactor(0.8) }
            }
            .font(.system(size:size * min(keyScale,1.28),weight:.medium))
            .foregroundStyle(active ? brand.label : .primary)
            .frame(maxWidth:.infinity,minHeight:height)
            .background(color,in:RoundedRectangle(cornerRadius:wide ? 13 : 9))
            .contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle())
            .accessibilityLabel(t(symbol == "⌫" ? "한 글자 지우기" : symbol == "⇧" ? "시프트" : symbol))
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
