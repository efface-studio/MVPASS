import Foundation

/// The operator unlock response contains the public, versioned site form.
struct SignupForm: Equatable {
    let revision: Int
    let instructions: String
    let fields: [DeskPage.Field]

    private struct Definition: Decodable {
        struct Question: Decodable {
            let key, label, kind, hint: String
            let required, visible: Bool
            let options: [String]
        }
        let revision: Int
        let instructions: String?
        let fields: [Question]
    }

    static func read(_ object: Any?) -> SignupForm? {
        guard let object else { return SignupForm(revision:0,instructions:"",fields:[]) }
        guard JSONSerialization.isValidJSONObject(object),
              let raw = try? JSONSerialization.data(withJSONObject:object), raw.count <= 65536,
              let form = try? JSONDecoder().decode(Definition.self, from:raw),
              (0...2147483647).contains(form.revision), form.fields.count <= 12,
              Set(form.fields.map(\.key)).count == form.fields.count else { return nil }
        var items = [DeskPage.Field]()
        for q in form.fields where q.visible {
            guard q.key.range(of:#"^f_[a-z0-9_]{1,32}\z"#,options:.regularExpression) != nil,
                  ["text","long","date","number","phone","email","select","check"].contains(q.kind),
                  !q.label.isEmpty, q.label.count <= 80, q.hint.count <= 120,
                  q.kind == "select" ? (2...16).contains(q.options.count) && Set(q.options).count == q.options.count : q.options.isEmpty
            else { return nil }
            items.append(.init(key:q.key,label:q.label,type:q.kind,hint:q.hint,initial:"",
                               options:q.options,required:q.required))
        }
        return SignupForm(revision:form.revision,instructions:form.instructions ?? "",fields:items)
    }

    func problem(_ answers: [String:String]) -> String? {
        for field in fields {
            let value = answers[field.key,default:""].trimmingCharacters(in:.whitespacesAndNewlines)
            if value.isEmpty {
                if field.required { return field.label + " 항목을 입력하세요." }
                continue
            }
            let pattern: String?
            switch field.type {
            case "select":
                if !field.options.contains(value) { return field.label + " 항목을 선택하세요." }
                pattern = nil
            case "check": pattern = #"^확인\z"#
            case "phone": pattern = #"^0(?:[- ]*[0-9]){8,10}\z"#
            case "number": pattern = #"^-?[0-9]{1,12}(?:\.[0-9]{1,4})?\z"#
            case "email": pattern = #"^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+\z"#
            case "date":
                let date = ISO8601DateFormatter()
                date.formatOptions = [.withFullDate]
                guard let parsed = date.date(from:value), date.string(from:parsed) == value else {
                    return field.label + " 항목에 연도-월-일 형식으로 입력하세요."
                }
                pattern = nil
            default: pattern = nil
            }
            if value.unicodeScalars.count > (field.type == "long" ? 500 : 80) ||
                value.unicodeScalars.contains(where:{ ($0.value < 32 && !($0.value == 10 && field.type == "long")) || $0.value == 127 }) ||
                (pattern.map { value.range(of:$0,options:.regularExpression) == nil } ?? false) {
                return field.label + " 항목을 확인하세요."
            }
        }
        return nil
    }

    func submission(_ answers: [String:String]) -> [String:Any]? {
        guard problem(answers) == nil else { return nil }
        var selected = [String:String]()
        for field in fields {
            let value = answers[field.key,default:""].trimmingCharacters(in:.whitespacesAndNewlines)
            if !value.isEmpty { selected[field.key] = value }
        }
        return ["revision":revision,"answers":selected]
    }
}
