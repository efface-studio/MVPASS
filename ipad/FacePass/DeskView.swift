import SwiftUI

struct DeskView: View {
    @Environment(\.visitor) private var t
    @ObservedObject var kiosk: Kiosk
    let page: DeskPage
    @State private var values: [String:String]
    @State private var warning: String
    @State private var focus: String?
    @Environment(\.kioskBrand) private var brand

    init(kiosk: Kiosk, page: DeskPage) {
        self.kiosk = kiosk
        self.page = page
        _values = State(initialValue:kiosk.responses)
        _warning = State(initialValue:kiosk.deskMessage)
        _focus = State(initialValue:page.fields.count == 1 && page.fields.first?.type == "secret" ? page.fields.first?.key : nil)
    }

    @Environment(\.horizontalSizeClass) private var size
    private var wide: Bool { size == .regular }
    private var selecting: Bool { page.stage == "catalog" }
    private var clubList: Bool { page.stage == "clubs" }
    private var intake: Bool { page.stage == "intake" }
    private var hasHistory: Bool { page.actions.contains { $0.graphic == "history" } }
    private var flow: DeskShortcut? { page.kind.flatMap(DeskShortcut.init(rawValue:)) }

    private var inputs: [FormEntry] {
        page.fields.map { field in
            FormEntry(field: field, value: Binding(get:{ values[field.key,default:""] },
                                                  set:{ values[field.key] = $0; kiosk.touch() }))
        }
    }

    var body: some View {
        if page.confirmation && warning.isEmpty {
            ZStack {
                Color.black.opacity(0.18).ignoresSafeArea()
                ViewThatFits(in:.vertical) {
                    identity
                    ScrollView { identity }
                }.padding(16)
            }.onAppear { kiosk.touch(seconds:20) }.privacySensitive()
        } else {
            form
        }
    }

    private var identity: some View {
        VStack(spacing:20) {
            Text(t(page.title)).font(wide ? .largeTitle.bold() : .title2.bold()).accessibilityAddTraits(.isHeader)
            Text(t(page.detail)).font(wide ? .title2 : .body).foregroundStyle(Palette.muted)
                .lineSpacing(5).fixedSize(horizontal:false,vertical:true)
            if let yes = page.actions.first, let no = page.actions.last {
                Button(t(yes.label)) { kiosk.openDesk(command:yes.command) }.buttonStyle(MainAction())
                Button { kiosk.openDesk(command:no.command) } label: {
                    Text(t(no.label)).font(.headline).frame(maxWidth:.infinity,minHeight:58)
                        .contentShape(Rectangle())
                }.foregroundStyle(brand.ink).buttonStyle(KioskMenuStyle())
            }
        }.multilineTextAlignment(.center).padding(wide ? 36 : 22).frame(maxWidth:560)
            .background(.white,in:RoundedRectangle(cornerRadius:24))
            .accessibilityAddTraits(.isModal)
    }

    @ViewBuilder private var form: some View {
        let fields = inputs
        GeometryReader { bounds in
            let split = focus != nil && bounds.size.width >= 860 &&
                bounds.size.width > bounds.size.height && bounds.size.height >= 390
            ScrollViewReader { proxy in
                let layout = split ? AnyLayout(HStackLayout(spacing:24)) : AnyLayout(VStackLayout(spacing:0))
                layout {
                    ScrollView {
                        VStack(alignment:.leading,spacing:wide ? 24 : 18) {
                            heading.id("heading")
                            if let ticket = page.ticket, !ticket.isEmpty { receipt(ticket) }
                            if !warning.isEmpty {
                                Label(t(warning),systemImage:"exclamationmark.circle")
                                    .font(.headline).foregroundStyle(Palette.warning)
                            }
                            if let month = page.calendar {
                                DeskCalendar(kiosk:kiosk,month:month,wide:wide) {
                                    proxy.scrollTo("heading",anchor:.top)
                                }
                            }
                            ForEach(fields) { item in
                                DeskControl(field:item.field,value:item.value,focus:$focus)
                                    .id(item.id)
                            }
                            VStack(alignment:.leading,spacing:0) {
                                if intake && page.actions.contains(where:{ $0.graphic != "history" }) {
                                    section("새로 신청하기")
                                }
                                ForEach(page.actions.indices,id:\.self) { index in
                                    let action = page.actions[index]
                                    if intake && hasHistory && action.graphic == "history" {
                                        section("신청·이용 내역").padding(.top,index == 0 ? 0 : 22)
                                    }
                                    actionButton(action,proxy:proxy)
                                }
                            }
                        }.frame(maxWidth:.infinity,alignment:.leading)
                            .padding(.top,wide ? 26 : 8).padding(.bottom,24)
                    }
                    if let key = focus {
                        FormDock(inputs:fields,active:key,focus:$focus,korean:kiosk.language == .ko) {
                            kiosk.touch()
                        }.id(key)
                            .frame(width:split ? min(740,bounds.size.width*0.59) : nil)
                    } else {
                        DeskFooter(kiosk:kiosk,back:!page.finished && kiosk.canGoBack,done:page.finished)
                    }
                }
                .followField(focus,proxy:proxy)
                .onChange(of:bounds.size) { _ in
                    if let focus { DispatchQueue.main.async { proxy.scrollTo(focus,anchor:.center) } }
                }
            }
        }.privacySensitive()
            .onDisappear { focus = nil; values.removeAll(); warning = "" }
    }

