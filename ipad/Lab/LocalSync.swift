import Foundation

struct LocalProfile {
    let name: String
    let affiliation: String
}

/// The network queue is never given the encrypted roster, a photo or a template.
/// Every outbound field is explicitly selected for this single consent purpose.
struct LocalReport {
    let device: UUID, id: UUID
    let name: String, affiliation: String
    let registered: Int64, agreed: Int64, expires: Int64
    let version: Int
    private let dates: [Date]
    private let byFace: [Date]
    var entryCount: Int { dates.count }

    init?(_ member: TrialMember, now: Date = Date()) {
        guard let scope = member.serverConsent, scope.version == 1, let initial = member.consent,
              initial.agreedAt <= scope.agreed, scope.agreed <= now, now < member.expires,
              initial.validUntil == member.expires else { return nil }
        id = member.id
        device = scope.device
        name = member.name
        affiliation = member.affiliation
        registered = Int64(initial.agreedAt.timeIntervalSince1970)
        agreed = Int64(scope.agreed.timeIntervalSince1970)
        expires = Int64(member.expires.timeIntervalSince1970)
        version = scope.version
        // Share immutable arrays with the roster until a page is actually sent.
        // A renewed seven-day enrollment can contain older, local-only records.
        func eligible(_ times: [Date]) -> [Date] {
            func allowed(_ time: Date) -> Bool { time >= initial.agreedAt && time < initial.validUntil }
            return times.allSatisfy(allowed) ? times : times.filter(allowed)
        }
        dates = eligible(member.confirmations)
        byFace = eligible(member.faceConfirmations ?? [])
    }

    func singleEvent(after offset: Int, at time: Date, method: String) -> Bool {
        guard offset >= 0, offset == dates.count-1, dates[offset] == time else { return false }
        return method == (byFace.contains(time) ? "face" : "operator")
    }

    func batch(from offset: Int) -> (payload: [String:Any],count: Int) {
        let window = dates.dropFirst(offset).prefix(64)
        let faces = window.isEmpty ? [] : Set(byFace)
        let page = window.map { time in
            ["at": Int64(time.timeIntervalSince1970), "method": faces.contains(time) ? "face" : "operator"] as [String:Any]
        }
        return (["id": id.uuidString.lowercased(),"name": name,"affiliation": affiliation,
                 "registered": registered,"agreed": agreed,"expires": expires,
                 "consent_version": version,"entries": page],page.count)
    }
}

struct LinkState: Equatable {
    var device: UUID?
    var site = ""
    var connected = false
    var blocked = false
    var pending = 0
    var error: String?
    var accepted: Set<UUID> = []
    var inactive: Set<UUID> = []
    var conflicts: Set<UUID> = []
    var rejected: Set<UUID> = []
    var refreshed: Date?
    var offlineSeconds = 0
    var validUntil: [UUID:Date] = [:]
    var retired: Set<UUID> = []
    var today: [UUID:Date] = [:]

    var title: String {
        if blocked { return "단말 사용 중지" }
        if let error { return error }
        if !connected { return device == nil ? "기기 내 저장" : "오프라인 · 기기 내 저장" }
        if !conflicts.isEmpty { return "기존 사용자 연결 필요" }
        if !rejected.isEmpty { return "출석 기간 확인 필요" }
        return pending == 0 ? "관리자 서버 연결됨" : "동기화 대기 \(pending)건"
    }

    func allows(_ member: TrialMember, now: Date = Date()) -> Bool {
        guard !blocked, member.expires > now else { return false }
        guard let grant = member.serverConsent else { return true }
        guard device == grant.device, !inactive.contains(member.id), !conflicts.contains(member.id),
              let refreshed else { return false }
        guard accepted.contains(member.id), !retired.contains(member.id),
              let end = validUntil[member.id], now < end else { return false }
        let age = now.timeIntervalSince(refreshed)
        return age >= -30 && (connected || age < Double(offlineSeconds) && offlineSeconds > 0)
    }
}

/// Acknowledgements advance only after a validated, signed response. A cursor of
/// -1 is an in-flight registration. Persisting it first makes retirement safe if a
/// response is lost or the user deletes the record during a network failure.
struct LocalCheckpoint: Codable, Equatable {
    let device: UUID
    var site = ""
    var offsets: [UUID:Int] = [:]
    var inactive: Set<UUID> = []
    var conflicts: Set<UUID> = []
    var rejected: Set<UUID> = []
    var blocked = false
    var refreshed: Date?
    var offlineSeconds = 0
    var validUntil: [UUID:Date] = [:]
    var removals: Set<UUID> = []
    var directoryRevision: Int64?
    var directoryCheck: Date?

