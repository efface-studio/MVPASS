import Foundation

enum KioskLoading: String {
    case startup, list, form, calendar, result, management

    var message: String {
        switch self {
        case .startup: return "기기 정보를 확인하고 있습니다"
        case .list, .form: return "화면을 불러오고 있습니다"
        case .calendar: return "예약 시간을 확인하고 있습니다"
        case .management: return "관리자 정보를 확인하고 있습니다"
        case .result: return "확인하고 있습니다"
        }
    }

    static func destination(service: Bool, shortcut: DeskShortcut?, page: DeskPage?, command: String) -> Self {
        guard service else { return .result }
        guard let page else { return shortcut == .history ? .form : .list }
        if let cal = page.calendar { return cal.confirm == command ? .form : .calendar }
        if let picker = page.picker, picker == command { return .calendar }
        switch page.stage {
        case "intake": return page.actions.first { $0.command == command }?.graphic == "history" ? .form : .list
        case "catalog","clubs","club","schedule","summary","history": return .form
        default: return .result
        }
    }
}

enum DeskShortcut: String, CaseIterable {
    case room, visitor, item, clubs, signup, history

    var title: String {
        switch self {
        case .room: return "장소 대관"
        case .visitor: return "행사 신청"
        case .item: return "물품 대여"
        case .clubs: return "동아리"
        case .signup: return "회원가입"
        case .history: return "신청 내역"
        }
    }

    // Only follow a navigation action from the signed first page. Never
    // synthesize a command or automatically submit answers for the visitor.
    func command(on page: DeskPage, member: Bool) -> String? {
        guard !page.finished, page.fields.isEmpty, self != .clubs || member, self != .signup || !member else { return nil }
        let label = self == .history ? (member ? "내 신청 내역" : "접수번호로 조회") : title
        let matches = page.actions.filter { !$0.submit && $0.unavailable != true && $0.label == label }
        return matches.count == 1 ? matches.first?.command : nil
    }
}

struct DeskPage: Decodable, Equatable {
    struct Action: Decodable, Equatable {
        let label, detail, command: String
        let submit: Bool
        var photo, availability, location, graphic, summary: String?
        var starts, ends: Int64?
        var unavailable: Bool?
    }
    struct Field: Decodable, Equatable {
        let key, label, type, hint, initial: String
        let options: [String]
        let required: Bool
        var minimum, maximum, increment: Int?
        var keyboard: String {
            switch key {
            case "center_password", "center_repeat": return "password"
            case "center_login": return "login"
            case "center_birth", "center_number": return "eight_digits"
            default:
                guard type == "number" else { return type }
                return increment != nil || ["minutes","code","quantity"].contains(key) ? "integer" : "number"
            }
        }
    }
    let title, detail: String
    var fields: [Field]
    var actions: [Action]
    let finished: Bool
    let ticket: String?
    var stage, kind, photo, picker: String?
    var calendar: ReservationCalendar?