    private func section(_ key:String) -> some View {
        Text(t(key)).font(wide ? .title3.bold() : .headline)
            .foregroundStyle(Palette.muted).padding(.bottom,10).accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var heading: some View {
        if let flow, let stage = page.stage, ["catalog","schedule","slots","apply"].contains(stage) {
            DeskProgress(flow:flow,stage:stage,wide:wide)
        }
        HStack(alignment:.center,spacing:20) {
            VStack(alignment:.leading,spacing:10) {
                if page.finished {
                    Image(systemName:"checkmark.circle.fill").font(.system(size:wide ? 68 : 50))
                        .foregroundStyle(Palette.green).accessibilityHidden(true)
                }
                Text(t(page.title)).font(wide ? .system(size:38,weight:.bold) : .title.bold())
                    .tracking(-0.8).accessibilityAddTraits(.isHeader)
                if !page.detail.isEmpty {
                    Text(t(page.detail)).font(wide ? .title3 : .body).foregroundStyle(Palette.muted)
                        .lineSpacing(5).fixedSize(horizontal:false,vertical:true)
                }
            }.frame(maxWidth:.infinity,alignment:.leading)
            if wide, let name = page.photo, !name.isEmpty {
                DeskPhoto(key:name,icon:flow?.icon ?? "photo",width:page.stage == "club" ? 220 : 174)
            } else if let flow, page.stage == "lookup" || page.actions.isEmpty && page.fields.isEmpty && page.calendar == nil {
                DeskGraphic(key:flow.rawValue,side:wide ? 98 : 60)
            }
        }
        if !page.fields.isEmpty { Divider() }
    }

    @ViewBuilder private func actionButton(_ action: DeskPage.Action, proxy: ScrollViewProxy) -> some View {
        if action.submit {
            Button {
                if let missing = page.missing(values) {
                    warning = t("필수 입력 확인") + " · " + t(missing)
                    kiosk.touch()
                    if let item = inputs.first(where:{ $0.field.label == missing }) {
                        focus = item.usesKeys ? item.id : nil
                        proxy.scrollTo(item.id,anchor:.center)
                    } else {
                        focus = nil
                        proxy.scrollTo("heading",anchor:.top)
                    }
                    UIAccessibility.post(notification:.announcement,argument:warning)
                } else {
                    kiosk.openDesk(command:action.command,values:values)
                }
            } label: {
                VStack(spacing:6) {
                    Text(t(action.label)).font(wide ? .title2.bold() : .title3.bold())
                    if !action.detail.isEmpty { Text(t(action.detail)).font(.body) }
                }.padding(12)
            }.buttonStyle(MainAction()).padding(.bottom,14)
        } else if page.stage == "club" && action.label == "가입 신청" || page.stage == "confirm" && action.command == page.actions.first?.command {
            Button { kiosk.openDesk(command:action.command) } label: {
                Text(t(action.label)).font(.title2.bold()).padding(.vertical,12)
            }.buttonStyle(MainAction()).padding(.vertical,14)
        } else {
            Divider()
            Button { kiosk.openDesk(command:action.command) } label: {
                if clubList && action.availability != nil {
                    ClubListing(action:action,wide:wide)
                } else if selecting, action.availability != nil, let flow {
                    DeskListing(action:action,flow:flow,wide:wide)
                } else {
                    DeskLine(title:action.label,note:action.detail,wide:wide,graphic:action.graphic)
                }
            }.buttonStyle(KioskMenuStyle())
                .disabled(action.unavailable == true)
                .opacity(action.unavailable == true ? 0.6 : 1)
        }
    }

    private func receipt(_ ticket: String) -> some View {
        VStack(alignment:.leading,spacing:10) {
            Text(t("비회원 접수번호")).font(.headline)
            Text([String(ticket.prefix(4)),String(ticket.dropFirst(4).prefix(4)),String(ticket.suffix(4))].joined(separator:" "))
                .font(.largeTitle.bold().monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
            Text(t("조회와 이용 처리에 필요합니다. 번호를 따로 기록하고 다른 사람에게 보여 주지 마세요."))
                .font(.callout).foregroundStyle(Palette.muted)
        }.frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,18)
            .overlay(alignment:.top) { Divider() }.overlay(alignment:.bottom) { Divider() }
    }
}

private struct DeskProgress: View {
    @Environment(\.visitor) private var t
    let flow: DeskShortcut
    let stage: String
    let wide: Bool
    @Environment(\.kioskBrand) private var brand
    private var steps: [String] {
        switch flow {
        case .room: return ["장소 선택","인원·시간","신청 정보"]
        case .item: return ["물품 선택","대여 조건","신청 정보"]
        case .visitor: return ["행사 선택","참가 정보"]
        case .clubs, .signup, .history: return []
        }
    }
    private var selected: Int { stage == "catalog" ? 0 : stage == "apply" ? steps.count-1 : 1 }

