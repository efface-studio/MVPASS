import SwiftUI
import ImageIO

struct WelcomeBackground: View {
    let style: String
    private static let photo = Bundle.main.url(forResource:"lobby",withExtension:"jpg",subdirectory:"kiosk")
        .flatMap { kioskThumbnail(CGImageSourceCreateWithURL($0 as CFURL, nil), maxPixels:1024) }
        .map { UIImage(cgImage:$0) }

    var body: some View {
        GeometryReader { frame in
            if style == "white" { Color.white }
            else if let photo = Self.photo {
                Image(uiImage:photo).resizable().scaledToFill()
                    .frame(width:frame.size.width,height:frame.size.height)
                    .scaleEffect(1.02).blur(radius:1.65).clipped()
                LinearGradient(stops:[
                    .init(color:.white.opacity(0.80),location:0),
                    .init(color:.white.opacity(0.66),location:0.34),
                    .init(color:.white.opacity(0.03),location:0.56),
                    .init(color:.white.opacity(0.09),location:0.70),
                    .init(color:.white.opacity(0.83),location:0.90),
                    .init(color:.white.opacity(0.98),location:1)
                ],startPoint:.top,endPoint:.bottom)
                if style == "light" { Color.white.opacity(0.65) }
            }
        }.ignoresSafeArea().accessibilityHidden(true)
    }
}

private struct WelcomePage: View {
    @ObservedObject var kiosk: Kiosk
    @Environment(\.visitor) private var t
    @Environment(\.kioskBrand) private var brand
    @ScaledMetric private var scale: CGFloat = 1
    private var startTitle: String {
        switch kiosk.screen.purpose {
        case "access": return "출입 인증"
        case "reservation": return "예약 확인"
        default: return "시작하기"
        }
    }
    private var greeting: String {
        kiosk.welcome.greeting(t.rawValue,name:kiosk.screen.services.welcomeName,
                               fallback:t("{기관명}에\n방문하신 것을 환영합니다!"))
    }

    private var ready: Bool {
        kiosk.screen.purpose != "attendance" || kiosk.screen.services.available || kiosk.screen.state == "ready"
    }

    private func heading(size: CGFloat, top: CGFloat) -> some View {
        VStack(alignment:.leading,spacing:8) {
            Text(greeting)
                .font(.system(size:size,weight:.bold)).tracking(-size * 0.044)
                .lineSpacing(size * 0.14)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("visit.greeting")
            if !ready {
                Text(t("이용 준비 중")).font(.title.bold()).padding(.top,16)
                Text(t("기관 담당자에게 문의해 주세요.")).font(.title3)
            }
        }
        .fixedSize(horizontal:false,vertical:true)
        .frame(maxWidth:.infinity,alignment:.leading)
        .padding(.top,top).padding(.bottom,12)
    }

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let tall = proxy.size.height > 660
            let wide = width >= 540
            let fontSize = max(25,min(width / 11.4,tall ? 64 : 48)) * min(scale,1.30)
            let top: CGFloat = tall ? proxy.size.height * 0.09 : 12
            VStack(spacing:0) {
                // Leave space for two language rows and Start even when a translated footer wraps.
                if proxy.size.height >= 268 && width >= 274 {
                    ViewThatFits(in:.vertical) {
                        heading(size:fontSize,top:top)
                        heading(size:fontSize * 0.86,top:0)
                        ScrollView { heading(size:fontSize,top:0) }.id(greeting)
                    }
                    .frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.topLeading)
                    LanguageBar(kiosk:kiosk,width:width).fixedSize(horizontal:false,vertical:true)
                } else {
                    ScrollView {
                        heading(size:fontSize,top:0)
                        LanguageBar(kiosk:kiosk,width:width)
                    }
                }
                if ready {
                    Button { kiosk.choose(kiosk.screen.purpose == "attendance" ? .menu : .face) } label: {
                        HStack(spacing:16) {
                            Text(t(startTitle))
                            Image(systemName:"arrow.right").imageScale(.small).accessibilityHidden(true)
                        }
                        .font(.system(size:(wide ? 32 : 25) * min(scale,1.27),weight:.bold))
                        .frame(maxWidth:.infinity,minHeight:tall && wide ? 98 : 76)
                        .background(brand.fill,in:RoundedRectangle(cornerRadius:wide ? 22 : 16,style:.continuous))
                        .foregroundStyle(brand.label)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).accessibilityLabel(t(startTitle)).accessibilityIdentifier("visit.begin")
                    .padding(.top,wide ? 22 : 16)
                }
            }
            .padding(.bottom,tall ? 14 : 2)
        }
    }
}

