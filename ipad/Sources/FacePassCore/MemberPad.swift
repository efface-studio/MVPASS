/// A per-visit keyboard. Only masked characters are exposed for the password step.
struct MemberPad {
    enum Layout { case letters, digits, symbols, hangul }
    private(set) var layout = Layout.letters
    private(set) var shifted = false
    private(set) var secret = false
    private var account = ""
    private var raw = ""
    private var value = ""
    var display: String { secret ? String(repeating:"•",count:value.count) : value }
    var ready: Bool { secret ? (1...256).contains(value.unicodeScalars.count) : AttendanceOptions.validLogin(value) }

    mutating func advance() {
        guard !secret, ready else { return }
        let id = value
        self = MemberPad()
        account = id
        secret = true
    }

    mutating func back() {
        guard secret else { return }
        let id = account
        self = MemberPad()
        raw = id
        value = id
    }

    mutating func consume(_ send: (String, String) -> Void) {
        guard secret, ready else { return }
        let id = account, password = value
        self = MemberPad()
        send(id,password)
    }

    var rows: [[String]] {
        func keys(_ text: String) -> [String] { text.map { String($0) } }
        let controls = secret ? ["123", layout == .symbols ? "ABC" : "#+=",
            layout == .hangul ? "ABC" : "한글","공백","!","@","."] : ["123",".","-","_"]
        let letters: [String]
        switch layout {
        case .digits:
            return [keys("123"),keys("456"),keys("789"),["ABC","0","⌫"]]
        case .letters:
            letters = ["qwertyuiop","asdfghjkl","zxcvbnm"].map { shifted ? $0.uppercased() : $0 }
        case .hangul:
            letters = [shifted ? "ㅃㅉㄸㄲㅆㅛㅕㅑㅒㅖ" : "ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ","ㅁㄴㅇㄹㅎㅗㅓㅏㅣ","ㅋㅌㅊㅍㅠㅜㅡ"]
        case .symbols:
            return [keys("!@#$%^&*()"),keys("-_=+[]{}|\\"),keys(";:'\",.<>/?"),["~","`","⌫"],controls]
        }
        return [keys("1234567890"),keys(letters[0]),keys(letters[1]),["⇧"] + keys(letters[2]) + ["⌫"],controls]
    }

    mutating func press(_ key: String) {
        switch key {
        case "ABC": layout = .letters
        case "123": layout = .digits
        case "#+=": if secret { layout = .symbols }
        case "한글": if secret { layout = .hangul }
        case "⇧": shifted.toggle(); return
        case "지우기": raw = ""; value = ""
        case "⌫":
            if !raw.isEmpty { raw.removeLast() }
            value = Self.compose(raw)
        default:
            let c = key == "공백" ? " " : key
            guard c.count == 1, secret || AttendanceOptions.validLogin(c) else { return }
            let next = secret ? Self.compose(raw+c) : value+c
            guard next.unicodeScalars.count <= (secret ? 256 : 64) else { return }
            raw += c
            value = next
        }
        shifted = false
    }

    private static let initial = Array("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ")
    private static let vowels = Array("ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ")
    private static let finals = Array(" ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")
    private static let pairs: [String:Character] = [
        "ㅗㅏ":"ㅘ","ㅗㅐ":"ㅙ","ㅗㅣ":"ㅚ","ㅜㅓ":"ㅝ","ㅜㅔ":"ㅞ","ㅜㅣ":"ㅟ","ㅡㅣ":"ㅢ",
        "ㄱㅅ":"ㄳ","ㄴㅈ":"ㄵ","ㄴㅎ":"ㄶ","ㄹㄱ":"ㄺ","ㄹㅁ":"ㄻ","ㄹㅂ":"ㄼ","ㄹㅅ":"ㄽ",
        "ㄹㅌ":"ㄾ","ㄹㅍ":"ㄿ","ㄹㅎ":"ㅀ","ㅂㅅ":"ㅄ"
    ]

    // Recompose from keystrokes for two-set backspace and final consonant carry.
    private static func compose(_ input: String) -> String {
        let raw = Array(input)
        var result = "", i = 0
        func at(_ n: Int) -> Character { n < raw.count ? raw[n] : "\0" }
        func pair(_ n: Int) -> Character? { pairs[String([at(n-1),at(n)])] }
        while i < raw.count {
            guard let head = initial.firstIndex(of:raw[i]), var vowel = vowels.firstIndex(of:at(i+1)) else {
                result.append(raw[i]); i += 1; continue
            }
            i += 2
            if let merged = pair(i), let index = vowels.firstIndex(of:merged) { vowel = index; i += 1 }
            var tail = 0
            if let index = finals.firstIndex(of:at(i)), index > 0, !vowels.contains(at(i+1)) {
                tail = index; i += 1
                if let cluster = pair(i), let index = finals.firstIndex(of:cluster), !vowels.contains(at(i+1)) {
                    tail = index; i += 1
                }
            }
            if let scalar = UnicodeScalar(0xAC00 + (head * 21 + vowel) * 28 + tail) {
                result.unicodeScalars.append(scalar)
            }
        }
        return result
    }
}