    var body: some View {
        HStack(spacing:wide ? 14 : 6) {
            ForEach(steps.indices,id:\.self) { index in
                if index != 0 { Image(systemName:"chevron.right").font(.caption2).foregroundStyle(Palette.muted) }
                Text(t(steps[index])).font(wide ? .headline : .caption.weight(.semibold))
                    .foregroundStyle(index == selected ? brand.ink : Palette.muted)
                    .accessibilityAddTraits(index == selected ? .isSelected : [])
            }
        }
    }
}

private struct DeskPhoto: View {
    let key: String?
    let icon: String
    let width: CGFloat
    private var image: UIImage? {
        guard let key, key.range(of:#"^[a-z][a-z0-9-]{0,48}\z"#,options:.regularExpression) != nil else { return nil }
        return UIImage(named:"catalog/" + key + ".jpg")
    }
    var body: some View {
        Group {
            if let image {
                Image(uiImage:image).resizable().scaledToFill()
                    .frame(width:width,height:width * 0.665)
                    .clipShape(RoundedRectangle(cornerRadius:12,style:.continuous))
            } else {
                Image(systemName:icon).font(.system(size:width*0.27,weight:.light))
                    .foregroundStyle(Palette.muted).frame(width:width,height:width * 0.665)
                    .overlay { RoundedRectangle(cornerRadius:12).strokeBorder(Palette.line) }
            }
        }.accessibilityHidden(true)
    }
}

private struct DeskListing: View {
    @Environment(\.visitor) private var t
    let action: DeskPage.Action
    let flow: DeskShortcut
    let wide: Bool
    @Environment(\.kioskBrand) private var brand

    private static let schedules = Dictionary(uniqueKeysWithValues:
        VisitorLanguage.allCases.map { ($0,KioskTime.Schedule(locale:$0.locale)) })

    private var schedule: String? {
        guard let start = action.starts, let end = action.ends else { return nil }
        return Self.schedules[t]?.label(start:start,end:end)
    }

    var body: some View {
        HStack(spacing:wide ? 26 : 14) {
            DeskPhoto(key:action.photo,icon:flow.icon,width:wide ? 230 : 100)
            VStack(alignment:.leading,spacing:wide ? 10 : 7) {
                if let schedule {
                    Text(schedule).font(wide ? .headline : .caption.weight(.medium)).foregroundStyle(brand.ink)
                }
                Text(t(action.label)).font(wide ? .title.bold() : .headline).tracking(-0.6)
                if flow == .room && action.unavailable != nil && !action.detail.isEmpty {
                    Text(t(action.detail)).font(wide ? .body : .subheadline).foregroundStyle(Palette.muted)
                }
                if let location = action.location {
                    Text(location).font(wide ? .body : .subheadline).foregroundStyle(Palette.muted)
                }
                if let availability = action.availability {
                    Label(t(availability),systemImage:flow == .room ? "person.2" : flow == .item ? "shippingbox" : "ticket")
                        .font(wide ? .title3.weight(.medium) : .subheadline)
                        .foregroundStyle(flow == .visitor ? brand.ink : Palette.muted)
                }
            }.frame(maxWidth:.infinity,alignment:.leading).fixedSize(horizontal:false,vertical:true)
            Image(systemName:"chevron.right").font(wide ? .title2.weight(.medium) : .footnote)
                .foregroundStyle(Palette.muted).accessibilityHidden(true)
        }.multilineTextAlignment(.leading)
            .padding(.vertical,wide ? 22 : 16).padding(.trailing,wide ? 12 : 0)
            .contentShape(Rectangle()).accessibilityElement(children:.combine)
    }
}

private struct DeskGraphic: View {
    let key:String
    let side:CGFloat
    var body: some View {
        let icon = DeskShortcut(rawValue:key)?.icon ?? "person"
        if let image = KioskTile.illustrations[icon] {
            Image(uiImage:image).resizable().scaledToFit().frame(width:side,height:side)
                .accessibilityHidden(true)
        }
    }
}

private struct ClubListing: View {
    @Environment(\.visitor) private var t
    @Environment(\.kioskBrand) private var brand
    @Environment(\.dynamicTypeSize) private var textSize
    let action:DeskPage.Action
    let wide:Bool
    var body: some View {
        let compact = !wide || textSize.isAccessibilitySize
        let layout = compact ? AnyLayout(VStackLayout(alignment:.leading,spacing:12)) :
            AnyLayout(HStackLayout(spacing:24))
        HStack(spacing:12) {
            layout {
                if let image = action.photo, !image.isEmpty {
                    DeskPhoto(key:image,icon:DeskShortcut.clubs.icon,width:compact ? 156 : 202)
                } else {
                    DeskGraphic(key:"clubs",side:compact ? 68 : 100)
                }
                VStack(alignment:.leading,spacing:8) {
                    Text(t(action.detail)).font(.headline)
                        .foregroundStyle(action.availability == "모집 마감" ? Palette.muted : brand.ink)
                    Text(action.label).font(.title.bold()).tracking(-0.6)
                    if let summary = action.summary, !summary.isEmpty {
                        Text(summary).font(wide ? .title3 : .body).foregroundStyle(Palette.ink)
                    }
                    if let meeting = action.location, !meeting.isEmpty {
                        Label(meeting,systemImage:"calendar").font(.body.weight(.medium)).foregroundStyle(Palette.muted)
                    }
                }.frame(maxWidth:.infinity,alignment:.leading).fixedSize(horizontal:false,vertical:true)
            }
            Image(systemName:"chevron.right").font(.title3.weight(.medium))
                .foregroundStyle(Palette.muted).accessibilityHidden(true)
        }.padding(.vertical,wide ? 22 : 18).padding(.trailing,6)
            .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
}

private struct DeskLine: View {
    @Environment(\.visitor) private var t
    let title, note: String
    let wide: Bool
    let graphic: String?
    var body: some View {
        HStack(spacing:wide ? 24 : 14) {
            if let graphic { DeskGraphic(key:graphic,side:wide ? 84 : 58) }
            VStack(alignment:.leading,spacing:8) {
                Text(t(title)).font(wide ? .title.bold() : .title3.bold())
                if !note.isEmpty {
                    Text(t(note)).foregroundStyle(Palette.muted).font(wide ? .title3 : .callout)
                }
            }.frame(maxWidth:.infinity,alignment:.leading)
            Image(systemName:"chevron.right").font(.headline).foregroundStyle(Palette.muted).accessibilityHidden(true)
        }.padding(.vertical,wide ? 20 : 16).padding(.trailing,8)
            .frame(minHeight:wide ? 106 : 84)
            .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
}

struct ServiceEntry: View {
    @Environment(\.visitor) private var t
    @ObservedObject var kiosk: Kiosk
    @Environment(\.dynamicTypeSize) private var typeSize
    private var history: Bool { kiosk.shortcut == .history }
    private var clubs: Bool { kiosk.shortcut == .clubs }
    private var facility: Bool { kiosk.shortcut == .room && kiosk.screen.services.facilityVisit }
    private var methods: [EntryMethod] { kiosk.screen.services.methods(for:kiosk.shortcut) }

