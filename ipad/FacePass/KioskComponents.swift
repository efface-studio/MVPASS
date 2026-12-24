import SwiftUI
import AVFoundation

enum Palette {
    static let ink = Color(red: 0.083, green: 0.105, blue: 0.154)
    static let muted = Color(red: 0.33, green: 0.37, blue: 0.43)
    static let line = Color(red: 0.87, green: 0.89, blue: 0.915)
    static let blue = Color(red: 0.085, green: 0.28, blue: 0.84)
    static let paper = Color(red: 0.971, green: 0.976, blue: 0.986)
    static let green = Color(red: 0, green: 0.47, blue: 0.30)
    static let warning = Color(red: 0.65, green: 0.24, blue: 0.08)
}

private struct BrandKey: EnvironmentKey {
    static let defaultValue = KioskBrand()
}

extension EnvironmentValues {
    var kioskBrand: KioskBrand {
        get { self[BrandKey.self] }
        set { self[BrandKey.self] = newValue }
    }
}

extension KioskBrand {
    private var rgb: [Double]? {
        guard let hex = accent, hex.count == 7, hex.first == "#", let raw = Int(hex.dropFirst(),radix:16) else { return nil }
        return [16,8,0].map { Double((raw >> $0) & 255)/255 }
    }
    private func luminance(_ values: [Double]) -> Double {
        zip(values,[0.2126,0.7152,0.0722]).reduce(0) { sum, item in
            let x = item.0
            return sum + item.1 * (x <= 0.04045 ? x/12.92 : pow((x+0.055)/1.055,2.4))
        }
    }
    var fill: Color {
        guard let values = rgb else { return Palette.blue }
        return Color(red:values[0],green:values[1],blue:values[2])
    }
    var ink: Color {
        guard var values = rgb else { return Palette.blue }
        while luminance(values) > 0.16 { values = values.map { $0 * 0.95 } }
        return Color(red:values[0],green:values[1],blue:values[2])
    }
    var label: Color { luminance(rgb ?? []) > 0.179 ? .black : .white }
}

struct MovePassMark: View {
    @Environment(\.horizontalSizeClass) private var size
    @Environment(\.kioskBrand) private var brand
    var body: some View {
        if let logo = brand.logo {
            Image(decorative:logo,scale:1).resizable().scaledToFit()
                .frame(maxWidth:size == .compact ? 106 : 134,maxHeight:40,alignment:.leading)
                .accessibilityLabel("기관 로고")
        } else {
            Image("MovePassLogo").resizable().scaledToFit()
                .frame(width:size == .compact ? 106 : 136,height:39).accessibilityLabel("MovePass")
        }
    }
}

// A short tap in a ScrollView can finish before SwiftUI draws isPressed.
// Keep only the most recent key lit, without delaying its action or repeating it.
struct KeyFlash: Equatable {
    let row: Int
    let column: Int
    var preview: String?
    let id = UUID()
}

extension View {
    func clearKeyFlash(_ flash: Binding<KeyFlash?>) -> some View {
        task(id:flash.wrappedValue?.id) {
            guard let id = flash.wrappedValue?.id else { return }
            try? await Task.sleep(nanoseconds:140_000_000)
            guard !Task.isCancelled, flash.wrappedValue?.id == id else { return }
            flash.wrappedValue = nil
        }
    }
}

