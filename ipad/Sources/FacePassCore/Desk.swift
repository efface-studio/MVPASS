import Foundation

enum DeskShortcut: String, CaseIterable {
    case room, visitor, item, clubs, history

    var title: String {
        switch self {
        case .room: return "장소 대관"
        case .visitor: return "행사 신청"
        case .item: return "물품 대여"
        case .clubs: return "동아리"
        case .history: return "신청 내역"
        }
    }

    // Only follow a navigation action from the signed first page. Never
    // synthesize a command or automatically submit answers for the visitor.
    func command(on page: DeskPage, member: Bool) -> String? {
        guard !page.finished, page.fields.isEmpty, self != .clubs || member else { return nil }
        let label = self == .history ? (member ? "내 신청 내역" : "접수번호로 조회") : title
        let matches = page.actions.filter { !$0.submit && $0.label == label }
        return matches.count == 1 ? matches.first?.command : nil
    }
}

struct DeskPage: Decodable, Equatable {
    struct Action: Decodable, Equatable {
        let label, detail, command: String
        let submit: Bool
        var photo, availability, location: String?
        var starts, ends: Int64?
    }
    struct Field: Decodable, Equatable {
        let key, label, type, hint, initial: String
        let options: [String]
        let required: Bool
        var minimum, maximum, increment: Int?
    }
    let title, detail: String
    let fields: [Field]
    let actions: [Action]
    let finished: Bool
    let ticket: String?
    var stage, kind, photo: String?

    static func read(_ response: [String:Any]) -> DeskPage? {
        guard response["action"] as? String == "desk", let object = response["page"] as? [String:Any],
              let data = try? JSONSerialization.data(withJSONObject: object), data.count <= 100_000,
              let page = try? JSONDecoder().decode(DeskPage.self,from:data),
              page.fields.count <= 40, Set(page.fields.map(\.key)).count == page.fields.count,
              page.actions.count <= 24, !page.title.isEmpty,
              page.actions.allSatisfy({ !$0.command.isEmpty && $0.command.count <= 4000 }),
              page.fields.allSatisfy({ ["text","phone","number","date","time","email","secret","long","select","check"].contains($0.type) }),
              !page.finished || (page.fields.isEmpty && page.actions.isEmpty) else { return nil }
        if let code = page.ticket, !code.isEmpty {
            guard page.finished, code.range(of:#"^[0-9]{12}\z"#,options:.regularExpression) != nil else { return nil }
        }
        return page
    }

    var defaults: [String:String] {
        Dictionary(uniqueKeysWithValues: fields.map { ($0.key,$0.initial) })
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
        guard !page.finished, let stage = page.stage, ["catalog","schedule","slots"].contains(stage) else {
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