struct TerminalHome: View {
    @Environment(\.visitor) private var t
    @ObservedObject var kiosk: Kiosk
    private var screen: Screen { kiosk.screen }
    private var options: AttendanceOptions { screen.services }
    @State private var showFaceNotice = false

    var body: some View {
        switch kiosk.step {
        case .home:
            #if MVPASS_FACE_TRIAL
            if let permit = kiosk.automaticPermit, permit.valid, permit == options.pilot,
               !kiosk.editing, screen.online, kiosk.helpOverlay == nil {
                AutomaticCheckIn(kiosk:kiosk,permit:permit)
                    .id("\(permit.id).\(kiosk.automaticVisit)")
            }
            #endif
            WelcomePage(kiosk:kiosk)
        case .menu:
            GeometryReader { proxy in
                let wide = proxy.size.width >= 560
                let horizontal = proxy.size.width >= 860 && proxy.size.width > proxy.size.height
                let grouped = horizontal && (!options.shortcuts.isEmpty || options.guestDesk)
                ScrollView {
                    VStack(alignment:.leading, spacing:horizontal ? 10 : wide ? 22 : 16) {
                        VStack(alignment:.leading, spacing:10) {
                            Text(options.heading).font(wide ? .title3.weight(.medium) : .headline).foregroundStyle(Palette.muted)
                            Text(t(options.shortcuts.isEmpty && !options.frontdesk ? "출석 방법을 선택하세요" : "이용할 서비스를 선택하세요"))
                                .font(wide ? .largeTitle.bold() : .title2.bold()).tracking(-0.9)
                            if kiosk.largeText && !grouped {
                                Text(t("원하는 메뉴를 누르면 다음 단계가 표시돼요.")).foregroundStyle(Palette.muted)
                            }
                        }
                        if grouped {
                            landscapeMenu(size:proxy.size)
                                .padding(.top,12)
                        } else {
                            if methodCount > 0 {
                                VStack(alignment:.leading, spacing:12) {
                                    if !options.shortcuts.isEmpty { sectionTitle("출석 체크") }
                                    methods(width:proxy.size.width, wide:wide, horizontal:horizontal)
                                }
                                .onDisappear { showFaceNotice = false }
                            }
                            if !options.shortcuts.isEmpty {
                                VStack(alignment:.leading, spacing:12) {
                                    sectionTitle("이용 신청")
                                    let count = options.shortcuts.count
                                    let columns = horizontal ? min(count,count == 4 ? 4 : 3) : (wide && count == 3 ? 3 : min(count,2))
                                    LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:12),count:columns),spacing:12) {
                                        ForEach(options.shortcuts,id:\.rawValue) { entry in
                                            service(entry,wide:wide,inline:horizontal || (wide && columns < 3))
                                        }
                                    }
                                }
                            }
                            if options.guestDesk {
                                Divider()
                                HStack(spacing:12) {
                                    deskLink("신청 내역","doc.text.magnifyingglass",.history,wide)
                                    deskLink("현장 접수","person",nil,wide)
                                }
                            }
                        }
                        if !screen.online {
                            Text(t("회원 확인과 현장 접수는 인터넷 연결이 필요합니다."))
                                .foregroundStyle(Palette.warning)
                        }
                    }
                    .padding(.vertical,horizontal ? 6 : 18)
                    .frame(maxWidth:horizontal ? .infinity : 800)
                    .frame(maxWidth:.infinity,minHeight:proxy.size.height)
                }
            }
        case .service:
            ServiceEntry(kiosk:kiosk)
        case .desk, .receipt:
            if let page = kiosk.deskPage {
                DeskView(kiosk:kiosk,page:page).id(kiosk.deskVersion)
            }
        case .face:
            #if MVPASS_FACE_TRIAL
            if let permit = options.pilot {
                PilotPanel(kiosk:kiosk,permit:permit,task:.attendance) { kiosk.choose(.menu) }
            }
            #else
            EmptyView()
            #endif
        case .login: MemberLogin(kiosk:kiosk)
        case .qr:
            GeometryReader { frame in
                let split = frame.size.width >= 860 && frame.size.width > frame.size.height
                let layout = split ? AnyLayout(HStackLayout(spacing:28)) : AnyLayout(VStackLayout(spacing:16))
                layout {
                    if !split { qrHeading }
                    if kiosk.cameraIssue == nil && !kiosk.qrPreviewReady {
                        KioskSkeleton(.startup).accessibilityHidden(true)
                    } else if kiosk.qrPreviewReady {
                        Feed(session:kiosk.session,fullFrame:split).accessibilityHidden(true)
                            .background(Palette.paper)
                            .overlay {
                                RoundedRectangle(cornerRadius:24).stroke(.white,lineWidth:3)
                                    .aspectRatio(1,contentMode:.fit).padding(split ? 42 : 32)
                            }.clipShape(RoundedRectangle(cornerRadius:20))
                    }
                    let instructions = VStack(spacing:16) {
                        if split { qrHeading }
                        if kiosk.cameraIssue == nil {
                            Text(t("회원 웹에 로그인하고 QR 코드 생성을 눌러 주세요."))
                                .foregroundStyle(Palette.muted)
                        } else {
                            Text(t("전면 카메라를 켜 주세요.")).font(.headline)
                            Button(t("카메라 설정")) { kiosk.cameraAccess() }.buttonStyle(MainAction())
                        }
                        home
                    }.multilineTextAlignment(.center)
                    ViewThatFits(in:.vertical) {
                        instructions.fixedSize(horizontal:false,vertical:true)
                        ScrollView { instructions }
                    }
                    .frame(width:split && kiosk.cameraIssue == nil ? min(360,frame.size.width*0.32) : nil)
                    .layoutPriority(1)
                }.frame(maxWidth:.infinity,maxHeight:.infinity)
            }
        case .sending:
            KioskSkeleton(kiosk.loading)
        case let .done(message,name,time):
            resultPane {
                Spacer()
                Image(systemName:"checkmark.circle.fill").font(.system(size:74)).foregroundStyle(Palette.green)
                Text(t(message)).font(.title2.bold()).foregroundStyle(Palette.green)
                Text(name).privacySensitive().font(.title.bold()).multilineTextAlignment(.center)
                    .lineLimit(4).minimumScaleFactor(0.7)
                Text(KioskTime.checkIn(time))
                    .font(.title3.monospacedDigit()).foregroundStyle(Palette.muted)
                Spacer()
                Button(t("다음 사람 출석")) { kiosk.choose(.home) }.buttonStyle(MainAction())
            }
        case .error(let text):
            resultPane {
                Spacer()
                Image(systemName:"exclamationmark.circle").font(.system(size:50)).foregroundStyle(Palette.warning)
                Text(t(text)).font(.title2.bold()).multilineTextAlignment(.center)
                Spacer()
                home
            }
        }
    }

    private func resultPane<Content: View>(@ViewBuilder content: @escaping () -> Content) -> some View {
        GeometryReader { area in
            ScrollView {
                VStack(spacing:16,content:content)
                    .frame(maxWidth:.infinity,minHeight:area.size.height)
            }
        }
    }

    private var qrHeading: some View {
        Text(t("회원 QR을 카메라에 보여 주세요")).font(.title2.bold()).multilineTextAlignment(.center)
    }

    private var home: some View {
        Button { kiosk.choose(.home) } label: {
            Label(t("처음으로"),systemImage:"house").font(.title3.bold())
                .frame(minWidth:120,minHeight:62).contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle())
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(t(text)).font(.title3.weight(.semibold)).foregroundStyle(Palette.muted).accessibilityAddTraits(.isHeader)
    }

    private var canScan: Bool { screen.state == "ready" || options.face || (options.pilotEnabled && screen.online) }
    private var showFace: Bool { canScan || options.showsFace }
    private var methodCount: Int { [showFace,options.qr,options.login].filter { $0 }.count }

    private func landscapeMenu(size: CGSize) -> some View {
        let shortcuts = options.shortcuts
        let pairs = (shortcuts.count + 1) / 2
        let serviceRows = pairs + (options.guestDesk ? 1 : 0)
        let rows = CGFloat(max(methodCount,serviceRows))
        let available = size.height - (kiosk.largeText ? 174 : 152)
        let span = min(137 * rows,max(88 * rows,available + 12))
        let leftWidth = (size.width - 32) * 0.36
        return HStack(alignment:.top,spacing:32) {
            if methodCount > 0 {
                VStack(alignment:.leading,spacing:12) {
                    sectionTitle("출석 체크")
                    methods(width:leftWidth,wide:true,horizontal:true,stacked:true)
                }
                .frame(width:leftWidth)
                .environment(\.menuRowHeight,span / CGFloat(methodCount) - 12)
                .onDisappear { showFaceNotice = false }
            }
            VStack(alignment:.leading,spacing:12) {
                sectionTitle("이용 신청")
                ForEach(0..<pairs,id:\.self) { row in
                    HStack(spacing:12) {
                        ForEach(Array(shortcuts.dropFirst(row*2).prefix(2)),id:\.rawValue) { entry in
                            service(entry,wide:true,inline:true)
                        }
                    }
                }
                if options.guestDesk {
                    HStack(spacing:12) {
                        deskLink("신청 내역","doc.text.magnifyingglass",.history,true)
                        deskLink("현장 접수","person",nil,true)
                    }
                }
            }
            .environment(\.menuRowHeight,span / CGFloat(serviceRows) - 12)
        }
    }

    @ViewBuilder
    private func methods(width: CGFloat, wide: Bool, horizontal: Bool, stacked: Bool = false) -> some View {
        let compact = !wide && showFace && options.qr && options.login
        let vertical = stacked || width < 305 || (!wide && kiosk.largeText)
        let layout = vertical ? AnyLayout(VStackLayout(spacing:stacked ? 12 : 10)) : AnyLayout(HStackLayout(spacing:wide ? 12 : 8))
        layout {
            if showFace {
                let note = canScan ? nil : (options.faceStatus == "unsupported" ? "지원 안 됨" : "준비 중")
                method("얼굴 인증","faceid",.face,wide,vertical || horizontal,compact,note)
            }
            if options.qr {
                method("QR 출석","qrcode.viewfinder",.qr,wide,vertical || horizontal,compact).disabled(!screen.online)
            }
            if options.login {
                method("회원 로그인","person.crop.circle",.login,wide,vertical || horizontal,compact).disabled(!screen.online)
            }
        }
        if showFaceNotice && showFace && !canScan {
            let next = screen.online && (options.qr || options.login) ? "다른 출석 방법을 선택해 주세요." : "기관 담당자에게 문의해 주세요."
            Label(t(options.faceNotice) + " " + t(next),systemImage:"info.circle")
                .font(.body.weight(.medium)).foregroundStyle(Palette.muted)
                .fixedSize(horizontal:false,vertical:true)
        }
    }

    private func method(_ title: String, _ image: String, _ step: AttendanceStep, _ wide: Bool,
                        _ row: Bool, _ compact: Bool, _ note: String? = nil) -> some View {
        Button {
            if note != nil { showFaceNotice.toggle() }
            else { showFaceNotice = false; kiosk.choose(step) }
        } label: {
            KioskTile(title:title,icon:image,wide:wide,large:true,horizontal:row,compact:compact && !row,note:note)
        }.buttonStyle(KioskMenuStyle()).accessibilityLabel(t(step == .login ? "회원 아이디로 로그인" : title))
            .accessibilityValue(note.map { t($0) } ?? "")
            .accessibilityHint(note == nil ? "" : t(options.faceNotice))
    }

    private func service(_ entry: DeskShortcut, wide: Bool, inline: Bool) -> some View {
        Button { kiosk.startService(entry) } label: {
            KioskTile(title:options.display(entry),icon:entry.icon,wide:wide,horizontal:inline)
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }

    private func deskLink(_ title: String, _ image: String, _ destination: DeskShortcut?, _ wide: Bool) -> some View {
        Button { kiosk.startService(destination) } label: {
            KioskTile(title:title,icon:image,wide:wide,horizontal:wide)
        }.buttonStyle(KioskMenuStyle()).disabled(!screen.online)
    }
}