struct KioskKeyStyle<Surface: Shape>: ButtonStyle {
    let shape: Surface
    let fill: Color
    let flashed: Bool
    var selected = false
    var preview: String?
    @Environment(\.kioskBrand) private var brand

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed || flashed
        return configuration.label
            .foregroundStyle(pressed ? .white : selected ? brand.label : Palette.ink)
            .background(pressed ? brand.ink : selected ? brand.fill : fill, in:shape)
            .overlay(alignment:.top) {
                if pressed, let preview {
                    Text(verbatim:preview).font(.system(size:28,weight:.semibold))
                        .foregroundStyle(.white).frame(width:48,height:50)
                        .background(brand.ink,in:RoundedRectangle(cornerRadius:12))
                        .fixedSize().offset(y:-54)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
    }
}

struct MainAction: ButtonStyle {
    @Environment(\.kioskBrand) private var brand
    @Environment(\.isEnabled) private var enabled
    @Environment(\.horizontalSizeClass) private var size
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(size == .regular ? .title3.bold() : .headline)
            .frame(maxWidth: .infinity, minHeight: size == .regular ? 74 : 58)
            .foregroundStyle(brand.label).background(brand.fill, in: RoundedRectangle(cornerRadius: 13))
            .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
    }
}

struct KioskHeader: View {
    #if MVPASS_STANDALONE_LAB
    private let adminLabel = "관리자 메뉴"
    #else
    @Environment(\.visitor) private var t
    private var adminLabel: String { t("관리자 메뉴") }
    #endif
    let status: String
    let available: Bool
    let admin: () -> Void
    var body: some View {
        HStack(spacing: 9) {
            MovePassMark()
            Spacer(minLength:0)
            Circle().fill(available ? Palette.green : Palette.warning).frame(width: 7,height: 7)
                .accessibilityHidden(true)
            Text(status).font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                .lineLimit(1).minimumScaleFactor(0.74)
            Divider().frame(height: 18)
            Button(action: admin) {
                Image(systemName: "gearshape").font(.system(size: 21,weight: .medium))
                    .frame(width: 44,height: 44).contentShape(Rectangle())
            }.foregroundStyle(Palette.ink).accessibilityLabel(adminLabel)
        }
    }
}

struct CaptureMeters: View {
    @Environment(\.kioskBrand) private var brand
    let titles: [String]
    let values: [Int]
    @Environment(\.accessibilityReduceMotion) private var reduced
    var body: some View {
        HStack(spacing: titles.count > 3 ? 8 : 14) {
            ForEach(titles.indices, id: \.self) { i in
                let amount = values.indices.contains(i) ? min(100,max(0,values[i])) : 0
                let color = amount == 100 ? Palette.green : brand.ink
                VStack(alignment: .leading, spacing: 5) {
                    Text(titles[i]).font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                        .lineLimit(1).minimumScaleFactor(0.70)
                    HStack(spacing: 4) {
                        Text("\(amount)%").font((titles.count > 3 ? Font.body : .title3).monospacedDigit().weight(.semibold))
                        if amount == 100 && titles.count <= 3 { Image(systemName: "checkmark.circle.fill").font(.caption) }
                    }.lineLimit(1).minimumScaleFactor(0.75).foregroundStyle(amount > 0 ? color : Palette.muted)
                    GeometryReader { track in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Palette.line)
                            Capsule().fill(color).frame(width: track.size.width * CGFloat(amount)/100)
                                .animation(reduced ? nil : .linear(duration: 0.09),value: amount)
                        }
                    }.frame(height: 6)
                }.frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(titles[i])).accessibilityValue(Text("\(amount)퍼센트"))
            }
        }.padding(.vertical, 4)
    }
}

// Only the arrow moves. The text stays anchored to the requested side of the preview.
struct TurnBadge: View {
    #if MVPASS_STANDALONE_LAB
    private func t(_ text: String) -> String { text }
    #else
    @Environment(\.visitor) private var t
    #endif
    @Environment(\.kioskBrand) private var brand
    let direction: HeadTurn
    let holding: Bool
    let phase: Double

