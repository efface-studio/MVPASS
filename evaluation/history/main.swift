import CryptoKit
import Foundation

// A reproducible in-memory version of the outer AES-GCM store. No disk,
// Keychain latency, templates, camera, network or user records are involved.
final class Memory: TrialFiles {
    let key = SymmetricKey(size:.bits256)
    var data = [String:Data]()
    var written = 0
    func read(_ name:String) throws -> Data? {
        guard let value = data[name] else { return nil }
        return try AES.GCM.open(.init(combined:value),using:key,authenticating:Data(name.utf8))
    }
    func write(_ name:String,bytes:Data) throws {
        data[name] = try AES.GCM.seal(bytes,using:key,authenticating:Data(name.utf8)).combined!
        written += data[name]!.count
    }
    func remove(_ name:String) throws { data[name] = nil }
}

struct Legacy: Encodable {
    let member: TrialMember
    let secret: Data
}

struct Measurements: Encodable {
    let size, historyDays, iterations: Int
    let avgMs, p95Ms, meanBytes, prepareMs, prepareP95: Double
}

func measure(_ run: () throws -> Void) rethrows -> Double {
    let start = DispatchTime.now().uptimeNanoseconds
    try run()
    return Double(DispatchTime.now().uptimeNanoseconds-start)/1_000_000
}

let origin = Date(timeIntervalSince1970: 1_750_000_000)
let consent = try RegistrationConsent(personal:true,biometric:true,at:origin)
let kiosk = UUID(), days = 30, runs = 20
var results = [Measurements]()
for count in [100,1_000,10_000] {
    let files = Memory()
    let roster = TrialRoster(files)
    // Simulate a month of attendance in the legacy index. Reuse dates for
    // participants in this deterministic workload, never IDs or record keys.
    var initial = [Legacy]()
    var sample = try TrialMember(name:"sample",affiliation:"QA",consent:consent)
    try sample.share(with:kiosk,agreed:true,at:origin)
    for day in 0..<days {
        try sample.confirm(at:origin.addingTimeInterval(Double(86400*day)),face:true)
    }
    let fixture = try JSONEncoder().encode(sample)
    let raw = String(decoding:fixture,as:UTF8.self)
    for i in 0..<count {
        let unique = raw.replacingOccurrences(of:sample.id.uuidString,with:UUID().uuidString)
            .replacingOccurrences(of:"sample",with:"synthetic-\(i)")
        let member = try JSONDecoder().decode(TrialMember.self,from:Data(unique.utf8))
        initial.append(Legacy(member:member,secret:SymmetricKey(size:.bits256).withUnsafeBytes {Data($0)}))
    }
    try files.write("local-roster-v1",bytes:JSONEncoder().encode(initial))
    let id = initial.last!.member.id
    try roster.restore(at:origin.addingTimeInterval(Double(86400*days)))
    // First write may migrate this member. Compare subsequent steady state.
    try roster.confirm(id,now:origin.addingTimeInterval(Double(86400*days)),face:true)
    files.written = 0
    var commits = [Double](), reports = [Double]()
    for day in 1...runs {
        let now = origin.addingTimeInterval(Double(86400*(day+days)))
        commits.append(try measure { try roster.confirm(id,now:now,face:true) })
        reports.append(measure {
            let prepared = roster.people.compactMap { LocalReport($0,now:now) }
            precondition(prepared.count == count && prepared.last!.batch(from:day+days).count == 1)
        })
    }
    try roster.restore(at:origin.addingTimeInterval(Double(86400*(days+runs))))
    precondition(roster.people.last!.confirmations.count == days+runs+1)
    let p95 = Int(ceil(Double(runs)*0.95))-1
    results.append(Measurements(size:count,historyDays:days,iterations:runs,
        avgMs:commits.reduce(0,+)/Double(runs),p95Ms:commits.sorted()[p95],
        meanBytes:Double(files.written)/Double(runs),prepareMs:reports.reduce(0,+)/Double(runs),
        prepareP95:reports.sorted()[p95]))
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted,.sortedKeys]
print(String(decoding:try encoder.encode(results),as:UTF8.self))