private struct MenuRowHeight: EnvironmentKey {
    static let defaultValue: CGFloat? = nil
}

private extension EnvironmentValues {
    var menuRowHeight: CGFloat? {
        get { self[MenuRowHeight.self] }
        set { self[MenuRowHeight.self] = newValue }
    }
}

struct KioskTile: View {
    @Environment(\.menuRowHeight) private var menuHeight
    @Environment(\.visitor) private var t
    let title: String
    let icon: String
    let wide: Bool
    var large = false
    var horizontal = false
    var compact = false
    var note: String? = nil
    @ScaledMetric(relativeTo:.title2) private var tileSize: CGFloat = 23
    static let illustrations: [String:UIImage] = {
        let entries = ["door.left.hand.open":"room","calendar.badge.plus":"event","shippingbox":"item",
                       "person.3":"clubs","faceid":"face","qrcode.viewfinder":"qr","qrcode":"qr",
                       "person.crop.circle":"login","doc.text.magnifyingglass":"history","person":"guest"]
        return entries.compactMapValues { name in
            Bundle.main.url(forResource:name,withExtension:"png",subdirectory:"kiosk/menu")
                .flatMap { UIImage(contentsOfFile:$0.path) }
        }
    }()

    var body: some View {
        let grouped = menuHeight != nil
        let row = horizontal && (large || wide)
        let shape = RoundedRectangle(cornerRadius:grouped ? 18 : wide ? 26 : 20,style:.continuous)
        let primary = grouped ? Color(red:239/255,green:245/255,blue:1) : Color(red:244/255,green:245/255,blue:247/255)
        let secondary: Color = grouped ? .white : .clear
        let layout = row ? AnyLayout(HStackLayout(spacing:wide ? 16 : 10)) : AnyLayout(VStackLayout(spacing:wide ? 14 : 9))
        let iconSize: CGFloat = grouped ? (large ? 64 : 52) : compact ? 54 : wide ? (large && !row ? 110 : 74) : (large && !row ? 68 : 54)
        let baseSize = compact ? min(tileSize * 0.72, 18) : wide ? min(tileSize + (large ? 5 : 0),38) : min(tileSize * (large ? 0.85 : 0.75),28)
        let fontSize = grouped ? min(tileSize + (large ? 2 : -2),large ? 31 : 26) : baseSize
        let baseHeight: CGFloat = wide ? (row ? (large ? 114 : 94) : large ? 222 : 150) : (row ? 96 : 132)
        layout {
            Group {
                if let artwork = Self.illustrations[icon] {
                    Image(uiImage:artwork).resizable().scaledToFit()
                } else {
                    Image(systemName:icon).resizable().scaledToFit()
                }
            }.frame(width:iconSize,height:iconSize).accessibilityHidden(true)
            VStack(alignment:row ? .leading : .center, spacing:4) {
                Text(t(title)).font(.system(size:fontSize,weight:.bold))
                    .multilineTextAlignment(row ? .leading : .center)
                    .minimumScaleFactor(compact ? 0.88 : 1)
                    .fixedSize(horizontal:false,vertical:true).layoutPriority(1)
                if let note {
                    Text(t(note)).font(compact ? .caption.bold() : .subheadline.bold())
                        .foregroundStyle(Palette.muted)
                }
            }
            if row && (grouped ? large && note == nil : !large) {
                Spacer(minLength:0)
                Image(systemName:"chevron.right").font(.headline).foregroundStyle(grouped ? Color.accentColor : Palette.muted).accessibilityHidden(true)
            }
        }
        .padding(.vertical,grouped ? 6 : large && wide ? 18 : 10)
        .padding(.horizontal,grouped ? 18 : compact ? 4 : 8)
        .frame(maxWidth:.infinity,minHeight:menuHeight ?? baseHeight,alignment:row ? .leading : .center)
        .background(large ? primary : secondary,in:shape)
        .overlay {
            if grouped && !large {
                shape.strokeBorder(Color(red:220/255,green:227/255,blue:236/255),lineWidth:1)
            }
        }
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
        case .signup: return "person.badge.plus"
        case .history: return "doc.text.magnifyingglass"
        }
    }
}