    var body: some View {
        GeometryReader { frame in
            let wide = frame.size.width >= 560 && !typeSize.isAccessibilitySize
            let landscape = wide && frame.size.width >= 860 && frame.size.width > frame.size.height
            let across = wide || (methods.count == 2 && frame.size.width >= 340 && !typeSize.isAccessibilitySize)
            ScrollView {
                VStack(alignment:.leading,spacing:landscape ? 20 : wide ? 36 : 24) {
                    VStack(alignment:.leading,spacing:12) {
                        Text(t(kiosk.shortcut.map { kiosk.screen.services.display($0) } ?? "현장 접수"))
                            .font(wide ? .title2.weight(.semibold) : .headline).foregroundStyle(Palette.muted)
                        Text(t(clubs || facility ? "회원 확인 방법을 선택하세요" : history ? "어떻게 조회할까요?" : "어떻게 신청할까요?"))
                            .font(wide ? .system(size:40,weight:.bold) : .title.bold())
                            .tracking(-1).accessibilityAddTraits(.isHeader)
                    }
                    LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:16),
                        count:across ? max(1,methods.count) : 1),spacing:14) {
                        ForEach(methods,id:\.self) { method in
                            switch method {
                            case .login:
                                tile("회원 로그인","person.crop.circle","아이디와 비밀번호로 확인",wide,across && !landscape) {
                                    kiosk.choose(.login)
                                }
                            case .qr:
                                tile("회원 QR","qrcode","회원 웹에서 발급한 QR로 확인",wide,across && !landscape) {
                                    kiosk.choose(.qr)
                                }
                            case .guest:
                                tile(history ? "접수번호 조회" : facility ? "회원 정보로 확인" : "비회원 신청",history ? "doc.text.magnifyingglass" : "person",
                                    history ? "접수번호로 확인" : facility ? "본인 정보만 입력해 주세요." : "회원가입 없이 신청",wide,across && !landscape) {
                                    kiosk.openDesk()
                                }
                            }
                        }
                    }
                    Text(t(facility ? "회원 확인 후 공간 이용을 시작하거나 종료할 수 있어요." : clubs ? "회원 확인 후 가입 신청과 활동 출석을 할 수 있어요." : history ? "비회원은 신청할 때 받은 접수번호를 준비해 주세요." : "출석은 서비스 메뉴에서 따로 해 주세요."))
                        .font(wide ? .title3 : .body).foregroundStyle(Palette.muted)
                        .frame(maxWidth:.infinity,alignment:.center)
                }.padding(.vertical,24)
                    .frame(maxWidth:.infinity,minHeight:frame.size.height,alignment:.leading)
            }
        }
        DeskFooter(kiosk:kiosk,back:false,done:false)
    }