    var body: some View {
        let vertical = direction == .up || direction == .down
        let decreasing = direction == .left || direction == .up
        let title: [HeadTurn:String] = [.up:"위",.down:"아래",.left:"왼쪽",.right:"오른쪽"]
        let travel = min(1, phase / 0.65)
        let shift = (travel * travel * (3 - 2 * travel) - 0.5) * 12
        let opacity = min(1, max(0, min(phase / 0.13, (0.92 - phase) / 0.25)))
        VStack(spacing: 4) {
            Image(systemName: holding ? "checkmark" : "arrow.\(direction.rawValue)")
                .font(.system(size: 27,weight: .bold))
                .offset(x: holding || vertical ? 0 : decreasing ? -shift : shift,
                        y: holding || !vertical ? 0 : decreasing ? -shift : shift)
                .opacity(holding ? 1 : opacity)
                .frame(height: 30)
            Text(t(holding ? "유지" : (title[direction] ?? "")))
                .font(.system(size: 15, weight: .semibold)).lineLimit(1)
        }
        .foregroundStyle(holding ? Color.white : brand.label)
        .frame(width: 66,height: 70)
        .background(holding ? Palette.green : brand.fill, in: RoundedRectangle(cornerRadius: 18))
        .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(.white.opacity(0.56),lineWidth: 1) }
    }
}

struct TurnCue: View {
    let direction: HeadTurn
    let holding: Bool
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.scenePhase) private var scene
    @State private var start = Date()

    var body: some View {
        Group {
            if reduced || holding || scene != .active {
                TurnBadge(direction: direction,holding: holding,phase: 0.325)
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 24)) { frame in
                    let elapsed = max(0,frame.date.timeIntervalSince(start))
                    let phase = (elapsed / 1.24 + 0.17).truncatingRemainder(dividingBy: 1)
                    TurnBadge(direction: direction,holding: false,phase: phase)
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

struct CameraWindow: View {
    let session: AVCaptureSession
    let active: Bool
    let highlight: Bool
    var message: String? = nil
    var direction: HeadTurn? = nil
    var fullFrame = false
    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Color(red: 0.10, green: 0.125, blue: 0.165)
                if active {
                    Feed(session: session,fullFrame:fullFrame).accessibilityHidden(true)
                    if fullFrame {
                        RoundedRectangle(cornerRadius:23,style:.continuous)
                            .strokeBorder(highlight ? .mint : .clear,lineWidth:3)
                            .allowsHitTesting(false).accessibilityHidden(true)
                    } else {
                        Canvas { ctx, size in
                            let width = min(size.width*0.73,size.height*0.64)
                            let area = CGRect(x:(size.width-width)/2,y:(size.height-width*1.26)/2,
                                              width:width,height:width*1.26)
                            var path = Path(CGRect(origin: .zero,size: size))
                            path.addEllipse(in: area)
                            ctx.fill(path, with: .color(.black.opacity(0.36)), style: FillStyle(eoFill: true))
                            ctx.stroke(Path(ellipseIn: area), with: .color(highlight ? .mint : .white.opacity(0.92)),
                                       style: .init(lineWidth: highlight ? 3 : 1.7))
                        }.accessibilityHidden(true)
                    }
                    if let direction {
                        let inset = min(geometry.size.width * 0.134, 56)
                        let scale = min(1,geometry.size.width / 338,geometry.size.height / 225)
                        let vertical = direction == .up || direction == .down
                        let bottom = min(geometry.size.height * 0.836,geometry.size.height - 47 * scale)
                        TurnCue(direction: direction,holding: highlight).id(direction)
                            .scaleEffect(scale)
                            .position(x: vertical ? geometry.size.width/2 : direction == .left ? inset : geometry.size.width - inset,
                                      y: direction == .up ? 47 * scale : bottom)
                    }
                } else {
                    VStack(spacing: 17) {
                        Image(systemName: "viewfinder").font(.system(size: 55, weight: .light))
                        Text(message ?? "카메라 대기 중").font(.headline).multilineTextAlignment(.center)
                    }.padding(.horizontal,20).foregroundStyle(.white)
                }
            }
        }.clipShape(RoundedRectangle(cornerRadius: 23,style: .continuous))
    }
}

extension String {
    var clean: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var validRegistrationField: Bool {
        !clean.isEmpty && clean.count <= 80 && clean.rangeOfCharacter(from: .controlCharacters) == nil
    }
}

