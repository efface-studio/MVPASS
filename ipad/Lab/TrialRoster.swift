import Foundation
import CryptoKit

struct TrialMember: Codable, Equatable, Identifiable {
    let id: UUID
    let name: String
    let affiliation: String
    let saved: Bool
    let expires: Date
    private(set) var confirmations: [Date] = []
    private(set) var faceConfirmations: [Date]?

    init(id: UUID = UUID(), name: String, affiliation: String, saved: Bool = false, now: Date = Date()) throws {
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
        self.saved = saved
        expires = now.addingTimeInterval(saved ? 7 * 86400 : 300)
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
    private var temporary: [UUID:[Vector]] = [:]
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
        temporary = [:]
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
            temporary[record.member.id] = nil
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
        if member.saved {
            try files.write(record.file, bytes: record.seal(vectors))
            do { try commit(records + [record]) }
            catch { try? files.remove(record.file); throw error }
        } else {
            records.append(record)
            temporary[member.id] = vectors
        }
    }

    func remove(_ id: UUID) throws {
        guard let record = records.first(where: { $0.member.id == id }) else { throw Retry("member") }
        try commit(records.filter { $0.member.id != id })
        temporary[id] = nil
        if record.member.saved { try files.remove(record.file) }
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
            if let rows = temporary[item.member.id] { return rows }
            guard item.member.saved, let bytes = try files.read(item.file) else { throw Retry("roster") }
            return try item.open(bytes)
        }
    }
}