    private func tile(_ title: String, _ icon: String, _ hint: String, _ wide: Bool, _ across: Bool,
                      action: @escaping () -> Void) -> some View {
        Button(action:action) {
            KioskTile(title:title,icon:icon,wide:wide,large:true,horizontal:!across)
        }.buttonStyle(KioskMenuStyle()).accessibilityHint(t(hint))
    }
}

struct DeskFooter: View {
    @Environment(\.visitor) private var t
    @ObservedObject var kiosk: Kiosk
    let back, done: Bool
    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        Divider()
        HStack(spacing:12) {
            if back {
                Button(action:kiosk.deskBack) {
                    Label(t("이전"),systemImage:"chevron.left").font(.title3.bold())
                        .frame(minWidth:90,minHeight:62).contentShape(Rectangle())
                }.buttonStyle(KioskMenuStyle())
            }
            Spacer()
            if !done && size == .regular {
                Text(t("60초 동안 입력이 없으면 처음으로 돌아갑니다.")).font(.callout).foregroundStyle(Palette.muted)
                Spacer()
            }
            Button { kiosk.choose(.home) } label: {
                Label(t("처음으로"),systemImage:"house").font(.title3.bold())
                    .frame(minWidth:120,minHeight:62).contentShape(Rectangle())
            }.buttonStyle(KioskMenuStyle())
        }.padding(.vertical,8)
    }
}

struct FormEntry: Identifiable {
    let field: DeskPage.Field
    let value: Binding<String>
    var id: String { field.key }
    var usesKeys: Bool { !["select","check","date","time"].contains(field.type) }
    var kind: String { field.keyboard }
}

extension View {
    func followField(_ active: String?, proxy: ScrollViewProxy) -> some View {
        onChange(of:active) { key in
            guard let key else { return }
            // Wait for the scroll area to be measured with the new keyboard.
            DispatchQueue.main.async { proxy.scrollTo(key,anchor:.center) }
        }
    }
}

struct FormTarget: View {
    let field: DeskPage.Field
    let value: String
    @Binding var focus: String?
    var center = false
    @Environment(\.visitor) private var t
    @Environment(\.kioskBrand) private var brand

    var body: some View {
        let active = focus == field.key
        if field.keyboard == "password" {
            PasswordEntry(active:active,empty:value.isEmpty,touch:{ focus = field.key }) { showing in
                target(active:active,display:showing ? value : String(repeating:"•",count:value.count))
            }
        } else {
            let masked = field.type == "secret" || field.type == "invite"
            target(active:active,display:masked ? String(repeating:"•",count:min(value.count,12)) : value)
        }
    }

    private func target(active:Bool,display:String) -> some View {
        let hint = t(field.label) + " · " + t("입력")
        return Button { focus = field.key } label: {
            if field.keyboard == "secret" {
                HStack(spacing:4) {
                    ForEach(0..<12,id:\.self) { i in
                        if i > 0 && i % 4 == 0 { Spacer().frame(width:10) }
                        Circle().fill(i < value.count ? Palette.ink : Palette.line)
                            .frame(maxWidth:16,maxHeight:16)
                            .aspectRatio(1,contentMode:.fit)
                            .overlay {
                                if active && i == value.count {
                                    Circle().stroke(brand.ink,lineWidth:2)
                                }
                            }
                    }
                }.frame(maxWidth:.infinity,minHeight:44).contentShape(Rectangle())
            } else {
                fieldText(active:active,display:display,hint:hint)
            }
        }
        .buttonStyle(KioskMenuStyle())
        .accessibilityLabel(t(field.label))
        .accessibilityValue(field.keyboard == "password" ? "" : display)
        .accessibilityIdentifier("form." + field.key)
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private func fieldText(active:Bool,display:String,hint:String) -> some View {
        HStack(spacing:2) {
                if active && value.isEmpty { caret }
                Text(display.isEmpty ? hint : display)
                    .foregroundStyle(display.isEmpty ? Palette.muted : Palette.ink)
                    .lineLimit(field.type == "long" ? 5 : 1)
                    .truncationMode(active ? .head : .tail)
                    .multilineTextAlignment(center ? .center : .leading)
                    .accessibilityLabel(field.keyboard == "password" ? t(field.label) : display.isEmpty ? hint : display)
                    .accessibilityHidden(field.keyboard == "password")
                if active && !value.isEmpty { caret }
            }
        .frame(maxWidth:.infinity,minHeight:54,alignment:center ? .center : .leading)
        .contentShape(Rectangle())
    }

    private var caret: some View {
        Capsule().fill(brand.ink).frame(width:2,height:28)
    }
}

struct FormDock: View {
    let inputs: [FormEntry]
    let active: String
    @Binding var focus: String?
    let touch: () -> Void
    @Environment(\.visitor) private var t
    @Environment(\.kioskBrand) private var brand
    @Environment(\.horizontalSizeClass) private var size
    @State private var pad: MemberPad

    init(inputs: [FormEntry], active: String, focus: Binding<String?>, korean: Bool, touch: @escaping () -> Void) {
        self.inputs = inputs
        self.active = active
        self.touch = touch
        _focus = focus
        if let item = inputs.first(where:{ $0.id == active }) {
            _pad = State(initialValue:MemberPad(field:item.kind,initial:item.value.wrappedValue,korean:korean))
        } else {
            _pad = State(initialValue:MemberPad())
        }
    }

