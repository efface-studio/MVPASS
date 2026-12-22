import Foundation

/// Serial, non-camera worker. Only provisioned, signed local attendance endpoints
/// can be used. There is no fallback HTTP endpoint or global trust change.
final class LocalLink {
    struct Result {
        var state: LinkState
        var profiles: [UUID:LocalProfile] = [:]
        var wipeDevice: UUID?
    }

    private let files = DeviceStore()
    private let documents: URL

    init(documents: URL = FileManager.default.urls(for: .documentDirectory,in: .userDomainMask)[0]) {
        self.documents = documents
    }
    private let configName = "attendance-endpoint-v1"
    private let pendingName = "attendance-setup-v1"
    private static let cursorName = "attendance-receipts-v1"
    private var api: DeviceAPI?
    var branding: KioskBrand { api?.branding ?? KioskBrand() }
    private var cursor: LocalCheckpoint?
    private var body: JSON = [:]
    // A short-lived receipt is consumed only if the exact event has since
    // been committed to the local roster. No record is created by a lookup.
    private struct RecentCheck {
        let id: UUID, moment: Date, method: String, confirmation: JSON
    }
    private var recent: RecentCheck?

    static func previous(_ files: TrialFiles) throws -> LocalCheckpoint? {
        guard let bytes = try files.read(cursorName) else { return nil }
        return try JSONDecoder().decode(LocalCheckpoint.self,from: bytes)
    }

    private func save(_ value: LocalCheckpoint) throws {
        if let old = cursor, old == value { return }
        do {
            try files.write(Self.cursorName,bytes: JSONEncoder().encode(value))
            cursor = value
        } catch {
            // An older, cached allowance must not override a newer denial
            // simply because its receipt could not be written to storage.
            cursor?.blocked = true
            throw Retry("storage")
        }
    }

    private func setup() throws -> JSON? {
        if let data = try files.read(configName) { return try object(data) }
        let manager = FileManager.default
        let url = documents.appendingPathComponent("FacePass-setup.json")
        if manager.fileExists(atPath: url.path) {
            let attrs = try url.resourceValues(forKeys: [.fileSizeKey,.isRegularFileKey,.isSymbolicLinkKey])
            guard attrs.isRegularFile == true, attrs.isSymbolicLink != true, let size = attrs.fileSize,
                  (1...16384).contains(size) else { throw Retry("setup") }
            var config = try object(Data(contentsOf: url))
            guard let code = config["code"] as? String, (32...64).contains(code.count),
                  config["tls_ca"] is String else { throw Retry("setup") }
            _ = try DeviceAPI(config,store: files)
            config["attempt_until"] = epoch()+600
            try files.write(pendingName,bytes: encode(config))
            try manager.removeItem(at: url)
        }
        guard let pending = try files.read(pendingName) else { return nil }
        return try object(pending)
    }

    private func connect(platform: String) throws -> Bool {
        if api != nil { return true }
        guard var config = try setup() else { return false }
        guard let raw = config["device_id"] as? String, let id = UUID(uuidString: raw),
              let _ = config["tls_ca"] as? String else { throw Retry("setup") }
        let previous = try Self.previous(files)
        guard previous == nil || previous?.device == id else { throw Retry("setup") }
        let channel = try DeviceAPI(config,store: files)
        if let code = config.removeValue(forKey: "code") as? String {
            let until = config.removeValue(forKey: "attempt_until") as? Int64 ?? 0
            var paired = false
            if epoch() <= until {
                let payload = ["platform": platform,"code": code,"public_key": try files.provision()]
                if let answer = try? channel.post("pair",payload) {
                    guard answer["action"] as? String == "paired", answer["purpose"] as? String == "attendance",
                          answer["local_sync"] as? Bool == true else { throw Retry("setup") }
                    paired = true
                }
            }
            // A lost reply after a committed pair is recovered using the same key.
            if !paired {
                if epoch() > until { try files.remove(pendingName) }
                guard let reply = try? channel.post("local-sync",body),
                      let action = reply["action"] as? String, ["connected","blocked","wipe"].contains(action),
                      reply["purpose"] as? String == "attendance" else { throw Retry("pairing") }
            }
            try files.write(configName,bytes: encode(config))
            try files.remove(pendingName)
        }
        try save(previous ?? LocalCheckpoint(device: id))
        api = channel
        return true
    }

