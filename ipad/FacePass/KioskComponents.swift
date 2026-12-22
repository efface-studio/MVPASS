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

struct FacePassMark: View {
    var body: some View {
        HStack(spacing: 8) {
            Canvas { ctx, size in
                let s = size.width/32
                var path = Path()
                for x in [0.0,1.0] {
                    for y in [0.0,1.0] {
                        func point(_ a: Double,_ b: Double) -> CGPoint {
                            CGPoint(x: (x == 0 ? a : 32-a)*s, y: (y == 0 ? b : 32-b)*s)
                        }
                        path.move(to: point(2,10))
                        path.addLine(to: point(2,7))
                        path.addQuadCurve(to: point(7,2), control: point(2,2))
                        path.addLine(to: point(10,2))
                    }
                }
                path.move(to: CGPoint(x: 10*s,y: 16*s))
                path.addLine(to: CGPoint(x: 14*s,y: 20*s))
                path.addLine(to: CGPoint(x: 22*s,y: 11*s))
                ctx.stroke(path, with: .color(Palette.blue), style: .init(lineWidth: 3.3*s,lineCap: .round,lineJoin: .round))
            }.frame(width: 28,height: 28)
            Text("FacePass").font(.system(size: 22,weight: .bold)).tracking(-0.8)
        }.accessibilityElement(children: .combine)
    }
}

struct MainAction: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).frame(maxWidth: .infinity, minHeight: 54)
            .foregroundStyle(.white).background(Palette.blue, in: RoundedRectangle(cornerRadius: 13))
            .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.4)
    }
}

struct KioskHeader: View {
    let status: String
    let available: Bool
    let admin: () -> Void
    var body: some View {
        HStack(spacing: 9) {
            FacePassMark()
            Spacer()
            Circle().fill(available ? Palette.green : Palette.warning).frame(width: 7,height: 7)
                .accessibilityHidden(true)
            Text(status).font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
            Divider().frame(height: 18)
            Button(action: admin) {
                Image(systemName: "gearshape").font(.system(size: 21,weight: .medium))
                    .frame(width: 44,height: 44).contentShape(Rectangle())
            }.foregroundStyle(Palette.ink).accessibilityLabel("관리자 메뉴")
        }
    }
}

struct CaptureMeters: View {
    let titles: [String]
    let values: [Int]
    @Environment(\.accessibilityReduceMotion) private var reduced
    var body: some View {
        HStack(spacing: 14) {
            ForEach(titles.indices, id: \.self) { i in
                let amount = values.indices.contains(i) ? min(100,max(0,values[i])) : 0
                let color = amount == 100 ? Palette.green : Palette.blue
                VStack(alignment: .leading, spacing: 5) {
                    Text(titles[i]).font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
                    HStack(spacing: 4) {
                        Text("\(amount)%").font(.title3.monospacedDigit().weight(.semibold))
                        if amount == 100 { Image(systemName: "checkmark.circle.fill").font(.caption) }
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
    let direction: HeadTurn
    let holding: Bool
    let phase: Double

    var body: some View {
        let left = direction == .left
        let travel = min(1, phase / 0.65)
        let shift = (travel * travel * (3 - 2 * travel) - 0.5) * 12
        let opacity = min(1, max(0, min(phase / 0.13, (0.92 - phase) / 0.25)))
        VStack(spacing: 4) {
            Image(systemName: holding ? "checkmark" : left ? "arrow.left" : "arrow.right")
                .font(.system(size: 27,weight: .bold))
                .offset(x: holding ? 0 : left ? -shift : shift)
                .opacity(holding ? 1 : opacity)
                .frame(height: 30)
            Text(holding ? "유지" : left ? "왼쪽" : "오른쪽")
                .font(.system(size: 15, weight: .semibold)).lineLimit(1)
        }
        .foregroundStyle(.white)
        .frame(width: 66,height: 70)
        .background(holding ? Palette.green : Palette.blue, in: RoundedRectangle(cornerRadius: 18))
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
    var body: some View {
        GeometryReader { geometry in
            let width = min(geometry.size.width*0.73,geometry.size.height*0.64)
            let area = CGRect(x: (geometry.size.width-width)/2, y: (geometry.size.height-width*1.26)/2,
                              width: width,height: width*1.26)
            ZStack {
                Color(red: 0.10, green: 0.125, blue: 0.165)
                if active {
                    Feed(session: session).accessibilityHidden(true)
                    Canvas { ctx, size in
                        var path = Path(CGRect(origin: .zero,size: size))
                        path.addEllipse(in: area)
                        ctx.fill(path, with: .color(.black.opacity(0.36)), style: FillStyle(eoFill: true))
                        ctx.stroke(Path(ellipseIn: area), with: .color(highlight ? .mint : .white.opacity(0.92)),
                                   style: .init(lineWidth: highlight ? 3 : 1.7))
                    }.accessibilityHidden(true)
                    if let direction {
                        let inset = min(geometry.size.width * 0.134, 56)
                        let scale = min(1,geometry.size.width / 338,geometry.size.height / 225)
                        TurnCue(direction: direction,holding: highlight).id(direction)
                            .scaleEffect(scale)
                            .position(x: direction == .left ? inset : geometry.size.width - inset,
                                      y: min(geometry.size.height * 0.836,geometry.size.height - 47 * scale))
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

struct RegistrationFields: View {
    @Binding var name: String
    @Binding var affiliation: String
    var body: some View {
        Section {
            LabeledContent("이름") {
                TextField("사용자 이름", text: $name).multilineTextAlignment(.trailing)
                    .textContentType(.name).accessibilityLabel("이름")
            }
            LabeledContent("소속") {
                TextField("회사, 팀 또는 반", text: $affiliation).multilineTextAlignment(.trailing)
                    .accessibilityLabel("소속")
            }
        } header: { Text("사용자 정보") }
        .autocorrectionDisabled().textInputAutocapitalization(.never)
    }
}

extension String {
    var clean: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var validRegistrationField: Bool {
        !clean.isEmpty && clean.count <= 80 && clean.rangeOfCharacter(from: .controlCharacters) == nil
    }
}
