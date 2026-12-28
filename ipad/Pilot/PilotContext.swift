import Foundation

struct PilotPermit: Equatable {
    let id: String
    let sharing: String
    let camera: KioskFaceCamera
    let expires: Int64
    var valid: Bool { epoch() < expires }

    init?(_ options: JSON) {
        guard options["face_status"] as? String == "trial", options["face"] as? Bool == false,
              let data = options["face_trial"] as? JSON,
              let mode = data["camera"] as? String, let camera = KioskFaceCamera(rawValue:mode),
              camera != .unavailable,
              let scope = data["sharing"] as? String, ["site","organization"].contains(scope),
              let raw = data["id"] as? String, UUID(uuidString:raw) != nil,
              let until = data["expires"] as? Int64, until > epoch() else { return nil }
        self.camera = camera
        sharing = scope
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

/// Rosters stay in memory for this scan. The old device-only file is never imported.
struct PilotContext {
    static let file = "ios-trial"
    let permit: PilotPermit
    let client: DeviceAPI
    static let profile = "sface-2021dec-int8-v1"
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

    func gallery() throws -> PilotGallery {
        let reply = try client.post("trial-gallery", ["trial":permit.id,"profile":Self.profile])
        guard reply["action"] as? String == "eligible", permit.valid,
              reply["profile"] as? String == Self.profile,
              reply["expires"] as? Int64 == permit.expires, let checked = reply["checked"] as? Int64,
              let tickets = reply["tickets"] as? [String:String], tickets.count <= 32,
              let entries = reply["vectors"] as? [String:[String]],
              Set(entries.keys) == Set(tickets.keys) else { throw Retry("offline") }
        let keys = tickets.keys.sorted()
        let vectors: [[Vector]] = try keys.map { ref in
            guard UUID(uuidString:ref) != nil, let rows = entries[ref], rows.count == 5 else { throw Retry("store") }
            return try rows.map { try Vector(encoded:$0) }
        }
        return PilotGallery(refs:keys,templates:vectors,tickets:tickets,checked:checked)
    }

    func register(_ member: PilotMember, samples: [Vector]) throws {
        guard let grant, samples.count == 5, LocalMatch.consistent(samples) else { throw Retry("inconsistent") }
        let known = try gallery().templates
        guard known.count < 32 else { throw Retry("full") }
        guard !LocalMatch.overlaps(samples,gallery:known) else { throw Retry("similar") }
        let ref = uuid()
        let reply = try client.post("trial-enroll", ["trial":permit.id, "ref":ref, "member":member.ticket,
            "grant":grant, "version":2, "personal":true, "biometric":true, "sharing":permit.sharing,
            "profile":Self.profile, "vectors":samples.map(\.encoded)])
        guard reply["action"] as? String == "registered", reply["ref"] as? String == ref else {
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
