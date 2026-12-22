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

/// Server consent is separate from the initial, device-only biometric consent.
/// It is bound to a single provisioned device and cannot extend the original term.
struct ServerConsent: Codable, Equatable {
    let device: UUID
    let agreed: Date
    let version: Int
}

struct TrialMember: Codable, Equatable, Identifiable {
    let id: UUID
    private(set) var name: String
    private(set) var affiliation: String
    private(set) var serverConsent: ServerConsent?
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

    mutating func share(with device: UUID, agreed: Bool, at now: Date) throws {
        guard let consent, serverConsent == nil, agreed, consent.agreedAt <= now,
              now < expires else { throw Retry("consent") }
        serverConsent = ServerConsent(device: device,agreed: now,version: 1)
    }

    mutating func refresh(name: String, affiliation: String) throws {
        guard serverConsent != nil, !name.isEmpty, !affiliation.isEmpty,
              [name,affiliation].allSatisfy({ $0.unicodeScalars.count <= 80 &&
                  $0.rangeOfCharacter(from: .controlCharacters) == nil }) else { throw Retry("profile") }
        self.name = name
        self.affiliation = affiliation
    }

    var welcome: String { "환영합니다, \(name)님 (\(affiliation))" }

    static func sameDay(_ first: Date,_ day: Date) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        return calendar.isDate(first,inSameDayAs: day)
    }

    func attendance(on day: Date) -> Date? {
        confirmations.last { Self.sameDay($0,day) }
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
    // An in-memory, foreground-only projection of immutable per-member templates.
    // It is never serialized. A cache is valid only for this ordered membership.
    private var cachedGallery: [[Vector]]?
    private var firstExpiry: Date?
    func releaseGallery() { cachedGallery = nil }
    var people: [TrialMember] { records.map(\.member) }

    init(_ files: TrialFiles) { self.files = files }

    func restore(at now: Date = Date()) throws {
        clear()
        if let bytes = try files.read(index) {
            let items = try JSONDecoder().decode([Record].self, from: bytes)
            guard items.allSatisfy({ $0.member.saved && $0.secret.count == 32 }),
                  Set(items.map(\.member.id)).count == items.count else { throw Retry("index") }
            records = items
            firstExpiry = items.map(\.member.expires).min()
        }
        try expire(at: now)
    }

    func clear() {
        releaseGallery()
        firstExpiry = nil
        records = []
    }

    private func commit(_ next: [Record]) throws {
        let saved = next.filter(\.member.saved)
        if saved.isEmpty { try files.remove(index) }
        else { try files.write(index, bytes: JSONEncoder().encode(saved)) }
        if !next.elementsEqual(records,by: { $0.member.id == $1.member.id && $0.secret == $1.secret }) {
            releaseGallery()
        }
        firstExpiry = next.map(\.member.expires).min()
        records = next
    }

    func expire(at now: Date = Date()) throws {
        guard let firstExpiry, firstExpiry <= now else { return }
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

    func removeLinked(to device: UUID, ids: Set<UUID>? = nil) throws {
        let linked = records.filter { $0.member.serverConsent?.device == device && ids?.contains($0.member.id) != false }
        guard !linked.isEmpty else { return }
        let erased = Set(linked.map(\.member.id))
        try commit(records.filter { !erased.contains($0.member.id) })
        for record in linked { try files.remove(record.file) }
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

    func share(_ id: UUID, with device: UUID, agreed: Bool, now: Date = Date()) throws {
        var next = records
        guard let index = next.firstIndex(where: { $0.member.id == id }) else { throw Retry("member") }
        try next[index].member.share(with: device,agreed: agreed,at: now)
        try commit(next)
    }

    func apply(_ changes: [UUID: LocalProfile], from device: UUID) throws -> Bool {
        var next = records
        var changed = false
        for i in next.indices {
            let member = next[i].member
            guard member.serverConsent?.device == device, let profile = changes[member.id],
                  member.name != profile.name || member.affiliation != profile.affiliation else { continue }
            try next[i].member.refresh(name: profile.name,affiliation: profile.affiliation)
            changed = true
        }
        if changed { try commit(next) }
        return changed
    }

    func confirm(_ id: UUID, now: Date = Date(), face: Bool = false) throws {
        var next = records
        guard let index = next.firstIndex(where: { $0.member.id == id }) else { throw Retry("member") }
        try next[index].member.confirm(at: now,face: face)
        try commit(next)
    }

    func list(at now: Date = Date(),batch: (() throws -> [[Vector]]) throws -> [[Vector]] = { try $0() }) throws -> [[Vector]] {
        try expire(at: now)
        if let cachedGallery { return cachedGallery }
        let vectors = try batch {
            try records.map { item in
                guard item.member.saved, let bytes = try files.read(item.file) else { throw Retry("roster") }
                return try item.open(bytes)
            }
        }
        cachedGallery = vectors
        return vectors
    }
}
