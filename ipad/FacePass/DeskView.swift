import SwiftUI

struct DeskView: View {
    @ObservedObject var kiosk: Kiosk
    let page: DeskPage
    @State private var values: [String:String]
    @State private var warning: String
    @Environment(\.kioskBrand) private var brand

    init(kiosk: Kiosk, page: DeskPage) {
        self.kiosk = kiosk
        self.page = page
        _values = State(initialValue:kiosk.responses)
        _warning = State(initialValue:kiosk.deskMessage)
    }

    @Environment(\.horizontalSizeClass) private var size
    private var wide: Bool { size == .regular }
    private var selecting: Bool { page.stage == "catalog" }
    private var flow: DeskShortcut? { page.kind.flatMap(DeskShortcut.init(rawValue:)) }

    var body: some View {
        VStack(spacing:0) {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment:.leading,spacing:wide ? 24 : 18) {
                        heading.id("heading")
                        if let ticket = page.ticket, !ticket.isEmpty { receipt(ticket) }
                        if !warning.isEmpty {
                            Label(warning,systemImage:"exclamationmark.circle")
                                .font(.headline).foregroundStyle(Palette.warning)
                        }
                        ForEach(page.fields,id:\.key) { field in
                            DeskControl(field:field,value:Binding(get:{ values[field.key,default:""] },
                                set:{ values[field.key] = $0; kiosk.touch() }))
                        }
                        VStack(spacing:0) {
                            ForEach(page.actions.indices,id:\.self) { index in
                                let action = page.actions[index]
                                actionButton(action,proxy:proxy)
                            }
                        }
                    }.frame(maxWidth:.infinity,alignment:.leading)
                        .padding(.top,wide ? 26 : 8).padding(.bottom,24)
                }.scrollDismissesKeyboard(.interactively)
            }
            DeskFooter(kiosk:kiosk,back:!page.finished && kiosk.canGoBack,done:page.finished)
        }.privacySensitive()
            .onDisappear { values.removeAll(); warning = "" }
    }

    @ViewBuilder private var heading: some View {
        if let flow, let stage = page.stage {
            DeskProgress(flow:flow,stage:stage,wide:wide)
        }
        HStack(alignment:.center,spacing:20) {
            VStack(alignment:.leading,spacing:10) {
                if page.finished {
                    Image(systemName:"checkmark.circle.fill").font(.system(size:wide ? 68 : 50))
                        .foregroundStyle(Palette.green).accessibilityHidden(true)
                }
                Text(page.title).font(wide ? .system(size:38,weight:.bold) : .title.bold())
                    .tracking(-0.8).accessibilityAddTraits(.isHeader)
                if !page.detail.isEmpty {
                    Text(page.detail).font(wide ? .title3 : .body).foregroundStyle(Palette.muted)
                        .lineSpacing(5).fixedSize(horizontal:false,vertical:true)
                }
            }.frame(maxWidth:.infinity,alignment:.leading)
            if wide, let name = page.photo {
                DeskPhoto(key:name,icon:flow?.icon ?? "photo",width:174)
            }
        }
        if !page.fields.isEmpty { Divider() }
    }

    @ViewBuilder private func actionButton(_ action: DeskPage.Action, proxy: ScrollViewProxy) -> some View {
        if action.submit {
            Button {
                if let missing = page.missing(values) {
                    warning = "필수 입력 확인 · " + missing
                    kiosk.touch()
                    proxy.scrollTo("heading",anchor:.top)
                    UIAccessibility.post(notification:.announcement,argument:warning)
                } else {
                    kiosk.openDesk(command:action.command,values:values)
                }
            } label: {
                VStack(spacing:6) {
                    Text(action.label).font(wide ? .title2.bold() : .title3.bold())
                    if !action.detail.isEmpty { Text(action.detail).font(.body) }
                }.padding(12)
            }.buttonStyle(MainAction()).padding(.bottom,14)
        } else {
            Divider()
            Button { kiosk.openDesk(command:action.command) } label: {
                if selecting, action.availability != nil, let flow {
                    DeskListing(action:action,flow:flow,wide:wide)
                } else {
                    DeskLine(title:action.label,note:action.detail,icon:nil,wide:wide)
                }
            }.buttonStyle(KioskMenuStyle())
        }
    }

    private func receipt(_ ticket: String) -> some View {
        VStack(alignment:.leading,spacing:10) {
            Text("비회원 접수번호").font(.headline)
            Text([String(ticket.prefix(4)),String(ticket.dropFirst(4).prefix(4)),String(ticket.suffix(4))].joined(separator:" "))
                .font(.largeTitle.bold().monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
            Text("조회와 이용 처리에 필요합니다. 번호를 따로 기록하고 다른 사람에게 보여 주지 마세요.")
                .font(.callout).foregroundStyle(Palette.muted)
        }.frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,18)
            .overlay(alignment:.top) { Divider() }.overlay(alignment:.bottom) { Divider() }
    }
}