struct PasswordEntry<Content: View>: View {
    let active: Bool
    let empty: Bool
    let touch: () -> Void
    @ViewBuilder let content: (Bool) -> Content
    @Environment(\.scenePhase) private var phase
    @Environment(\.visitor) private var t
    @Environment(\.kioskBrand) private var brand
    @State private var revealed = false

    var body: some View {
        let showing = revealed && active && phase == .active
        HStack(spacing:0) {
            content(showing)
            Button {
                touch()
                revealed.toggle()
            } label: {
                Image(systemName:showing ? "eye.slash" : "eye")
                    .font(.system(size:23,weight:.medium))
                    .foregroundStyle(showing ? brand.ink : Palette.muted)
                    .frame(width:50,height:50).contentShape(Rectangle())
            }
            .buttonStyle(KioskMenuStyle())
            .accessibilityLabel(t(showing ? "비밀번호 숨기기" : "비밀번호 보기"))
            .accessibilityIdentifier("password.visibility")
        }
        .privacySensitive()
        .onChange(of:active) { if !$0 { revealed = false } }
        .onChange(of:empty) { if $0 { revealed = false } }
        .onChange(of:phase) { if $0 != .active { revealed = false } }
        .onDisappear { revealed = false }
    }
}

struct MemberLogin: View {
    let confirm: ((String,String) -> Void)?
    let cancel: (() -> Void)?
    let connecting: Bool
    @Environment(\.visitor) private var t
    @Environment(\.horizontalSizeClass) private var size
    @ObservedObject var kiosk: Kiosk
    @State private var pad: MemberPad

