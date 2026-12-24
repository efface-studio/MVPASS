import Foundation

struct PilotPermit: Equatable {
    let id: String
    let expires: Int64
    var valid: Bool { epoch() < expires }

    init?(_ options: JSON) {
        guard options["face_status"] as? String == "trial", options["face"] as? Bool == false,
              let data = options["face_trial"] as? JSON,
              let raw = data["id"] as? String, UUID(uuidString:raw) != nil,
              let until = data["expires"] as? Int64, until > epoch() else { return nil }
        id = raw
        expires = until
    }
}

struct PilotMember {
    let ticket: String
    let name: String
    let login: String
    let expires: Int64
}

struct PilotGallery {
    let refs: [String]
    let templates: [[Vector]]
    let tickets: [String:String]
    let checked: Int64

    // The server accepts a signed roster for 45 seconds. Leave time to send
    // the signed attendance report, including a retry after a transport error.
    func deadline(_ permit: PilotPermit) -> Int64 { min(permit.expires, checked+39) }
}

struct PilotResult {
    let repeated: Bool
    let greeting: String
    let moment: Date
}

private struct PilotStorage: Codable {
    var trial: String
    var expires: Int64
    var entries: [String:[String]] = [:]
}

/// Transient access confined to the station queue. DeviceStore encrypts and
/// authenticates the whole file under this installation's device-only key.
struct PilotContext {
    static let file = "ios-trial"
    let permit: PilotPermit
    let client: DeviceAPI
    let store: DeviceStore
    let grant: String?

    func login(_ name: String, password: String) throws -> PilotMember {
        guard grant != nil else { throw Retry("key") }
        let reply = try client.post("member-login", ["login":name, "password":password, "intent":"trial-face"])
        guard reply["action"] as? String == "verified", let ticket = reply["grant"] as? String,
              let memberName = reply["name"] as? String, let expires = reply["expires_at"] as? Int64,
              expires > epoch() else {
            throw Retry(reply["action"] as? String == "limited" ? "limited" : "credentials")
        }
        return PilotMember(ticket:ticket,name:memberName,login:name.lowercased(),expires:expires)
    }

    func end(_ member: PilotMember) {
        _ = try? client.post("member-end", ["grant":member.ticket])
    }

    private func load() throws -> PilotStorage {
        if let bytes = try store.read(Self.file) {
            let saved = try JSONDecoder().decode(PilotStorage.self, from:bytes)
            if saved.trial == permit.id, saved.expires == permit.expires, permit.valid {
                guard saved.entries.count <= 32 else { throw Retry("store") }
                return saved
            }
            try store.remove(Self.file)
        }
        return PilotStorage(trial:permit.id,expires:permit.expires)
    }

    private func save(_ saved: PilotStorage) throws {
        if saved.entries.isEmpty { try store.remove(Self.file) }
        else { try store.write(Self.file,bytes:JSONEncoder().encode(saved)) }
    }

    func gallery() throws -> PilotGallery {
        var saved = try load()
        let refs = saved.entries.keys.sorted()
        let reply = try client.post("trial-gallery", ["trial":permit.id,"refs":refs])
        guard reply["action"] as? String == "eligible",
              reply["expires"] as? Int64 == permit.expires, let checked = reply["checked"] as? Int64,
              let tickets = reply["tickets"] as? [String:String],
              Set(tickets.keys).isSubset(of:refs) else { throw Retry("offline") }
        // A revoked/deleted account or an interrupted enrollment cannot match.
        if tickets.count != refs.count {
            saved.entries = saved.entries.filter { tickets[$0.key] != nil }
            try save(saved)
        }
        let keys = tickets.keys.sorted()
        let vectors: [[Vector]] = try keys.map { ref in
            guard let rows = saved.entries[ref], LocalMatch.validCount(rows.count) else { throw Retry("store") }
            return try rows.map { try Vector(encoded:$0) }
        }
        return PilotGallery(refs:keys,templates:vectors,tickets:tickets,checked:checked)
    }

    func register(_ member: PilotMember, samples: [Vector]) throws {
        guard let grant, samples.count == 5, LocalMatch.consistent(samples) else { throw Retry("inconsistent") }
        var saved = try load()
        guard saved.entries.count < 32 else { throw Retry("full") }
        let known = try saved.entries.values.map { try $0.map(Vector.init(encoded:)) }
        guard !LocalMatch.overlaps(samples,gallery:known) else { throw Retry("similar") }
        let ref = uuid()
        saved.entries[ref] = samples.map(\.encoded)
        // Write first. If the signed reply is lost the next eligibility check
        // reconciles this random reference without duplicating the enrollment.
        try save(saved)
        let reply = try client.post("trial-enroll", ["trial":permit.id, "ref":ref, "member":member.ticket,
            "grant":grant, "version":1, "personal":true, "biometric":true])
        guard reply["action"] as? String == "registered", reply["ref"] as? String == ref else {
            saved.entries[ref] = nil
            try save(saved)
            switch reply["action"] as? String {
            case "exists": throw Retry("linked")
            case "full": throw Retry("full")
            default: throw Retry("offline")
            }
        }
    }

    func withdraw(_ member: PilotMember) throws {
        guard let grant else { throw Retry("key") }
        let reply = try client.post("trial-withdraw", ["trial":permit.id,"member":member.ticket,"grant":grant])
        guard reply["action"] as? String == "removed" else { throw Retry("key") }
        if let ref = reply["ref"] as? String {
            var saved = try load()
            saved.entries[ref] = nil
            try save(saved)
        } else { _ = try gallery() }
    }

    func attend(_ index: Int, gallery: PilotGallery) throws -> PilotResult {
        guard permit.valid, (0...44).contains(epoch()-gallery.checked) else { throw Retry("timeout") }
        guard gallery.refs.indices.contains(index), let ticket = gallery.tickets[gallery.refs[index]] else {
            throw Retry("unknown")
        }
        let reply = try client.post("trial-attend", ["trial":permit.id,"ref":gallery.refs[index],
             "checked":gallery.checked,"ticket":ticket])
        guard let result = reply["action"] as? String, ["attended","already_attended"].contains(result),
              let name = reply["name"] as? String, let moment = reply["moment"] as? Int64 else { throw Retry("disabled") }
        let group = reply["affiliation"] as? String ?? ""
        return PilotResult(repeated:result == "already_attended",greeting:name + "님" + (group.isEmpty ? "" : " ("+group+")"),
                           moment: Date(timeIntervalSince1970:Double(moment)))
    }
}