    func needsDirectory(_ revision: Int64, now: Date = Date()) -> Bool {
        guard !blocked, revision == directoryRevision, let directoryCheck,
              TrialMember.sameDay(now,directoryCheck) else { return true }
        let elapsed = now.timeIntervalSince(directoryCheck)
        return elapsed < 0 || elapsed >= 1800 || !inactive.isEmpty && elapsed >= 60
    }
    var today: [UUID:Date] = [:]

    func status(_ reports: [LocalReport], connected: Bool, error: String? = nil) -> LinkState {
        let amount = reports.filter { $0.device == device }.reduce(0) { total, report in
            let cursor = offsets[report.id] ?? -1
            return total + max(0,report.entryCount - cursor)
        }
        return LinkState(device: device, site: site, connected: connected, blocked: blocked, pending: amount,
                         error: error, accepted: Set(offsets.compactMap { $1 >= 0 ? $0 : nil }),
                         inactive: inactive, conflicts: conflicts, rejected: rejected, refreshed: refreshed,offlineSeconds: offlineSeconds,
                         validUntil: validUntil,retired: removals,today: today)
    }

    mutating func acknowledge(_ answer: [String:Any], id: UUID, count: Int) throws -> Bool {
        guard answer["id"] as? String == id.uuidString.lowercased() else { throw Retry("receipt") }
        switch answer["action"] as? String {
        case "conflict": conflicts.insert(id); return false
        case "disabled": inactive.insert(id); return false
        case "stored":
            guard let until = answer["until"] as? Int64, until > 0,
                  let results = answer["results"] as? [String], results.count == count,
                  results.allSatisfy({ ["attended","already_attended","out_of_period"].contains($0) })
            else { throw Retry("receipt") }
            if results.contains("out_of_period") { rejected.insert(id) }
            validUntil[id] = Date(timeIntervalSince1970: Double(until))
            inactive.remove(id)
            conflicts.remove(id)
            offsets[id] = max(0,offsets[id] ?? -1) + count
            return true
        default: throw Retry("receipt")
        }
    }

    mutating func reconcile(_ rows: [[String:Any]], expected: Set<UUID>) throws -> [UUID:LocalProfile] {
        var profiles: [UUID:LocalProfile] = [:]
        var missing = expected
        var ends: [UUID:Date] = [:], attended: [UUID:Date] = [:]
        var expired = Set<UUID>()
        for row in rows {
            guard let raw = row["id"] as? String, let id = UUID(uuidString: raw), missing.remove(id) != nil,
                  let active = row["active"] as? Bool else { throw Retry("receipt") }
            if row["retired"] as? Bool == true {
                guard !active else { throw Retry("receipt") }
                expired.insert(id)
            }
            if active {
                guard let until = row["until"] as? Int64, until > 0 else { throw Retry("receipt") }
                ends[id] = Date(timeIntervalSince1970: Double(until))
                if let at = row["attended"] as? Int64 { attended[id] = Date(timeIntervalSince1970: Double(at)) }
                guard let name = row["name"] as? String, let affiliation = row["affiliation"] as? String,
                      !name.isEmpty, !affiliation.isEmpty else { throw Retry("receipt") }
                profiles[id] = LocalProfile(name: name,affiliation: affiliation)
            }
        }
        for id in expected {
            validUntil[id] = ends[id]
            today[id] = attended[id]
        }
        removals.formUnion(expired)
        inactive.formUnion(expected)
        // If a receipt was lost after redeeming a code, a signed read of this
        // device’s local ID is sufficient to resume uploading from the start.
        for id in profiles.keys where conflicts.contains(id) {
            offsets[id] = 0
            conflicts.remove(id)
        }
        inactive.subtract(conflicts)
        inactive.subtract(profiles.keys)
        return profiles
    }

    mutating func retired(_ id: UUID) {
        offsets[id] = nil
        validUntil[id] = nil
        today[id] = nil
        removals.remove(id)
        inactive.remove(id)
        conflicts.remove(id)
        rejected.remove(id)
    }
}