private struct DeskProgress: View {
    let flow: DeskShortcut
    let stage: String
    let wide: Bool
    @Environment(\.kioskBrand) private var brand
    private var steps: [String] {
        switch flow {
        case .room: return ["장소 선택","인원·시간","신청 정보"]
        case .item: return ["물품 선택","대여 조건","신청 정보"]
        case .visitor: return ["행사 선택","참가 정보"]
        case .history: return []
        }
    }
    private var selected: Int { stage == "catalog" ? 0 : stage == "apply" ? steps.count-1 : 1 }

    var body: some View {
        HStack(spacing:wide ? 14 : 6) {
            ForEach(steps.indices,id:\.self) { index in
                if index != 0 { Image(systemName:"chevron.right").font(.caption2).foregroundStyle(Palette.muted) }
                Text(steps[index]).font(wide ? .headline : .caption.weight(.semibold))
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
    let action: DeskPage.Action
    let flow: DeskShortcut
    let wide: Bool
    @Environment(\.kioskBrand) private var brand

    private var schedule: String? {
        guard let start = action.starts, let end = action.ends else { return nil }
        let from = Date(timeIntervalSince1970:TimeInterval(start)), to = Date(timeIntervalSince1970:TimeInterval(end))
        let format = DateFormatter()
        format.locale = Locale(identifier:"ko_KR")
        format.timeZone = TimeZone(identifier:"Asia/Seoul")
        format.dateFormat = "M.d (E)"
        let date = format.string(from:from)
        if date != format.string(from:to) { return date + " – " + format.string(from:to) }
        format.dateFormat = "HH:mm"
        return date + "  " + format.string(from:from) + " – " + format.string(from:to)
    }

    var body: some View {
        HStack(spacing:wide ? 26 : 14) {
            DeskPhoto(key:action.photo,icon:flow.icon,width:wide ? 230 : 100)
            VStack(alignment:.leading,spacing:wide ? 10 : 7) {
                if let schedule {
                    Text(schedule).font(wide ? .headline : .caption.weight(.medium)).foregroundStyle(brand.ink)
                }
                Text(action.label).font(wide ? .title.bold() : .headline).tracking(-0.6)
                if let location = action.location {
                    Text(location).font(wide ? .body : .subheadline).foregroundStyle(Palette.muted)
                }
                if let availability = action.availability {
                    Label(availability,systemImage:flow == .room ? "person.2" : flow == .item ? "shippingbox" : "ticket")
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

private struct DeskLine: View {
    let title, note: String
    let icon: String?
    let wide: Bool
    @Environment(\.kioskBrand) private var brand
    var body: some View {
        HStack(spacing:wide ? 24 : 14) {
            if let icon {
                Image(systemName:icon).font(.system(size:wide ? 46 : 32,weight:.regular))
                    .foregroundStyle(brand.ink).frame(width:wide ? 70 : 42).accessibilityHidden(true)
            }
            VStack(alignment:.leading,spacing:8) {
                Text(title).font(wide ? .title2.bold() : .headline)
                if !note.isEmpty {
                    Text(note).foregroundStyle(Palette.muted).font(wide ? .title3 : .callout)
                }
            }.frame(maxWidth:.infinity,alignment:.leading)
            Image(systemName:"chevron.right").font(.headline).foregroundStyle(Palette.muted).accessibilityHidden(true)
        }.padding(.vertical,wide ? 26 : 20).padding(.trailing,8)
            .frame(minHeight:wide ? 94 : 72)
            .multilineTextAlignment(.leading).contentShape(Rectangle())
    }
}

struct ServiceEntry: View {
    @ObservedObject var kiosk: Kiosk
    @Environment(\.horizontalSizeClass) private var size
    private var wide: Bool { size == .regular }
    private var history: Bool { kiosk.shortcut == .history }

    var body: some View {
        GeometryReader { frame in
            ScrollView {
                VStack(alignment:.leading,spacing:0) {
                    Text(kiosk.shortcut?.title ?? "현장 접수")
                        .font(wide ? .largeTitle.bold() : .title.bold()).accessibilityAddTraits(.isHeader)
                    Text(history ? "신청 내역을 확인할 방법을 선택해 주세요." : "접수 방법을 선택해 주세요. 출석은 별도로 기록합니다.")
                        .font(wide ? .title3 : .body).foregroundStyle(Palette.muted).padding(.top,12).padding(.bottom,32)
                    if kiosk.screen.services.login {
                        row("회원 로그인","아이디와 비밀번호로 본인을 확인합니다.","person.crop.circle") { kiosk.choose(.login) }
                    }
                    if kiosk.screen.services.qr {
                        row("회원 QR","회원 웹에서 발급한 QR을 보여 주세요.","qrcode.viewfinder") { kiosk.choose(.qr) }
                    }
                    row(history ? "접수번호로 조회" : "비회원으로 계속",
                        history ? "접수할 때 받은 번호를 입력합니다." : "회원가입 없이 현장에서 신청합니다.",
                        history ? "doc.text.magnifyingglass" : "person") { kiosk.openDesk() }
                    Divider()
                }.frame(maxWidth:.infinity,minHeight:frame.size.height,alignment:.leading)
            }
        }
        DeskFooter(kiosk:kiosk,back:false,done:false)
    }

    private func row(_ title: String, _ note: String, _ icon: String, _ tap: @escaping () -> Void) -> some View {
        Group {
            Divider()
            Button(action:tap) { DeskLine(title:title,note:note,icon:icon,wide:wide) }.buttonStyle(KioskMenuStyle())
        }
    }
}

private struct DeskFooter: View {
    @ObservedObject var kiosk: Kiosk
    let back, done: Bool
    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        Divider()
        HStack(spacing:12) {
            if back {
                Button(action:kiosk.deskBack) {
                    Label("이전",systemImage:"chevron.left").font(.title3.bold())
                        .frame(minWidth:90,minHeight:62).contentShape(Rectangle())
                }.buttonStyle(KioskMenuStyle())
            }
            Spacer()
            if !done && size == .regular {
                Text("60초 동안 입력이 없으면 처음으로 돌아갑니다.").font(.callout).foregroundStyle(Palette.muted)
                Spacer()
            }
            Button { kiosk.choose(.home) } label: {
                Label("처음으로",systemImage:"house").font(.title3.bold())
                    .frame(minWidth:120,minHeight:62).contentShape(Rectangle())
            }.buttonStyle(KioskMenuStyle())
        }.padding(.vertical,8)
    }
}

struct DeskControl: View {
    let field: DeskPage.Field
    @Binding var value: String

    private var keyboard: UIKeyboardType {
        switch field.type {
        case "phone","secret": return .numberPad
        case "number","date","time": return .numbersAndPunctuation
        case "email": return .emailAddress
        default: return .default
        }
    }

    @Environment(\.horizontalSizeClass) private var size
    private var wide: Bool { size == .regular }

    var body: some View {
        let label = field.label + (field.required ? "" : " (선택)")
        VStack(alignment:.leading,spacing:10) {
            if field.type == "check" {
                Toggle(label,isOn:Binding(get:{ value == "확인" },set:{ value = $0 ? "확인" : "" }))
                    .font(wide ? .title3.weight(.medium) : .body)
                    .frame(minHeight:56)
            } else {
                Text(label).font(wide ? .title3.weight(.semibold) : .headline)
                if field.type == "number", let lo = field.minimum, let hi = field.maximum,
                   let increment = field.increment, increment > 0, hi >= lo {
                    HStack(spacing:10) {
                        counter("minus",label+" 줄이기",lo,hi,-increment)
                        TextField("숫자",text:$value)
                            .keyboardType(.numberPad).multilineTextAlignment(.center)
                            .font(.title2.bold().monospacedDigit())
                            .accessibilityLabel(label).frame(minHeight:60)
                        counter("plus",label+" 늘리기",lo,hi,increment)
                    }.overlay { RoundedRectangle(cornerRadius:12).strokeBorder(Palette.line).allowsHitTesting(false) }
                } else {
                    Group {
                        switch field.type {
                        case "select":
                            Menu {
                                if !field.required { Button("선택 해제") { value = "" } }
                                ForEach(field.options,id:\.self) { item in
                                    Button { value = item } label: {
                                        if value == item { Label(item,systemImage:"checkmark") } else { Text(item) }
                                    }
                                }
                            } label: {
                                HStack {
                                    Text(value.isEmpty ? "선택하세요" : value)
                                        .foregroundStyle(value.isEmpty ? Palette.muted : Palette.ink)
                                    Spacer()
                                    Image(systemName:"chevron.down")
                                }.contentShape(Rectangle())
                            }
                        case "date", "time":
                            DeskDate(field:field,value:$value)
                        case "secret":
                            SecureField("접수번호",text:$value).keyboardType(.numberPad)
                        default:
                            TextField(field.label + " 입력",text:$value,axis:field.type == "long" ? .vertical : .horizontal)
                                .lineLimit(field.type == "long" ? 6 : 1).keyboardType(keyboard)
                        }
                    }.font(wide ? .title3 : .body).accessibilityLabel(label)
                        .padding(.horizontal,18).padding(.vertical,12)
                        .frame(maxWidth:.infinity,minHeight:wide ? 70 : 58,alignment:.leading)
                        .overlay { RoundedRectangle(cornerRadius:10).strokeBorder(Palette.line).allowsHitTesting(false) }
                }
            }
            if !field.hint.isEmpty && !["YYYY-MM-DD","24시간 기준 HH:MM"].contains(field.hint) {
                Text(field.hint).font(wide ? .body : .callout).foregroundStyle(Palette.muted)
            }
        }.textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.oneTimeCode)
    }

    private func counter(_ icon: String, _ label: String, _ lower: Int, _ upper: Int, _ delta: Int) -> some View {
        let current = min(upper,max(lower,Int(value) ?? lower))
        let choice = current.addingReportingOverflow(delta)
        return Button {
            value = String(choice.partialValue)
        } label: {
            Image(systemName:icon).font(.title2.weight(.medium))
                .frame(width:wide ? 88 : 68,height:wide ? 72 : 60)
                .contentShape(Rectangle())
        }.accessibilityLabel(label).buttonStyle(KioskMenuStyle())
            .disabled(choice.overflow || !(lower...upper).contains(choice.partialValue))
    }
}

private struct DeskDate: View {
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
        HStack(spacing:12) {
            Image(systemName:dateOnly ? "calendar" : "clock").accessibilityHidden(true)
            if value.isEmpty {
                Button(dateOnly ? "날짜 선택" : "시간 선택") { value = format.string(from:Date()) }
                    .frame(minHeight:44)
            } else {
                DatePicker(field.label,selection:Binding(
                    get:{ format.date(from:value) ?? Date() },
                    set:{ value = format.string(from:$0) }
                ),displayedComponents:dateOnly ? .date : .hourAndMinute)
                    .labelsHidden().datePickerStyle(.compact)
                    .environment(\.locale,Locale(identifier:"ko_KR")).environment(\.timeZone,zone)
                if !field.required {
                    Spacer()
                    Button("지우기") { value = "" }.frame(minHeight:44)
                }
            }
        }
    }
}