    var body: some View {
        if let i = inputs.firstIndex(where:{ $0.id == active && $0.usesKeys }) {
            let current = inputs[i]
            let next = i+1 < inputs.count && inputs[i+1].usesKeys ? inputs[i+1].id : nil
            let binding = Binding<MemberPad>(get:{ pad },set:{
                pad = $0
                if let value = $0.response { current.value.wrappedValue = value }
            })
            VStack(spacing:8) {
                Divider()
                HStack(spacing:16) {
                    Button { focus = nil; touch() } label: {
                        Image(systemName:"keyboard.chevron.compact.down")
                            .font(.title2).frame(width:50,height:48).contentShape(Rectangle())
                    }.accessibilityLabel(t("키보드 닫기"))
                    Text(t(current.field.label)).font(.headline).lineLimit(1)
                    Spacer(minLength:0)
                    if pad.layout != .digits {
                        Button { binding.wrappedValue.press("지우기"); touch() } label: {
                            Image(systemName:"delete.left.fill").font(.title3).frame(width:48,height:48).contentShape(Rectangle())
                        }.accessibilityLabel(t("전체 지우기"))
                    }
                    Button { focus = next; touch() } label: {
                        Text(t(next == nil ? "완료" : "다음")).font(.title3.bold())
                            .foregroundStyle(brand.label)
                            .padding(.horizontal,22).frame(minHeight:50)
                            .background(brand.fill,in:RoundedRectangle(cornerRadius:12))
                    }
                }.buttonStyle(KioskMenuStyle())
                MemberKeys(pad:binding,wide:size == .regular,tall:false,touch:touch)
            }
            .padding(.bottom,10)
            .background(Color(.systemBackground))
            .onDisappear { pad = MemberPad() }
        }
    }
}

struct DeskControl: View {
    @Environment(\.visitor) private var t
    let field: DeskPage.Field
    @Binding var value: String
    @Binding var focus: String?
    private var active: Bool { field.key == focus }
    @Environment(\.kioskBrand) private var brand
    @Environment(\.horizontalSizeClass) private var size
    private var wide: Bool { size == .regular }

    var body: some View {
        let label = t(field.label + (field.required ? "" : " (선택)"))
        VStack(alignment:.leading,spacing:10) {
            if field.type == "check" {
                Toggle(label,isOn:Binding(get:{ value == "확인" },set:{ value = $0 ? "확인" : "" }))
                    .font(wide ? .title2.weight(.medium) : .body)
                    .frame(minHeight:wide ? 72 : 60)
            } else {
                Text(label).font(wide ? .title2.weight(.semibold) : .headline)
                if field.type == "select" {
                    DeskOptions(field:field,value:$value,wide:wide)
                } else if field.type == "number", let lo = field.minimum, let hi = field.maximum,
                   let increment = field.increment, increment > 0, hi >= lo {
                    HStack(spacing:10) {
                        counter("minus",label+" 줄이기",lo,hi,-increment)
                        FormTarget(field:field,value:value,focus:$focus,center:true)
                            .font(.title2.bold().monospacedDigit())
                            .frame(minHeight:60)
                        counter("plus",label+" 늘리기",lo,hi,increment)
                    }.overlay {
                        RoundedRectangle(cornerRadius:12).strokeBorder(active ? brand.ink : Palette.line,lineWidth:active ? 2.5 : 1)
                            .allowsHitTesting(false)
                    }
                } else if field.type == "date" || field.type == "time" {
                    DeskDate(focus:$focus,field:field,value:$value)
                        .modifier(KioskInput(wide:wide,active:false))
                } else {
                    FormTarget(field:field,value:value,focus:$focus)
                        .modifier(KioskInput(wide:wide,active:active))
                }
            }
            if !field.hint.isEmpty && !["YYYY-MM-DD","24시간 기준 HH:MM"].contains(field.hint) {
                Text(t(field.hint)).font(wide ? .body : .callout).foregroundStyle(Palette.muted)
            }
        }.onChange(of:value) { _ in
            if ["check","select","date","time"].contains(field.type) { focus = nil }
        }
    }

    private func counter(_ icon: String, _ label: String, _ lower: Int, _ upper: Int, _ delta: Int) -> some View {
        let current = min(upper,max(lower,Int(value) ?? lower))
        let choice = current.addingReportingOverflow(delta)
        return Button {
            focus = nil
            value = String(choice.partialValue)
        } label: {
            Image(systemName:icon).font(.title2.weight(.medium))
                .frame(width:wide ? 88 : 68,height:wide ? 72 : 60)
                .contentShape(Rectangle())
        }.accessibilityLabel(label).buttonStyle(KioskMenuStyle())
            .disabled(choice.overflow || !(lower...upper).contains(choice.partialValue))
    }
}

private struct DeskOptions: View {
    @Environment(\.visitor) private var t
    let field: DeskPage.Field
    @Binding var value: String
    let wide: Bool
    @Environment(\.kioskBrand) private var brand
    @Environment(\.dynamicTypeSize) private var typeSize

    private var columns: Int {
        let length = field.options.map(\.count).max() ?? 0
        guard wide, !typeSize.isAccessibilitySize, length <= 14 else { return 1 }
        if length <= 6, field.options.count >= 3, field.options.count != 4 { return 3 }
        return min(2,max(1,field.options.count))
    }

