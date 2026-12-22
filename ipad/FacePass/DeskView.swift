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

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment:.leading,spacing:18) {
                    Text(page.title).font(.title.bold()).id("heading")
                    if !page.detail.isEmpty {
                        Text(page.detail).font(.body).foregroundStyle(Palette.muted)
                            .fixedSize(horizontal:false,vertical:true)
                    }
                    if let ticket = page.ticket, !ticket.isEmpty {
                        VStack(alignment:.leading,spacing:8) {
                            Text("비회원 접수번호").font(.headline)
                            Text([String(ticket.prefix(4)),String(ticket.dropFirst(4).prefix(4)),String(ticket.suffix(4))].joined(separator:" "))
                                .font(.title.bold().monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
                            Text("조회와 이용 처리에 필요합니다. 번호를 따로 기록하고 다른 사람에게 보여 주지 마세요.")
                                .font(.callout)
                        }.padding(20).frame(maxWidth:.infinity,alignment:.leading)
                            .background(brand.fill.opacity(0.08),in:RoundedRectangle(cornerRadius:16))
                    }
                    if !warning.isEmpty {
                        Text(warning).font(.headline).foregroundStyle(Palette.warning)
                    }
                    ForEach(page.fields,id:\.key) { field in
                        DeskControl(field:field,value:Binding(get:{ values[field.key,default:""] },
                                           set:{ values[field.key] = $0; kiosk.touch() }))
                    }
                    ForEach(page.actions.indices,id:\.self) { index in
                        let action = page.actions[index]
                        Button {
                            if action.submit, let missing = page.missing(values) {
                                warning = "필수 입력 확인 · " + missing
                                kiosk.touch()
                                proxy.scrollTo("heading",anchor:.top)
                                UIAccessibility.post(notification:.announcement,argument:warning)
                            } else {
                                kiosk.openDesk(command:action.command,values:action.submit ? values : [:])
                            }
                        } label: {
                            HStack(spacing:12) {
                                VStack(alignment:.leading,spacing:6) {
                                    Text(action.label).font(.title3.bold())
                                    if !action.detail.isEmpty { Text(action.detail).font(.body) }
                                }.multilineTextAlignment(.leading)
                                Spacer()
                                Image(systemName:"chevron.right").accessibilityHidden(true)
                            }.padding().frame(maxWidth:.infinity,minHeight:62)
                                .background(action.submit ? brand.fill : brand.fill.opacity(0.07),in:RoundedRectangle(cornerRadius:14))
                                .foregroundStyle(action.submit ? brand.label : brand.ink)
                        }.buttonStyle(.plain)
                    }
                    if !page.finished {
                        Text("입력이 없으면 60초 후 화면이 초기화됩니다.").font(.footnote).foregroundStyle(Palette.muted)
                    }
                }.padding(.vertical,12).frame(maxWidth:520,alignment:.leading).frame(maxWidth:.infinity)
            }.privacySensitive().scrollDismissesKeyboard(.interactively)
                .onDisappear { values.removeAll(); warning = "" }
        }
    }
}

private struct DeskControl: View {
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

    var body: some View {
        let label = field.label + (field.required ? "" : " (선택)")
        VStack(alignment:.leading,spacing:8) {
            if field.type == "check" {
                Toggle(label,isOn:Binding(get:{ value == "확인" },set:{ value = $0 ? "확인" : "" }))
                    .frame(minHeight:48)
            } else {
                Text(label).font(.headline)
                Group {
                    switch field.type {
                    case "select":
                        Picker(label,selection:$value) {
                            Text("선택하세요").tag("")
                            ForEach(field.options,id:\.self) { Text($0).tag($0) }
                        }.labelsHidden().pickerStyle(.menu)
                    case "secret":
                        SecureField("접수번호",text:$value).keyboardType(.numberPad)
                    default:
                        TextField(field.hint,text:$value,axis:field.type == "long" ? .vertical : .horizontal)
                            .lineLimit(field.type == "long" ? 6 : 1).keyboardType(keyboard)
                    }
                }.accessibilityLabel(label).padding(14).frame(maxWidth:.infinity,minHeight:52,alignment:.leading)
                    .background(Palette.paper,in:RoundedRectangle(cornerRadius:12))
            }
            if !field.hint.isEmpty { Text(field.hint).font(.callout).foregroundStyle(Palette.muted) }
        }.textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.oneTimeCode)
    }
}
