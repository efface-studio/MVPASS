import SwiftUI

struct OperatorPad: View {
    @Binding var value: String
    let busy: Bool
    let failure: String?
    var ticket = false
    let submit: (String) -> Void
    private var length: Int { ticket ? 10 : 6 }
    private var title: String { ticket ? "얼굴 등록 코드" : "관리자 키" }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let letters = ["","","ABC","DEF","GHI","JKL","MNO","PQRS","TUV","WXYZ"]
    private let digits = [[1,2,3],[4,5,6],[7,8,9],[-1,0,-2]]

    var body: some View {
        VStack(spacing: 12) {
            Text(title+" 입력").font(.title3.weight(.semibold)).tracking(-0.4)
            HStack(spacing: ticket ? 8 : 18) {
                ForEach(0..<length,id: \.self) { index in
                    Circle().fill(index < value.count ? Palette.ink : .clear)
                        .overlay(Circle().stroke(Palette.ink,lineWidth: 1.5))
                        .frame(width: 13,height: 13)
                }
            }
            .frame(height: 24)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(title).accessibilityValue("\(length)자리 중 \(value.count)자리 입력")
            .privacySensitive()
            Group {
                if busy { ProgressView().accessibilityLabel("확인 중") }
                else if let failure { Text(failure).foregroundStyle(Palette.warning) }
                else { Text("숫자 \(length)자리를 입력하세요.").foregroundStyle(Palette.muted) }
            }.font(.footnote).multilineTextAlignment(.center).frame(minHeight: 24)
            VStack(spacing: 12) {
                ForEach(digits.indices, id: \.self) { row in
                    HStack(spacing: 22) {
                        ForEach(digits[row],id: \.self) { key in
                            if key == -1 { Color.clear.frame(width: 70,height: 70).accessibilityHidden(true) }
                            else if key == -2 {
                                Button {
                                    if !value.isEmpty { value.removeLast() }
                                } label: {
                                    Image(systemName: "delete.left").font(.system(size: 23))
                                        .frame(width: 70,height: 70).contentShape(Rectangle())
                                }.buttonStyle(.plain).accessibilityLabel("한 자리 지우기").disabled(value.isEmpty)
                            } else {
                                Button {
                                    guard !busy, value.count < length else { return }
                                    value.append(String(key))
                                    if value.count == length { submit(value) }
                                } label: {
                                    VStack(spacing: -1) {
                                        Text("\(key)").font(.system(size: 31,weight: .regular))
                                        if key != 0 {
                                            Text(letters[key].isEmpty ? " " : letters[key])
                                                .font(.system(size: 10,weight: .semibold)).tracking(1.55)
                                        }
                                    }.frame(width: 70,height: 70).contentShape(Circle())
                                }
                                .buttonStyle(DigitStyle(reduceMotion: reduceMotion))
                                .accessibilityLabel("\(key)")
                            }
                        }
                    }
                }
            }.disabled(busy)
        }
        .frame(maxWidth: .infinity).foregroundStyle(Palette.ink)
        .onChange(of: failure) { error in
            if let error {
                value = ""
                UIAccessibility.post(notification: .announcement,argument: error)
            }
        }
        .onDisappear { value = "" }
    }

    private struct DigitStyle: ButtonStyle {
        let reduceMotion: Bool
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.background(
                configuration.isPressed ? Palette.blue.opacity(0.24) : Color(uiColor: .systemGray5),
                in: Circle()
            ).animation(reduceMotion ? nil : .easeOut(duration: 0.10),value: configuration.isPressed)
        }
    }
}