    static func read(_ response: [String:Any]) -> DeskPage? {
        guard response["action"] as? String == "desk", let object = response["page"] as? [String:Any],
              let data = try? JSONSerialization.data(withJSONObject: object), data.count <= 100_000,
              var page = try? JSONDecoder().decode(DeskPage.self,from:data),
              page.fields.count <= 40, Set(page.fields.map(\.key)).count == page.fields.count,
              page.actions.count <= 24, !page.title.isEmpty,
              page.actions.allSatisfy({ !$0.command.isEmpty && $0.command.count <= 4000 }),
              page.fields.allSatisfy({ ["text","phone","number","date","time","email","secret","long","select","check"].contains($0.type) }),
              !page.finished || (page.fields.isEmpty && page.actions.isEmpty) else { return nil }
        if let code = page.ticket, !code.isEmpty {
            guard page.finished, code.range(of:#"^[0-9]{12}\z"#,options:.regularExpression) != nil else { return nil }
        }
        if let picker = page.picker {
            guard !page.finished, page.stage == "schedule", (1...4000).contains(picker.count),
                  page.actions.last?.submit == true else { return nil }
            page.fields.removeAll { $0.key == "day" || $0.key == "time" }
            page.actions[page.actions.count-1] = Action(label:"날짜와 시간 선택",detail:"",command:picker,submit:true)
        }
        if let month = page.calendar {
            guard month.valid, !page.finished, page.stage == "slots", page.fields.isEmpty,
                  page.actions.isEmpty else { return nil }
        }
        return page
    }

    var defaults: [String:String] {
        Dictionary(uniqueKeysWithValues: fields.map { ($0.key,$0.type == "secret" ? "" : $0.initial) })
    }

    func retained(_ values: [String:String]) -> [String:String] {
        let safe = Set(fields.filter { $0.type != "secret" }.map(\.key))
        return values.filter { safe.contains($0.key) }
    }

    var confirmation: Bool {
        stage == "center-confirm" && fields.isEmpty && actions.count == 2 &&
            !actions.contains { $0.submit || $0.unavailable == true }
    }

    func missing(_ values: [String:String]) -> String? {
        fields.first { field in
            let value = values[field.key,default:""].trimmingCharacters(in:.whitespacesAndNewlines)
            if value.isEmpty { return field.required }
            if field.type == "check" { return value != "확인" }
            return field.type == "select" && !field.options.contains(value)
        }?.label
    }
}

// Each digit represents one start interval in Korean local time. The station
// never constructs a booking timestamp or infers availability from its clock.
struct ReservationCalendar: Decodable, Equatable {
    let year, month, weekday, today, quantity, minutes, interval: Int
    let offsets: [Int]
    let slots: [String]
    let previous, next, confirm, refresh: String

    var valid: Bool {
        guard (1...9999).contains(year), (1...12).contains(month), (0...6).contains(weekday),
              (28...31).contains(slots.count), (0...slots.count).contains(today), quantity > 0,
              (1...43200).contains(minutes), (5...240).contains(interval), offsets.count == slots.count,
              !confirm.isEmpty, !refresh.isEmpty,
              [previous,next,confirm,refresh].allSatisfy({ $0.count <= 4000 }) else { return false }
        return slots.indices.allSatisfy { day in
            let mask = slots[day].utf8
            return (0..<1440).contains(offsets[day]) && mask.count <= 288
                && offsets[day] + (mask.count-1)*interval < 1440
                && mask.allSatisfy { $0 == 48 || $0 == 49 }
        }
    }

    struct Time: Identifiable {
        let id: Int
        let enabled: Bool
        var period: Int { id < 720 ? 0 : id < 1080 ? 1 : 2 }
        var title: String { String(format:"%02d:%02d",id/60,id%60) }
    }

    func times(_ date: Int) -> [Time] {
        guard slots.indices.contains(date-1) else { return [] }
        return slots[date-1].utf8.enumerated().map { i, bit in
            Time(id:offsets[date-1] + i*interval,enabled:bit == 49)
        }
    }
}

// Back is local navigation only. Do not retain contact details, receipt
// numbers or identity checks, or replay a signed action to restore a screen.
struct DeskTrail {
    struct Previous {
        let page: DeskPage
        let choices: [String:String]
    }
    private var history: [Previous] = []
    var available: Bool { !history.isEmpty }

    mutating func push(_ page: DeskPage, values: [String:String]) {
        guard !page.finished, let stage = page.stage, ["catalog","schedule","slots","intake","clubs"].contains(stage) else {
            clear()
            return
        }
        let options = ["quantity", "minutes", "linked", "day", "time"]
        let choices = stage == "schedule" ? values.filter { options.contains($0.key) } : [:]
        if history.count == 12 { history.removeFirst() }
        history.append(Previous(page:page, choices:choices))
    }

    mutating func back() -> Previous? { history.popLast() }
    mutating func clear() { history.removeAll() }
}