    private func request(_ values: JSON = [:]) throws -> JSON {
        guard let api else { throw Retry("setup") }
        let result = try api.post("local-sync",body.merging(values) { _,new in new })
        guard result["purpose"] as? String == "attendance" else { throw Retry("receipt") }
        switch result["action"] as? String {
        case "wipe": throw Retry("wipe")
        case "blocked": throw Retry("blocked")
        default: return result
        }
    }

    func sync(_ reports: [LocalReport], liveIDs: Set<UUID>, platform: String, health: String, memoryMB: Int? = nil) -> Result {
        body = ["app_version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown",
                "health": health]
        body["memory_mb"] = memoryMB
        do {
            guard try connect(platform: platform), var next = cursor else { return Result(state: LinkState()) }
            let greeting: JSON
            if let check = recent, abs(check.moment.timeIntervalSinceNow) <= 30,
               let report = reports.first(where: { $0.device == next.device && $0.id == check.id }),
               let offset = next.offsets[check.id],
               report.singleEvent(after:offset,at:check.moment,method:check.method) {
                recent = nil
                greeting = try request(["confirm":check.confirmation])
                _ = try next.acknowledge(greeting,id:check.id,count:1)
                try save(next)
            } else {
                if let check = recent, abs(check.moment.timeIntervalSinceNow) > 30 { recent = nil }
                greeting = try request()
                guard greeting["action"] as? String == "connected" else { throw Retry("receipt") }
            }
            guard let site = greeting["site"] as? String,
                  let revision = greeting["revision"] as? Int64, revision > 0,
                  let issued = greeting["issued_at"] as? Int64,
                  let policy = greeting["offline_seconds"] as? Int, (0...86400).contains(policy)
            else { throw Retry("receipt") }
            let check = next.needsDirectory(revision)
            if check || policy != next.offlineSeconds {
                // Invalidate the old policy before any further network calls.
                // A truncated, multi-page refresh must not open an offline window.
                next.offlineSeconds = 0
                try save(next)
            }
            next.site = site
            let relevant = reports.filter { $0.device == next.device }
            for id in Set(next.offsets.keys).subtracting(liveIDs) {
                let raw = id.uuidString.lowercased()
                let reply = try request(["retire":raw])
                guard reply["action"] as? String == "retired", reply["id"] as? String == raw else { throw Retry("receipt") }
                next.retired(id)
                try save(next)
            }
            var profiles: [UUID:LocalProfile] = [:]
            let known = check ? relevant.map(\.id).filter { (next.offsets[$0] ?? -1) >= 0 || next.inactive.contains($0) || next.conflicts.contains($0) } : []
            for start in stride(from: 0,to: known.count,by: 128) {
                let ids = known[start..<min(known.count,start+128)]
                let reply = try request(["check": ids.map { $0.uuidString.lowercased() }])
                guard reply["action"] as? String == "members",
                      reply["revision"] as? Int64 == revision,
                      reply["offline_seconds"] as? Int == policy,
                      let members = reply["members"] as? [JSON] else { throw Retry("receipt") }
                profiles.merge(try next.reconcile(members,expected: Set(ids))) { _,new in new }
                try save(next)
            }
            if check {
                next.directoryCheck = Date()
                next.directoryRevision = revision
            }
            next.blocked = false
            next.offlineSeconds = policy
            next.refreshed = Date(timeIntervalSince1970:Double(issued))
            try save(next)
            for report in relevant where !next.inactive.contains(report.id) && !next.conflicts.contains(report.id) {
                let id = report.id
                if next.offsets[id] == nil {
                    next.offsets[id] = -1
                    try save(next)
                }
                while let offset = next.offsets[id], offset < report.entryCount {
                    let batch = report.batch(from: max(0,offset))
                    let reply = try request(["member":batch.payload])
                    let proceed = try next.acknowledge(reply,id: id,count: batch.count)
                    if proceed && offset < 0 { next.directoryRevision = nil }
                    try save(next)
                    if !proceed { break }
                }
            }
            try save(next)
            return Result(state: next.status(reports,connected: true),profiles: profiles)
        } catch {
            let reason = (error as? Retry)?.reason
            var checkpoint = cursor ?? (try? Self.previous(files))
            if reason == "blocked" || reason == "wipe", var next = checkpoint {
                next.blocked = true
                try? save(next)
                checkpoint = next
            }
            let message: String?
            switch reason {
            case "setup": message = "연결 설정 확인 필요"
            case "storage": message = "기기 보관 상태 확인 필요"
            case "pairing": message = "로컬 네트워크 허용 및 연결 확인"
            case "signature","receipt": message = "서버 응답 확인 필요"
            default: message = nil
            }
            var state = checkpoint?.status(reports,connected: false,error: message) ?? LinkState(error: message)
            if reason == "blocked" || reason == "wipe" { state.blocked = true }
            return Result(state: state,wipeDevice: reason == "wipe" ? state.device : nil)
        }
    }