    init(confirm: ((String,String) -> Void)? = nil, cancel: (() -> Void)? = nil,
         kiosk: Kiosk, connecting: Bool = false) {
        self.confirm = confirm
        self.cancel = cancel
        self.kiosk = kiosk
        self.connecting = connecting
        _pad = State(initialValue:MemberPad(connecting:connecting))
    }

    @Environment(\.kioskBrand) private var brand
    @AccessibilityFocusState private var prompting: Bool

    private var purpose: String {
        if connecting { return "키오스크 로그인" }
        return confirm != nil ? "회원 확인" : kiosk.serviceIntent ? kiosk.shortcut?.title ?? "현장 접수" : "출석 체크"
    }
    private var prompt: String {
        if pad.secret { return "비밀번호를 입력해 주세요" }
        return connecting ? "키오스크 아이디를 입력해 주세요" : "아이디를 입력해 주세요"
    }
    private var action: String {
        if !pad.secret { return "다음" }
        if connecting { return "키오스크 연결" }
        return kiosk.serviceIntent || confirm != nil ? "로그인하고 계속" : "로그인하고 출석"
    }
    private func previous() {
        if pad.secret { pad.back(); kiosk.passwordStep = false; kiosk.touch(); prompting = true }
        else if let cancel { cancel() }
        else if kiosk.serviceIntent { kiosk.deskBack() }
        else { kiosk.choose(.menu) }
    }
    private func proceed() {
        guard pad.ready else { return }
        kiosk.touch()
        if pad.secret {
            pad.consume { name,password in
                if let confirm { confirm(name,password) }
                else { kiosk.login(name,password) }
            }
        }
        else { pad.advance(); kiosk.passwordStep = true; prompting = true }
    }