    var body: some View {
        LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:12),count:columns),spacing:12) {
            ForEach(field.options,id:\.self) { item in
                let chosen = value == item
                Button {
                    value = chosen && !field.required ? "" : item
                } label: {
                    HStack(spacing:wide ? 12 : 10) {
                        Image(systemName:chosen ? "checkmark.circle.fill" : "circle")
                            .font(.system(size:wide ? 28 : 24,weight:.medium))
                            .foregroundStyle(chosen ? brand.ink : Palette.muted).accessibilityHidden(true)
                        Text(t(item)).font(wide ? .title3.weight(.semibold) : .body.weight(.semibold))
                            .foregroundStyle(chosen ? brand.ink : Palette.ink)
                            .multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
                    }.padding(.horizontal,wide ? 16 : 14).padding(.vertical,12)
                        .frame(maxWidth:.infinity,minHeight:wide ? 82 : 64,alignment:.leading)
                        .overlay {
                            RoundedRectangle(cornerRadius:12).strokeBorder(
                                chosen ? brand.ink : Palette.muted.opacity(0.65),lineWidth:chosen ? 2.5 : 1.3)
                        }.contentShape(Rectangle())
                }.buttonStyle(KioskMenuStyle())
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                    .accessibilityHint(chosen && !field.required ? "다시 누르면 선택이 해제됩니다." : "")
            }
        }
        if !field.required && !value.isEmpty {
            Button { value = "" } label: {
                Label(t("선택 해제"),systemImage:"xmark.circle")
                    .font(wide ? .title3.weight(.medium) : .headline)
                    .padding(.horizontal,8).frame(minHeight:wide ? 60 : 52)
                    .contentShape(Rectangle())
            }.buttonStyle(KioskMenuStyle()).accessibilityLabel(t(field.label) + " " + t("선택 해제"))
        }
    }
}

private struct DeskCalendar: View {
    @Environment(\.visitor) private var t
    @Environment(\.kioskBrand) private var brand
    @ObservedObject var kiosk: Kiosk
    let month: ReservationCalendar
    let wide: Bool
    let scrollUp: () -> Void
    @State private var day = 0
    @State private var period = 0

    private let week = ["일","월","화","수","목","금","토"]
    private let parts = ["오전","오후","저녁"]
    private var title: String { String(format:"%04d. %02d",month.year,month.month) }
    private var size: CGFloat { wide ? 60 : 48 }

    var body: some View {
        VStack(spacing:16) {
            if day == 0 {
                dates
            } else {
                times
            }
            HStack(spacing:8) {
                Text(t(day == 0 && !month.slots.contains { $0.contains("1") }
                       ? "이번 달에는 예약할 수 있는 날짜가 없어요."
                       : "회색으로 표시된 날짜와 시간은 예약할 수 없어요."))
                    .font(.callout).foregroundStyle(Palette.muted)
                Spacer(minLength:0)
                Button { kiosk.openDesk(command:month.refresh) } label: {
                    Label(t("다시 조회"),systemImage:"arrow.clockwise")
                        .font(.headline).foregroundStyle(brand.ink).frame(minHeight:48)
                }
            }
        }
    }

    private func arrow(_ command: String, forward: Bool) -> some View {
        Button { kiosk.openDesk(command:command) } label: {
            Image(systemName:forward ? "chevron.right" : "chevron.left")
                .frame(width:size,height:size)
                .foregroundStyle(command.isEmpty ? Palette.muted.opacity(0.45) : Palette.ink)
        }.disabled(command.isEmpty).accessibilityLabel(t(forward ? "다음 달" : "이전 달"))
    }

