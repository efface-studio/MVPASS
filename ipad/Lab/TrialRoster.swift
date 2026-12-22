import Foundation
import CryptoKit

struct RegistrationConsent: Equatable, Codable {
    let agreedAt: Date
    let validUntil: Date
    let version: Int

    init(personal: Bool, biometric: Bool, at now: Date = Date()) throws {
        guard personal, biometric else { throw Retry("consent") }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        guard let end = calendar.date(byAdding: .year, value: 5, to: now), end > now
        else { throw Retry("expiry") }
        agreedAt = now
        validUntil = end
        version = 1
    }
}

struct TrialMember: Codable, Equatable, Identifiable {
    let id: UUID
    let name: String
    let affiliation: String
    let saved: Bool
    private(set) var expires: Date
    private(set) var consent: RegistrationConsent?
    private(set) var confirmations: [Date] = []
    private(set) var faceConfirmations: [Date]?

    init(id: UUID = UUID(), name: String, affiliation: String, consent: RegistrationConsent) throws {
        func field(_ raw: String, max: Int) throws -> String {
            let value = raw.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
            guard !value.isEmpty, value.count <= max, value.utf8.count <= 320,
                  value.rangeOfCharacter(from: .controlCharacters) == nil,
                  value.rangeOfCharacter(from: .illegalCharacters) == nil else { throw Retry("field") }
            return value
        }
        self.id = id
        self.name = try field(name, max: 40)
        self.affiliation = try field(affiliation, max: 60)
        saved = true
        self.consent = consent
        expires = consent.validUntil
    }

    mutating func renew(_ consent: RegistrationConsent) throws {
        guard self.consent == nil, consent.agreedAt < expires, saved else { throw Retry("consent") }
        self.consent = consent
        expires = consent.validUntil
    }

    var welcome: String { "환영합니다, \(name)님 (\(affiliation))" }

    func attendance(on day: Date) -> Date? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        return confirmations.first { calendar.isDate($0, inSameDayAs: day) }
    }

    mutating func confirm(at now: Date, face: Bool) throws {
        guard now < expires else { throw Retry("expired") }
        guard attendance(on: now) == nil else { throw Retry("already") }
        confirmations.append(now)
        if face { faceConfirmations = (faceConfirmations ?? []) + [now] }
    }
}

protocol TrialFiles: AnyObject {
    func read(_ name: String) throws -> Data?
    func write(_ name: String, bytes: Data) throws
    func remove(_ name: String) throws
}

// DeviceStore encrypts the index. Its per-member secret also protects a separate
// template file. Removing the index entry makes an orphaned file unreadable.
final class TrialRoster {
    private struct Record: Codable {
        var member: TrialMember
        let secret: Data
        var file: String { "template-" + member.id.uuidString.lowercased() }

        func seal(_ vectors: [Vector]) throws -> Data {
            guard vectors.count == 3 else { throw Retry("vectors") }
            let payload = try JSONEncoder().encode(vectors.map(\.encoded))
            let sealed = try AES.GCM.seal(payload, using: SymmetricKey(data: secret),
                                           authenticating: Data(file.utf8))
            guard let bytes = sealed.combined else { throw Retry("seal") }
            return bytes
        }

        func open(_ bytes: Data) throws -> [Vector] {
            let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: bytes),
                                          using: SymmetricKey(data: secret), authenticating: Data(file.utf8))
            let raw = try JSONDecoder().decode([String].self, from: plain)
            guard raw.count == 3 else { throw Retry("vectors") }
            return try raw.map(Vector.init(encoded:))
        }
    }

    private let files: TrialFiles
    private let index = "local-roster-v1"
    private var records: [Record] = []
    var people: [TrialMember] { records.map(\.member) }

    init(_ files: TrialFiles) { self.files = files }

    func restore(at now: Date = Date()) throws {
        clear()
        if let bytes = try files.read(index) {
            let items = try JSONDecoder().decode([Record].self, from: bytes)
            guard items.allSatisfy({ $0.member.saved && $0.secret.count == 32 }),
                  Set(items.map(\.member.id)).count == items.count else { throw Retry("index") }
            records = items
        }
        try expire(at: now)
    }

    func clear() {
        records = []
    }

    private func commit(_ next: [Record]) throws {
        let saved = next.filter(\.member.saved)
        if saved.isEmpty { try files.remove(index) }
        else { try files.write(index, bytes: JSONEncoder().encode(saved)) }
        records = next
    }

    func expire(at now: Date = Date()) throws {
        let expired = records.filter { $0.member.expires <= now }
        guard !expired.isEmpty else { return }
        try commit(records.filter { $0.member.expires > now })
        for record in expired {
            if record.member.saved { try files.remove(record.file) }
        }
    }

    func check(_ member: TrialMember) throws {
        guard !records.contains(where: {
            $0.member.id == member.id ||
            ($0.member.name.caseInsensitiveCompare(member.name) == .orderedSame &&
             $0.member.affiliation.caseInsensitiveCompare(member.affiliation) == .orderedSame)
        }) else { throw Retry("duplicate") }
    }

    func add(_ member: TrialMember, vectors: [Vector], now: Date = Date()) throws {
        try check(member)
        guard vectors.count == 3, now < member.expires else { throw Retry("vectors") }
        let record = Record(member: member, secret: SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
        guard member.saved, let consent = member.consent, consent.validUntil == member.expires,
              consent.agreedAt <= now else { throw Retry("consent") }
        try files.write(record.file, bytes: record.seal(vectors))
        do { try commit(records + [record]) }
        catch { try? files.remove(record.file); throw error }
    }

    func remove(_ id: UUID) throws {
        guard let record = records.first(where: { $0.member.id == id }) else { throw Retry("member") }
        try commit(records.filter { $0.member.id != id })
        if record.member.saved { try files.remove(record.file) }
    }

    func renew(_ id: UUID, consent: RegistrationConsent, now: Date = Date()) throws {
        var next = records
        guard let index = next.firstIndex(where: { $0.member.id == id }),
              now < next[index].member.expires, consent.agreedAt <= now else { throw Retry("expired") }
        try next[index].member.renew(consent)
        try commit(next)
    }

    func confirm(_ id: UUID, now: Date = Date(), face: Bool = false) throws {
        var next = records
        guard let index = next.firstIndex(where: { $0.member.id == id }) else { throw Retry("member") }
        try next[index].member.confirm(at: now,face: face)
        try commit(next)
    }

    func list(at now: Date = Date()) throws -> [[Vector]] {
        try expire(at: now)
        return try records.map { item in
            guard item.member.saved, let bytes = try files.read(item.file) else { throw Retry("roster") }
            return try item.open(bytes)
        }
    }
}