    var body: some View {
        GeometryReader { frame in
            let wide = frame.size.width >= 540
            let split = frame.size.width >= 860 && frame.size.width > frame.size.height
            let tall = wide && frame.size.height >= 780
            let compact = frame.size.height < 560
            let gap: CGFloat = compact ? 8 : tall ? 32 : 16
            let actionHeight: CGFloat = compact ? 52 : tall ? 86 : 60
            VStack(spacing:gap) {
                ScrollView {
                    let layout = split ? AnyLayout(HStackLayout(spacing:32)) : AnyLayout(VStackLayout(spacing:gap))
                    layout {
                        VStack(spacing:gap) {
                            VStack(spacing:compact ? 4 : 10) {
                                Text(t(purpose) + (pad.secret ? "   2 / 2" : "   1 / 2"))
                                    .font(wide ? .title2.bold() : .headline).foregroundStyle(brand.ink)
                                Text(t(prompt))
                                    .font(wide ? .system(size:split ? (kiosk.largeText ? 36 : 30) : (kiosk.largeText ? 46 : 38),weight:.bold) : .title2.bold())
                                    .accessibilityAddTraits(.isHeader).accessibilityFocused($prompting)
                                    .multilineTextAlignment(.center)
                            }
                            display(wide:wide,height:compact ? 52 : tall ? 92 : 66)
                        }
                        .frame(width:split ? frame.size.width * 0.35 : nil)
                        MemberKeys(pad:$pad,wide:wide,tall:tall,touch:{ kiosk.touch() },compact:compact)
                    }
                    .frame(maxWidth:.infinity,minHeight:max(0,frame.size.height-actionHeight-gap))
                }
                HStack(spacing:12) {
                    Button(action:previous) {
                        Text(t("이전")).frame(minWidth:wide ? 165 : 76,minHeight:actionHeight)
                            .background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:14))
                    }
                    Button(action:proceed) {
                        Text(t(action)).multilineTextAlignment(.center)
                            .frame(maxWidth:.infinity,minHeight:actionHeight)
                            .foregroundStyle(pad.ready ? brand.label : Palette.muted)
                            .background(pad.ready ? brand.fill : Palette.line,in:RoundedRectangle(cornerRadius:14))
                    }.disabled(!pad.ready)
                }.font(wide ? .system(size:25,weight:.bold) : .headline).buttonStyle(KioskMenuStyle())
                    .fixedSize(horizontal:false,vertical:true)
            }
            .privacySensitive().frame(maxWidth:split ? .infinity : 700).frame(maxWidth:.infinity)
        }
        .onDisappear { pad = MemberPad(connecting:connecting) }
        if confirm == nil && size == .regular { DeskFooter(kiosk:kiosk,back:false,done:false) }
    }

    private func display(wide: Bool,height: CGFloat) -> some View {
        HStack(spacing:0) {
            if pad.secret {
                PasswordEntry(active:true,empty:pad.display.isEmpty,touch:{ kiosk.touch() }) { showing in
                    inputText(wide:wide,height:height,reveal:showing)
                }
            } else {
                inputText(wide:wide,height:height,reveal:false)
            }
            Button { pad.press("지우기"); kiosk.touch() } label: {
                Image(systemName:"xmark.circle.fill").font(.system(size:24)).foregroundStyle(Palette.muted)
                    .frame(width:50,height:50).contentShape(Rectangle())
            }.buttonStyle(KioskMenuStyle()).disabled(pad.display.isEmpty).accessibilityLabel(t("전체 지우기"))
        }.overlay(alignment:.bottom) { Rectangle().fill(brand.ink).frame(height:2) }
    }

    private func inputText(wide: Bool,height: CGFloat,reveal: Bool) -> some View {
        let field = t(pad.secret ? "비밀번호" : "아이디")
        let text = pad.loginDisplay(revealPassword:reveal)
        let hint = connecting && !pad.secret ? "예) youth.lobby" : field
        let caret = Capsule().fill(brand.ink).frame(width:2,height:wide ? 40 : 30)
        return HStack(spacing:3) {
            if text.isEmpty { caret }
            Text(verbatim:text.isEmpty ? hint : text)
                .lineLimit(1).truncationMode(.head).font(.system(size:wide ? (kiosk.largeText ? 50 : 40) : 29,weight:.semibold))
                .foregroundStyle(text.isEmpty ? Palette.muted.opacity(0.75) : Palette.ink)
                .accessibilityLabel(pad.secret || text.isEmpty ? field : text)
                .accessibilityHidden(true)
            if !text.isEmpty { caret }
        }
        .padding(.leading,8)
        .frame(maxWidth:.infinity,minHeight:height,alignment:.leading)
        .accessibilityElement(children:.ignore)
        .accessibilityLabel(pad.secret || text.isEmpty ? field : text)
        .accessibilityIdentifier("login.input")
    }
}

