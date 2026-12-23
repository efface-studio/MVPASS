import CryptoKit
import Foundation

// Last confirmed result this foreground session, independent of camera leases.
// Returning to the menu does not require opening the camera as a health probe.
enum CameraCheck {
    case standby, ready, failed

    func health(overheating: Bool, memoryPressure: Bool) -> String {
        if overheating { return "thermal" }
        if memoryPressure { return "memory" }
        switch self {
        case .standby: return "standby"
        case .ready: return "ok"
        case .failed: return "camera"
        }
    }

    var afterStop: Self { self == .failed ? .failed : .standby }
}

// Use the same business day as the institution, regardless of the kiosk's language or time zone.
enum KioskTime {
    private static func formatter(_ pattern: String, locale: String = "ko_KR") -> DateFormatter {
        let value = DateFormatter()
        value.locale = Locale(identifier: locale)
        value.calendar = Calendar(identifier: .gregorian)
        value.timeZone = TimeZone(identifier: "Asia/Seoul") ?? TimeZone(secondsFromGMT: 9 * 3600)
        value.dateFormat = pattern
        return value
    }

    // Reuse an immutable pair for a whole event list, including SwiftUI redraws.
    struct Schedule {
        private let day: DateFormatter
        private let clock: DateFormatter

        init(locale: String) {
            day = formatter("M.d (E)", locale: locale)
            clock = formatter("HH:mm", locale: locale)
        }

        func label(start: Int64, end: Int64) -> String {
            let from = Date(timeIntervalSince1970:TimeInterval(start))
            let to = Date(timeIntervalSince1970:TimeInterval(end))
            let date = day.string(from:from)
            let finish = day.string(from:to)
            if date != finish { return date + " – " + finish }
            return date + "  " + clock.string(from:from) + " – " + clock.string(from:to)
        }
    }

    private static let minute = formatter("HH:mm")
    private static let second = formatter("HH:mm:ss")
    private static let attendance = formatter("M월 d일 HH:mm:ss")
    private static let expiry = formatter("yyyy년 M월 d일 HH:mm")

    static func clock(_ date: Date, seconds: Bool = false) -> String {
        (seconds ? second : minute).string(from: date)
    }

    static func checkIn(_ timestamp: Int64) -> String {
        attendance.string(from: Date(timeIntervalSince1970: Double(timestamp)))
    }

    static func validUntil(_ timestamp: Int64) -> String {
        expiry.string(from: Date(timeIntervalSince1970: Double(timestamp)))
    }
}

/// One camera scan. Only a digest of the first candidate survives between frames.
struct QRConfirmation {
    private var pending: (digest: SHA256.Digest, time: Int64, regularRetry: Bool)?

    // A stationary code may only be decodable with enhancement. Grant one
    // confirmation pass, never a chain of unbounded retries.
    var retryNext: Bool { pending?.regularRetry == true }

    mutating func confirm(_ value: String?, at now: Int64, regularRetry: Bool = false) -> String? {
        let previous = pending
        pending = nil
        guard let value, AttendanceOptions.isCode(value), now >= 0 else { return nil }
        let digest = SHA256.hash(data: Data(value.utf8))
        if let previous {
            guard now > previous.time else { return nil }
            if now - previous.time <= 500, previous.digest == digest { return value }
        }
        pending = (digest, now, regularRetry)
        return nil
    }
}

enum EntryMethod: Hashable { case login, qr, guest }

struct AttendanceOptions: Equatable {
    let organization, site: String
    let qr, login, face: Bool
    let faceStatus: String?
    #if MVPASS_FACE_TRIAL
    let pilot: PilotPermit?
    #endif
    var pilotEnabled: Bool {
        #if MVPASS_FACE_TRIAL
        return pilot?.valid == true
        #else
        return false
        #endif
    }
    let kinds: [String]
    let frontdesk: Bool
    let facilityVisit, lookup, signup: Bool
    let titles: [String:String]
    var guestDesk: Bool { frontdesk || shortcuts.contains { $0 != .clubs && $0 != .signup } }
    func display(_ item: DeskShortcut) -> String {
        let key = item == .visitor ? "program" : item == .item ? "equipment" : item.rawValue
        guard let text = titles[key], !text.isEmpty else { return item.title }
        return text
    }
    func methods(for destination: DeskShortcut?) -> [EntryMethod] {
        guard destination != .signup else { return [] }
        return entryMethods.filter {
            guard $0 == .guest else { return true }
            if destination == .room && facilityVisit { return lookup }
            return destination != .clubs
        }
    }
    var shortcuts: [DeskShortcut] {
        DeskShortcut.allCases.filter { $0 == .signup ? signup : $0 != .history && kinds.contains($0.rawValue) }
    }
    var entryMethods: [EntryMethod] {
        guard !shortcuts.isEmpty || frontdesk else { return [] }
        var methods: [EntryMethod] = []
        if login { methods.append(.login) }
        if qr { methods.append(.qr) }
        return guestDesk ? methods + [.guest] : methods
    }
    var showsFace: Bool { face || faceStatus != nil }
    var faceNotice: String {
        switch faceStatus {
        case "model": return "이곳은 아직 얼굴 인증 설정이 끝나지 않았어요."
        case "device": return "이 기기는 얼굴 인증 승인을 기다리고 있어요."
        case "unsupported": return "이 기기는 얼굴 인증을 지원하지 않아요."
        default: return "지금은 이 기기에서 얼굴 인증을 할 수 없어요."
        }
    }
    var available: Bool { showsFace || qr || login || !shortcuts.isEmpty || frontdesk }
    var heading: String { organization == site || site.isEmpty ? organization : [organization,site].joined(separator: " · ") }
    var welcomeName: String { !organization.isEmpty ? organization : site.isEmpty ? "MovePass" : site }

