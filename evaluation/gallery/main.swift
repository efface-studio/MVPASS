import Foundation
import CryptoKit

// Mirrors the local encrypted record format without using a device keychain,
// filesystem or real subjects. Timings exclude the device's outer file protection.
final class Fixture: TrialFiles {
    var bytes: [String:Data] = [:]
    var reads = 0
    func read(_ name: String) throws -> Data? { reads += 1; return bytes[name] }
    func write(_ name: String, bytes: Data) throws { self.bytes[name] = bytes }
    func remove(_ name: String) throws { bytes[name] = nil }

    private struct Entry: Encodable {
        let member: TrialMember
        let secret: Data
    }

    init(people: Int, probe: Vector) throws {
        let terms = try RegistrationConsent(personal: true,biometric: true)
        var entries = [Entry]()
        let encoder = JSONEncoder()
        for n in 0..<people {
            let name = "synthetic-\(n)"
            let member = try TrialMember(name:name,affiliation:"generated",consent:terms)
            let key = SymmetricKey(size:.bits256)
            let path = "template-" + member.id.uuidString.lowercased()
            let views = try (0..<3).map { view -> String in
                if n == people-1 { return probe.encoded }
                // All synthetic distractors are orthogonal to the probe. The
                // correct candidate is last so the complete search is exercised.
                var values = [Float](repeating:0,count:dim)
                values[1+n%(dim-1)] = 1
                values[1+(n+view+35)%(dim-1)] += 0.3
                return try Vector(values).encoded
            }
            bytes[path] = try AES.GCM.seal(encoder.encode(views),using:key,authenticating:Data(path.utf8)).combined!
            entries.append(Entry(member:member,secret:key.withUnsafeBytes { Data($0) }))
        }
        bytes["local-roster-v1"] = try encoder.encode(entries)
    }
}

struct Timing: Encodable {
    let n: Int
    let meanMs: Double
    let p95Ms: Double
    init(_ samples: [Double]) {
        n = samples.count
        meanMs = samples.reduce(0,+)/Double(n)
        p95Ms = samples.sorted()[Int(ceil(0.95*Double(n)))-1]
    }
}

func timed(_ n: Int, _ run: () throws -> Void) rethrows -> Timing {
    var samples = [Double]()
    for _ in 0..<n {
        let a = DispatchTime.now().uptimeNanoseconds
        try run()
        samples.append(Double(DispatchTime.now().uptimeNanoseconds - a)/1_000_000)
    }
    return Timing(samples)
}

struct Result: Encodable {
    let people, coldReads: Int
    let coldOpen, reopen, exactThree: Timing
}

let probe = try Vector([1]+Array(repeating: 0,count: 127))
let probes = Array(repeating: probe,count: 3)
var results = [Result]()
for size in [100,1_000,10_000] {
    let store = try Fixture(people:size,probe:probe)
    let roster = TrialRoster(store)
    var gallery: [[Vector]] = []
    let cold = try timed(3) {
        store.reads = 0
        try roster.restore()
        gallery = try roster.list()
        precondition(gallery.count == size)
    }
    let reads = store.reads
    let open = try timed(5) {
        gallery = try roster.list()
        precondition(gallery.count == size)
    }
    let exact = timed(60) {
        let result = LocalMatch.identify(probes,gallery:gallery)
        precondition(result.index == size-1)
    }
    results.append(Result(people:size,coldReads:reads,coldOpen:cold,reopen:open,exactThree:exact))
    roster.clear()
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted,.sortedKeys]
print(String(decoding:try encoder.encode(results),as:UTF8.self))
