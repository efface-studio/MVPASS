import Foundation

/// The account belongs only to this assisted registration. It is never
/// encoded as part of the organization's configurable form responses.
struct AssistedMember {
    var login = ""
    var password = ""
    var confirmation = ""

    var problem: String? {
        if login.isEmpty { return nil }
        guard login.range(of:"^[a-zA-Z0-9._-]{1,64}$",options:.regularExpression) != nil else {
            return "아이디는 영문, 숫자, 마침표, 밑줄, 하이픈으로 입력해 주세요."
        }
        guard password.trimmingCharacters(in:.whitespacesAndNewlines).unicodeScalars.count >= 8,
              password.unicodeScalars.count <= 256, password != login, password != login.lowercased() else {
            return "비밀번호는 아이디와 다르게 8자 이상 입력해 주세요."
        }
        return password == confirmation ? nil : "비밀번호가 일치하지 않습니다."
    }

    var credentials: [String:String]? {
        guard !login.isEmpty, problem == nil else { return nil }
        return ["login":login,"password":password]
    }
}

/// A per-visit keyboard. Only the login display can opt in to showing its password.
struct MemberPad {
    enum Layout { case letters, digits, symbols, hangul }
    private(set) var layout = Layout.letters
    private(set) var shifted = false
    private(set) var secret = false
    private var account = ""
    private var raw = ""
    private var value = ""
    private var field: String?
    private var replacing = false
    private var numeric: Bool { ["phone","secret","integer","number","eight_digits"].contains(field ?? "") }
    private var full: Bool { secret || (field != nil && field != "login") }
    // Never expose the contents of a login or password step to the form renderer.
    var response: String? { field == nil ? nil : value }

    private var enteringAddress: Bool { connecting && !secret && !value.contains(".") }
    private var connecting = false
    init(connecting: Bool = false) { self.connecting = connecting }

    init(field: String, initial: String, korean: Bool) {
        self.field = field
        raw = initial
        value = initial
        layout = numeric ? .digits : (korean && !["email","invite","password","login"].contains(field) ? .hangul : .letters)
        replacing = field == "integer" && !initial.isEmpty
    }

    private var limit: Int {
        switch field {
        case "phone": return 11
        case "secret": return 12
        case "eight_digits": return 8
        case "login": return 64
        case "password": return 256
        case "invite": return 16384
        case "long": return 500
        case nil: return secret ? 256 : (connecting ? 96 : 64)
        default: return 80
        }
    }
    var allowsKeyPreview: Bool { !secret && !["secret","invite","password"].contains(field ?? "") }
    var display: String { allowsKeyPreview ? value : String(repeating:"•",count:value.count) }
    func loginDisplay(revealPassword: Bool) -> String {
        secret && revealPassword ? value : display
    }
    var ready: Bool {
        guard field == nil else { return false }
        if secret { return ((connecting ? 8 : 1)...256).contains(value.unicodeScalars.count) }
        if connecting {
            return value.range(of: #"^[a-zA-Z0-9가-힣](?:[a-zA-Z0-9가-힣-]{0,61}[a-zA-Z0-9가-힣])?\.[a-zA-Z0-9][a-zA-Z0-9_-]{1,31}$"#,
                               options:.regularExpression) != nil
        }
        return AttendanceOptions.validLogin(value)
    }

    mutating func advance() {
        guard !secret, ready else { return }
        let id = value
        self = MemberPad(connecting:connecting)
        account = id
        secret = true
    }

    mutating func back() {
        guard secret else { return }
        let id = account
        self = MemberPad(connecting:connecting)
        raw = id
        value = id
    }

    mutating func consume(_ send: (String, String) -> Void) {
        guard secret, ready else { return }
        let id = account, password = value
        self = MemberPad(connecting:connecting)
        send(id,password)
    }

    var rows: [[String]] {
        func keys(_ text: String) -> [String] { text.map { String($0) } }
        let accountKeys = enteringAddress
            ? ["123",layout == .hangul ? "ABC" : "한글",".","-","_"] : ["123",".","-","_"]
        let controls = full ? ["123", layout == .symbols ? "ABC" : "#+=",
            layout == .hangul ? "ABC" : "한글","공백",field == "long" ? "↵" : "!","@","."] : accountKeys
        let letters: [String]
        switch layout {
        case .digits:
            let last = field == "number" ? ["-","0",".","⌫"] : [numeric ? "지우기" : "ABC","0","⌫"]
            return [keys("123"),keys("456"),keys("789"),last]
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
        if numeric && !["⌫","지우기"].contains(key) {
            let n = key.count == 1 && "0123456789".contains(key)
            let decimal = field == "number" && ((key == "-" && raw.isEmpty) || (key == "." && !raw.contains(".")))
            guard n || decimal else { return }
            if replacing { raw = ""; value = "" }
        }
        replacing = false
        switch key {
        case "ABC": layout = .letters
        case "123": layout = .digits
        case "#+=": if full { layout = .symbols }
        case "한글": if full || enteringAddress { layout = .hangul }
        case "⇧": shifted.toggle(); return
        case "지우기": raw = ""; value = ""
        case "⌫":
            if !raw.isEmpty { raw.removeLast() }
            value = Self.compose(raw)
        default:
            let c = key == "공백" ? " " : key == "↵" && field == "long" ? "\n" : key
            guard c.count == 1, let character = c.first else { return }
            let jamo = enteringAddress && layout == .hangul &&
                (Self.initial.contains(character) || Self.vowels.contains(character))
            guard full || jamo || AttendanceOptions.validLogin(c) else { return }
            let next = full || enteringAddress ? Self.compose(raw+c) : value+c
            guard next.unicodeScalars.count <= limit else { return }
            if enteringAddress && c == "." { layout = .letters }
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