    private var dates: some View {
        let columns = Array(repeating:GridItem(.flexible(minimum:0),spacing:wide ? 10 : 3),count:7)
        return VStack(spacing:10) {
            HStack {
                arrow(month.previous,forward:false)
                Spacer()
                Text(title).font(.title.bold()).monospacedDigit().accessibilityAddTraits(.isHeader)
                Spacer()
                arrow(month.next,forward:true)
            }.font(.title2.bold())
            LazyVGrid(columns:columns,spacing:wide ? 10 : 6) {
                ForEach(week,id:\.self) { text in
                    Text(t(text)).foregroundStyle(Palette.muted).font(.headline)
                        .padding(.bottom,6).accessibilityHidden(true)
                }
                ForEach((-month.weekday)..<0,id:\.self) { _ in Color.clear.accessibilityHidden(true) }
                ForEach(month.slots.indices,id:\.self) { i in
                    let available = month.slots[i].contains("1")
                    let current = month.today == i+1
                    Button {
                        kiosk.touch()
                        day = i+1
                        period = month.times(i+1).first { $0.enabled }?.period ?? 0
                        scrollUp()
                    } label: {
                        VStack(spacing:1) {
                            Text(String(i+1)).font(wide ? .title2.bold() : .title3.bold())
                            if current { Text(t("오늘")).font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.65) }
                        }.frame(maxWidth:.infinity,minHeight:size)
                            .foregroundStyle(available ? (current ? brand.ink : Palette.ink) : Palette.muted.opacity(0.62))
                            .background(available ? Color.white : Palette.line.opacity(0.24),in:RoundedRectangle(cornerRadius:12))
                            .overlay { RoundedRectangle(cornerRadius:12).strokeBorder(current && available ? brand.ink : (available ? Palette.line : Color.clear),lineWidth:current ? 2 : 1) }
                    }.buttonStyle(.plain).disabled(!available)
                        .accessibilityLabel(title + ". \(i+1) " + t(week[(month.weekday+i)%7]) + (current ? " " + t("오늘") : ""))
                }
            }
        }
    }

    private var times: some View {
        let rows = month.times(day)
        return VStack(spacing:16) {
            HStack {
                Text(title + String(format:". %02d",day)).font(wide ? .title.bold() : .title3.bold())
                    .monospacedDigit().accessibilityAddTraits(.isHeader)
                Spacer()
                Button(t("날짜 변경")) { kiosk.touch(); day = 0; scrollUp() }
                    .font(.headline).foregroundStyle(brand.ink).frame(minHeight:48)
            }
            HStack(spacing:0) {
                ForEach(parts.indices,id:\.self) { i in
                    let available = rows.contains { $0.period == i && $0.enabled }
                    Button { kiosk.touch(); period = i } label: {
                        Text(t(parts[i])).font(.headline).frame(maxWidth:.infinity,minHeight:size)
                            .foregroundStyle(period == i ? brand.ink : Palette.muted.opacity(available ? 1 : 0.5))
                            .overlay(alignment:.bottom) { Rectangle().fill(period == i ? brand.ink : Palette.line).frame(height:period == i ? 3 : 1) }
                    }.buttonStyle(.plain).disabled(!available)
                        .accessibilityAddTraits(period == i ? .isSelected : [])
                }
            }
            LazyVGrid(columns:[GridItem(.adaptive(minimum:wide ? 124 : 94),spacing:10)],spacing:10) {
                ForEach(rows.filter { $0.period == period }) { time in
                    Button {
                        kiosk.openDesk(command:month.confirm,values:["day":String(day),"minute":String(time.id)])
                    } label: {
                        Text(time.title).font(wide ? .title2.bold() : .title3.bold()).monospacedDigit()
                            .strikethrough(!time.enabled).frame(maxWidth:.infinity,minHeight:size)
                            .foregroundStyle(time.enabled ? Palette.ink : Palette.muted.opacity(0.62))
                            .background(time.enabled ? Color.white : Palette.line.opacity(0.24),in:RoundedRectangle(cornerRadius:12))
                            .overlay { RoundedRectangle(cornerRadius:12).strokeBorder(time.enabled ? Palette.line : Color.clear) }
                    }.buttonStyle(.plain).disabled(!time.enabled)
                }
            }
        }
    }
}

private struct DeskDate: View {
    @Binding var focus: String?
    @State private var showing = false
    @State private var chosen = Date()
    @Environment(\.visitor) private var t
    let field: DeskPage.Field
    @Binding var value: String
    private var zone: TimeZone { TimeZone(identifier:"Asia/Seoul") ?? .current }
    private var dateOnly: Bool { field.type == "date" }
    private var format: DateFormatter {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier:"en_US_POSIX")
        fmt.timeZone = zone
        fmt.dateFormat = dateOnly ? "yyyy-MM-dd" : "HH:mm"
        return fmt
    }
    var body: some View {
        VStack(spacing:12) {
            HStack {
                Button {
                    focus = nil
                    chosen = format.date(from:value) ?? Date()
                    showing.toggle()
                } label: {
                    HStack {
                        Image(systemName:dateOnly ? "calendar" : "clock").accessibilityHidden(true)
                        Text(value.isEmpty ? t(dateOnly ? "날짜 선택" : "시간 선택") : value).monospacedDigit()
                        Spacer()
                        Image(systemName:showing ? "chevron.up" : "chevron.down").font(.headline)
                    }.frame(maxWidth:.infinity,minHeight:54).contentShape(Rectangle())
                }.buttonStyle(.plain)
                if !field.required && !value.isEmpty {
                    Button(t("지우기")) { value = ""; showing = false }.frame(minHeight:54)
                }
            }
            if showing {
                if dateOnly {
                    DatePicker(t(field.label),selection:$chosen,displayedComponents:.date)
                        .labelsHidden().datePickerStyle(.graphical)
                        .environment(\.locale,Locale(identifier:t.locale)).environment(\.timeZone,zone)
                } else {
                    HStack(spacing:8) {
                        dial(.hour,24,"시")
                        Text(":")
                        dial(.minute,60,"분")
                    }
                }
                Button(t("확인")) {
                    value = format.string(from:chosen)
                    showing = false
                }.buttonStyle(MainAction())
            }
        }.onChange(of:focus) { key in if key != nil { showing = false } }
    }

    private func dial(_ part: Calendar.Component, _ limit: Int, _ title: String) -> some View {
        var calendar = Calendar(identifier:.gregorian)
        calendar.timeZone = zone
        let local = calendar
        let binding = Binding<Int>(
            get:{ local.component(part,from:chosen) },
            set:{ chosen = local.date(bySetting:part,value:$0,of:chosen) ?? chosen }
        )
        return Picker(t(title),selection:binding) {
            ForEach(0..<limit,id:\.self) { n in
                Text(String(format:"%02d",n)).font(.title2.bold()).tag(n)
            }
        }.pickerStyle(.wheel).frame(maxWidth:.infinity).clipped()
    }
}