    init(_ data: [String:Any] = [:], includesFace: Bool = false) {
        faceStatus = data["face_status"] as? String ?? (includesFace ? "unavailable" : nil)
        #if MVPASS_FACE_TRIAL
        pilot = PilotPermit(data)
        #endif
        organization = data["organization"] as? String ?? ""
        site = data["site"] as? String ?? ""
        face = data["face"] as? Bool == true
        qr = data["qr"] as? Bool == true
        login = data["login"] as? Bool == true
        frontdesk = data["frontdesk"] as? Bool == true
        facilityVisit = data["facility_visit"] as? Bool == true
        lookup = data["center_lookup"] as? Bool == true
        signup = data["center_signup"] as? Bool == true
        titles = data["titles"] as? [String:String] ?? [:]
        let clubs = data["clubs"] as? Bool == true && (login || qr)
        let permitted = (data["kinds"] as? [String] ?? []).filter { ["room","visitor","item"].contains($0) }
        kinds = clubs ? permitted + ["clubs"] : permitted
    }

    static func isCode(_ value: String) -> Bool {
        value.utf8.count == 48 && value.range(of: #"^MVP1\.[A-Za-z0-9_-]{43}$"#,options: .regularExpression) != nil
    }

    static func validLogin(_ name: String) -> Bool {
        name.range(of: #"^[A-Za-z0-9._-]{1,64}\z"#,options: .regularExpression) != nil
    }
}

enum AttendanceStep: Equatable {
    case home, menu, face, qr, login, sending, service, desk
    case receipt(Bool)
    case done(String, String, Int64)
    case error(String)

    var interval: Double {
        switch self {
        case .home: return 0
        case .done: return 5
        case .receipt(let hasNumber): return hasNumber ? 25 : 8
        case .error: return 12
        case .sending: return 20
        default: return 60
        }
    }

    static func answer(_ data: [String:Any]?, qr: Bool) -> AttendanceStep {
        guard let data, let action = data["action"] as? String else {
            return .error("연결 상태를 확인하고 다시 시도해 주세요.")
        }
        switch action {
        case "attended","already_attended":
            guard let name = data["name"] as? String, !name.isEmpty, name.count <= 80,
                  let moment = data["moment"] as? Int64 else { return .error("담당자에게 출석 기록을 확인해 주세요.") }
            let group = data["affiliation"] as? String ?? ""
            return .done(action == "attended" ? "출석 완료" : "오늘 이미 출석했습니다",
                         "\(name)님" + (group.isEmpty ? "" : " (\(group))"),moment)
        case "invalid":
            return .error(qr ? "회원 웹에서 새 QR 코드를 발급해 주세요." : "아이디 또는 비밀번호를 확인해 주세요.")
        case "limited": return .error("로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.")
        default: return .error("담당자에게 이용 가능 여부를 확인해 주세요.")
        }
    }
}

// Server time bounds the session. The monotonic deadline also includes the
// request's transit time, and remains fixed when a visitor touches the form.
struct DeskGrant {
    let value: String
    private let from: Int64
    private let deadline: Int64
    private let wallEnd: Int64

    func remaining(uptime: Int64, wall: Int64) -> Int64 {
        guard uptime >= from, wall >= 0 else { return 0 }
        return max(0,min(deadline - uptime, wallEnd - wall))
    }

    static func verified(_ reply: [String:Any]?) -> String? {
        guard reply?["action"] as? String == "verified",
              let token = reply?["grant"] as? String, token.utf8.count == 64,
              token.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return token
    }

    init?(_ reply: [String:Any]?, sent: Int64, uptime: Int64, wall: Int64) {
        guard let reply, let token = Self.verified(reply), sent >= 0, uptime >= sent, wall >= 0,
              let issued = reply["issued_at"] as? Int64, (1...253402300799).contains(issued),
              let seconds = reply["seconds"] as? Int64, (1...300).contains(seconds) else { return nil }
        // Older servers signed only issued_at and seconds.
        let upper = issued + seconds
        guard let end = reply["expires_at"] == nil ? upper : reply["expires_at"] as? Int64,
              end > issued, end <= upper else { return nil }
        let left = min((end-issued)*1000 - (uptime-sent),end*1000-wall)
        guard left > 0, uptime <= Int64.max-left else { return nil }
        value = token
        from = uptime
        deadline = uptime + left
        wallEnd = end * 1000
    }
}
