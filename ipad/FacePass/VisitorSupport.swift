import AVFoundation
import SwiftUI

enum VisitorLanguage: String, CaseIterable {
    case ko, en, zh, ja
    var name: String {
        switch self {
        case .ko: return "한국어"
        case .en: return "English"
        case .zh: return "中文"
        case .ja: return "日本語"
        }
    }
    var locale: String {
        switch self {
        case .ko: return "ko-KR"
        case .en: return "en-US"
        case .zh: return "zh-CN"
        case .ja: return "ja-JP"
        }
    }
    private static let flags: [VisitorLanguage:UIImage] = Dictionary(uniqueKeysWithValues:
        allCases.compactMap { value -> (VisitorLanguage,UIImage)? in
            let country = String(value.locale.suffix(2)).lowercased()
            guard let file = Bundle.main.url(forResource:country,withExtension:"png",subdirectory:"kiosk/flags"),
                  let image = UIImage(contentsOfFile:file.path) else { return nil }
            return (value,image)
        })
    var flag: UIImage? { Self.flags[self] }

    private static let strings: [String:[String]] = {
        guard let url = Bundle.main.url(forResource:"copy",withExtension:"json",subdirectory:"kiosk"),
              let data = try? Data(contentsOf:url),
              let table = try? JSONDecoder().decode([String:[String]].self,from:data) else { return [:] }
        return table
    }()

    func callAsFunction(_ key: String) -> String {
        guard self != .ko, !key.isEmpty else { return key }
        if let values = Self.strings[key], values.count == 3 {
            return values[self == .en ? 0 : self == .zh ? 1 : 2]
        }
        if key.contains("\n") { return key.components(separatedBy:"\n").map { self($0) }.joined(separator:"\n") }
        if key.contains(" · ") { return key.components(separatedBy:" · ").map { self($0) }.joined(separator:" · ") }
        if let digits = key.rangeOfCharacter(from:.decimalDigits), key.count < 40 {
            let number = String(key[digits.lowerBound...].prefix(while:\.isNumber))
            let template = key.replacingOccurrences(of:number,with:"{n}")
            if !number.isEmpty, Self.strings[template] != nil {
                return self(template).replacingOccurrences(of:"{n}",with:number)
            }
        }
        if key.hasSuffix(" (선택)") { return self(String(key.dropLast(5))) + " (" + self("선택") + ")" }
        return key
    }
}

private struct VisitorKey: EnvironmentKey {
    static let defaultValue = VisitorLanguage.ko
}
extension EnvironmentValues {
    var visitor: VisitorLanguage {
        get { self[VisitorKey.self] }
        set { self[VisitorKey.self] = newValue }
    }
}

struct LanguageBar: View {
    @ObservedObject var kiosk: Kiosk
    @Environment(\.dynamicTypeSize) private var size
    let width: CGFloat

    var body: some View {
        let count = width >= (kiosk.largeText ? 730 : 650) && !size.isAccessibilitySize ? 4 : width >= 274 ? 2 : 1
        LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:10),count:count),spacing:10) {
            ForEach(VisitorLanguage.allCases,id:\.self) { language in
                let selected = language == kiosk.language
                Button { kiosk.setLanguage(language) } label: {
                    HStack(spacing:9) {
                        if let image = language.flag {
                            Image(uiImage:image).renderingMode(.original)
                                .resizable().frame(width:width >= 540 ? 34 : 26,height:width >= 540 ? 23 : 18)
                                .clipShape(RoundedRectangle(cornerRadius:3))
                                .overlay { RoundedRectangle(cornerRadius:3).stroke(.black.opacity(0.1),lineWidth:0.6) }
                                .accessibilityHidden(true)
                        }
                        Text(language.name).font(width >= 540 ? .title3.weight(.semibold) : .body.weight(.semibold))
                            .lineLimit(1).minimumScaleFactor(0.72)
                    }
                    .foregroundStyle(selected ? kiosk.screen.brand.ink : Palette.ink)
                    .padding(.horizontal,6)
                    .frame(maxWidth:.infinity,minHeight:width >= 540 ? 64 : 54)
                    .background(Color.white,in:Capsule())
                    .overlay { Capsule().strokeBorder(selected ? kiosk.screen.brand.ink : Color(.systemGray4),lineWidth:selected ? 2 : 1) }
                    .contentShape(Capsule())
                }.buttonStyle(KioskMenuStyle())
                    .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
    }
}

enum HelpOverlay: String, Identifiable {
    case guide, confirm, failed
    var id: String { rawValue }
}

struct AssistanceBar: View {
    @ObservedObject var kiosk: Kiosk
    @Environment(\.visitor) private var t
    @Environment(\.horizontalSizeClass) private var size
    private var label: String {
        switch kiosk.helpStatus {
        case "sending": return "호출 중"
        case "accepted": return "직원 확인"
        case "requested": return "호출 완료"
        default: return "직원 호출"
        }
    }