#if !MVPASS_STANDALONE_LAB
extension FormEntry {
    static func text(_ key: String,_ label: String,_ value: Binding<String>) -> FormEntry {
        FormEntry(field:DeskPage.Field(key:key,label:label,type:"text",hint:"",initial:"",options:[],required:true),value:value)
    }
}

// No placeholder is built from the outgoing text or an image of the previous visitor.
struct KioskSkeleton: View {
    @Environment(\.visitor) private var t
    let layout: KioskLoading

    init(_ layout: KioskLoading) { self.layout = layout }

    private func block(_ width: CGFloat, _ height: CGFloat, _ radius: CGFloat = 9) -> some View {
        RoundedRectangle(cornerRadius:min(radius,height/2),style:.continuous)
            .fill(Palette.line.opacity(0.54))
            .frame(width:max(0,width),height:height)
    }

    var body: some View {
        GeometryReader { bounds in
            let w = min(max(1,bounds.size.width),760)
            let h = max(1,bounds.size.height)
            let row = min(w*0.22,h*0.14,124)
            let heading = min(38,h*0.064)
            VStack(alignment:.leading,spacing:0) {
                if layout == .result {
                    VStack(spacing:22) {
                        block(row,row,row/2)
                        block(w*0.4,heading)
                        block(w*0.64,heading*0.6)
                    }.frame(width:w,height:h*0.8,alignment:.center)
                } else {
                    block(w*0.42,heading)
                    block(w*0.62,heading*0.56).padding(.top,heading*0.45)
                    Spacer().frame(height:min(42,h*0.07))
                    switch layout {
                    case .startup:
                        block(w*0.74,heading)
                        Spacer(minLength:12)
                        HStack(spacing:w*0.02) {
                            ForEach(0..<3,id:\.self) { _ in block(w*0.27,h*0.067,32) }
                        }
                        block(w,h*0.104,20).padding(.top,h*0.04)
                    case .calendar:
                        LazyVGrid(columns:Array(repeating:GridItem(.flexible(minimum:0),spacing:w*0.02),count:7),spacing:h*0.02) {
                            ForEach(0..<35,id:\.self) { _ in block(w*0.12,min(68,h*0.105),12) }
                        }
                    case .list:
                        ForEach(0..<(h > 670 ? 4 : 3),id:\.self) { _ in
                            HStack(spacing:w*0.04) {
                                block(w*0.27,row,14)
                                VStack(alignment:.leading,spacing:row*0.14) {
                                    block(w*0.33,row*0.20)
                                    block(w*0.50,row*0.14)
                                    block(w*0.27,row*0.12)
                                }
                            }.padding(.bottom,h*0.042)
                        }
                    case .form,.management:
                        ForEach(0..<3,id:\.self) { _ in
                            block(w*0.24,heading*0.54)
                            block(w,min(74,h*0.091),12).padding(.top,h*0.018).padding(.bottom,h*0.036)
                        }
                        block(w,min(82,h*0.108),14)
                    case .result: EmptyView()
                    }
                }
            }.frame(width:w,height:h*0.92,alignment:.topLeading)
                .frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.center)
        }.clipped().allowsHitTesting(false)
            .accessibilityElement(children:.ignore).accessibilityLabel(t(layout.message))
            .accessibilityIdentifier("loading." + layout.rawValue)
    }
}

struct StaffCallSkeleton: View {
    @Environment(\.visitor) private var t
    var body: some View {
        HStack(spacing:9) {
            Circle().fill(Palette.line.opacity(0.65)).frame(width:24,height:24)
            Capsule().fill(Palette.line.opacity(0.65)).frame(maxWidth:90).frame(height:19)
        }.frame(maxWidth:.infinity,minHeight:62)
            .accessibilityElement(children:.ignore).accessibilityLabel(t("호출 중"))
    }
}
#endif