struct MemberKeys: View {
    @Environment(\.visitor) private var t
    @ScaledMetric private var keyScale: CGFloat = 1
    @Binding var pad: MemberPad
    let wide: Bool
    let tall: Bool
    let touch: () -> Void
    var compact = false
    @State private var flash: KeyFlash?

    var body: some View {
        let rows = pad.rows
        VStack(spacing:wide ? 8 : 4) {
            ForEach(rows.indices,id:\.self) { i in
                HStack(spacing:wide ? 8 : 4) {
                    ForEach(rows[i].indices,id:\.self) { j in key(rows[i][j],row:i,column:j) }
                }.padding(.horizontal,wide && rows[i].count == 9 && rows[i].first != "⇧" ? 34 : 0)
            }
        }.clearKeyFlash($flash)
            .onChange(of:pad.secret) { _ in flash = nil }
    }

    private func key(_ symbol: String,row: Int,column: Int) -> some View {
        let mode = symbol.count > 1 || symbol == "⌫" || symbol == "⇧"
        let active = symbol == "⇧" && pad.shifted
        let numbers = pad.layout == .digits
        let size: CGFloat = mode ? (wide ? 21 : 16) : (numbers ? (wide ? 36 : 28) : (wide ? 25 : 19))
        let height: CGFloat = compact ? (numbers ? 54 : 44) : numbers ? (tall ? 94 : 65) : (tall ? 74 : 54)
        let color = Color(.secondarySystemBackground).opacity(mode ? 1 : 0.72)
        let lit = flash?.row == row && flash?.column == column
        let preview = pad.allowsKeyPreview && !mode && symbol != "↵" ? symbol : nil
        return Button {
            let layout = pad.layout
            pad.press(symbol)
            flash = pad.layout == layout ? KeyFlash(row:row,column:column,preview:preview) : nil
            touch()
        } label: {
            Group {
                if symbol == "⌫" { Image(systemName:"delete.left") }
                else if symbol == "⇧" { Image(systemName:active ? "shift.fill" : "shift") }
                else { Text(t(symbol)).lineLimit(1).minimumScaleFactor(0.8) }
            }
            .font(.system(size:size * min(keyScale,1.28),weight:.medium))
            .frame(maxWidth:.infinity,minHeight:height)
            .contentShape(Rectangle())
        }.buttonStyle(KioskKeyStyle(shape:RoundedRectangle(cornerRadius:wide ? 13 : 9),fill:color,
                                    flashed:lit,selected:active,preview:lit ? flash?.preview : preview))
            .accessibilityLabel(t(symbol == "⌫" ? "한 글자 지우기" : symbol == "⇧" ? "시프트" : symbol == "↵" ? "줄바꿈" : symbol))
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