    // Only explicit manager input may resolve a name collision. The one-use
    // code stays in memory for this request. Never include historical events
    // until the link to the existing service membership has been confirmed.
    func linkExisting(_ report: LocalReport, code: String) throws -> Bool {
        let id = report.id
        guard var next = cursor, !next.blocked, report.device == next.device,
              next.conflicts.contains(id), next.offsets[id] == -1,
              code.utf8.count == 10, code.utf8.allSatisfy({ (48...57).contains($0) })
        else { throw Retry("link") }
        next.directoryRevision = nil
        try save(next)
        var member = report.batch(from: report.entryCount).payload
        member["link_code"] = code
        let reply = try request(["member":member])
        let linked = try next.acknowledge(reply,id:id,count:0)
        try save(next)
        return linked
    }

    struct Authorization {
        var profile: LocalProfile?
        var attended: Date?
        var until: Date?
        var offline: LinkState?
        var eventTime: Date?
    }

    // Send only a device-scoped identifier. Never extend an offline lease after
    // a failed request, invalid signature, server denial or incomplete reply.
    func authorize(_ id: UUID, device: UUID, face: Bool = true) -> Authorization {
        recent = nil
        guard var next = cursor, next.device == device, !next.blocked else { return Authorization() }
        do {
            let moment = Date()
            let stamp = Int64(moment.timeIntervalSince1970)
            let method = face ? "face" : "operator"
            let key = id.uuidString.lowercased()
            let proposal: JSON = ["at":stamp,"method":method]
            let reply = try request(["check":[key],"propose":proposal])
            guard reply["action"] as? String == "members", let rows = reply["members"] as? [JSON],
                  let revision = reply["revision"] as? Int64,
                  let seconds = reply["offline_seconds"] as? Int, (0...86400).contains(seconds)
            else { throw Retry("receipt") }
            let profiles = try next.reconcile(rows,expected: [id])
            if next.directoryRevision != revision || seconds != next.offlineSeconds {
                next.offlineSeconds = 0
                next.directoryRevision = nil
            }
            try save(next)
            if profiles[id] != nil, let ticket = reply["confirmation"] as? JSON {
                guard ticket["id"] as? String == key, ticket["at"] as? Int64 == stamp,
                      ticket["method"] as? String == method,
                      let token = ticket["token"] as? String, token.count == 64,
                      ticket["checked_at"] as? Int64 != nil else { throw Retry("receipt") }
                recent = RecentCheck(id:id,moment:moment,method:method,confirmation:ticket)
            }
            return Authorization(profile: profiles[id],attended: next.today[id],until: next.validUntil[id],
                                 eventTime:recent?.moment)
        } catch let issue as Retry where issue.reason == "offline" {
            return Authorization(offline: next.status([],connected:false))
        } catch {
            if let issue = error as? Retry, ["blocked","wipe"].contains(issue.reason) {
                next.blocked = true
                try? save(next)
            }
            return Authorization()
        }
    }

    /// Only after the camera worker has removed the linked profiles and secrets.
    func confirmWipe(_ id: UUID) throws {
        guard cursor?.device == id, cursor?.blocked == true, let api else { throw Retry("wipe") }
        let result = try api.post("wipe",[:])
        guard result["action"] as? String == "wiped" else { throw Retry("wipe") }
        try files.remove(configName)
        try files.remove(Self.cursorName)
        cursor = nil
        recent = nil
        self.api = nil
    }
}