    var body: some View {
        switch kiosk.step {
        case .receipt, .done, .sending: EmptyView()
        default:
            HStack(spacing:8) {
                if kiosk.step == .home {
                    control(kiosk.largeText ? "기본 크기" : "크게 보기","textformat.size") { kiosk.toggleLargeText() }
                } else if kiosk.step == .menu || (kiosk.step == .login && size != .regular) {
                    control("처음으로","house") { kiosk.choose(.home) }
                }
                control("이용 안내","questionmark.circle") {
                    kiosk.helpOverlay = .guide
                    kiosk.touch()
                }
                if kiosk.helpStatus == "sending" {
                    StaffCallSkeleton()
                } else {
                    control(label,"bell") {
                        kiosk.helpOverlay = .confirm
                        kiosk.touch()
                    }.disabled(!kiosk.screen.online || kiosk.helpStatus != "idle")
                }
            }
            .overlay(alignment:.top) { Divider() }
            .sheet(item:$kiosk.helpOverlay) { kind in
                HelpSheet(kiosk:kiosk,kind:kind)
            }
        }
    }

    private func control(_ label: String, _ icon: String, perform: @escaping () -> Void) -> some View {
        Button(action:perform) {
            let row = size == .regular && !kiosk.largeText
            let layout = row ? AnyLayout(HStackLayout(spacing:8)) : AnyLayout(VStackLayout(spacing:5))
            layout {
                Image(systemName:icon).font(.title3).accessibilityHidden(true)
                Text(t(label)).font(size == .regular ? .title3.bold() : .subheadline.bold())
                    .multilineTextAlignment(.center).fixedSize(horizontal:false,vertical:true)
            }
            .padding(.vertical,9)
            .frame(maxWidth:.infinity,minHeight:size == .regular ? 72 : 56)
            .contentShape(Rectangle())
        }.buttonStyle(KioskMenuStyle())
    }
}

private struct HelpSheet: View {
    @ObservedObject var kiosk: Kiosk
    let kind: HelpOverlay
    @State private var player = AVSpeechSynthesizer()
    @State private var unavailable = false
    private var t: VisitorLanguage { kiosk.language }
    private var instructions: String {
        let key: String
        switch kiosk.step {
        case .home: key = "언어와 글자 크기를 선택하고 시작하기를 누르세요."
        case .menu: key = "화면에서 원하는 서비스를 누르세요."
        case .service: key = "본인 확인 방법을 하나 선택하세요."
        case .login: key = kiosk.passwordStep ? "비밀번호를 입력한 뒤 로그인 버튼을 누르세요." :
            "화면의 키보드로 아이디를 입력한 뒤 다음을 누르세요."
        case .face: key = "카메라를 바라봐 주세요."
        case .qr: key = "회원 QR을 카메라에 보여 주세요."
        case .desk: key = "표시된 항목을 확인하고 화면 아래의 버튼을 누르세요."
        default: key = "이용을 마쳤다면 처음으로를 누르세요."
        }
        return t(key) + "\n\n" + t("필요할 때 직원 호출을 누르면 이 기기에서 도움을 요청할 수 있어요.")
    }
    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:24) {
                switch kind {
                case .guide:
                    Text(t("이용 안내")).font(.largeTitle.bold())
                    Text(instructions).font(.title2).lineSpacing(6)
                    if unavailable {
                        Text(t("이 기기에서는 선택한 언어를 읽을 수 없어요.")).foregroundStyle(Palette.warning)
                    }
                    Button(t("안내 듣기")) {
                        kiosk.touch()
                        player.stopSpeaking(at:.immediate)
                        guard let voice = AVSpeechSynthesisVoice(language:t.locale) else { unavailable = true; return }
                        let phrase = AVSpeechUtterance(string:instructions)
                        phrase.voice = voice
                        phrase.rate = AVSpeechUtteranceDefaultSpeechRate * 0.86
                        player.speak(phrase)
                    }.buttonStyle(MainAction())
                case .confirm:
                    Text(t("직원을 부를까요?")).font(.largeTitle.bold())
                    Text(t("직원에게 기기 위치와 선택한 언어를 알립니다.")).font(.title2)
                    Button(t("호출하기")) { kiosk.requestStaff() }.buttonStyle(MainAction())
                        .disabled(!kiosk.screen.online || kiosk.helpStatus != "idle")
                case .failed:
                    Text(t("호출할 수 없어요. 안내 데스크에 문의해 주세요.")).font(.title2.bold())
                }
                Button { kiosk.helpOverlay = nil } label: {
                    Text(t("닫기")).font(.title3.bold()).frame(maxWidth:.infinity,minHeight:68)
                }
            }.padding(28)
        }.presentationDetents([.medium,.large]).onDisappear { player.stopSpeaking(at:.immediate) }
    }
}
