import Foundation

struct DeskPage: Decodable, Equatable {
    struct Action: Decodable, Equatable {
        let label, detail, command: String
        let submit: Bool
    }
    struct Field: Decodable, Equatable {
        let key, label, type, hint, initial: String
        let options: [String]
        let required: Bool
    }
    let title, detail: String
    let fields: [Field]
    let actions: [Action]
    let finished: Bool
    let ticket: String?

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
