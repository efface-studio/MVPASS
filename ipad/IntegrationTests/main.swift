// macOS-only interoperability fixture, outside both Xcode targets. Only the
// hardware key store is replaced. URLSession, TLS, receipts and sync are real.
#if os(macOS)
import CryptoKit
import Foundation

final class DeviceStore: TrialFiles {
    private static let key = P256.Signing.PrivateKey()
    private static var data: [String:Data] = [:]
    func read(_ name: String) throws -> Data? { Self.data[name] }
    func write(_ name: String, bytes: Data) throws { Self.data[name] = bytes }
    func remove(_ name: String) throws { Self.data[name] = nil }
    func provision() throws -> String { Self.key.publicKey.x963Representation.base64EncodedString() }
    func sign(_ bytes: Data) throws -> String { try Self.key.signature(for: bytes).derRepresentation.base64EncodedString() }
}

func run() throws {
    let folder = URL(fileURLWithPath: CommandLine.arguments[1],isDirectory: true)
    let file = folder.appendingPathComponent("FacePass-setup.json")
    let config = try object(Data(contentsOf: file))
    let wrong = P256.Signing.PrivateKey().publicKey.x963Representation.base64EncodedString()
    var link = LocalLink(documents: folder)
    func sync(_ list: [LocalReport]) -> LocalLink.Result {
        link.sync(list,liveIDs: Set(list.map(\.id)),platform: "ios",health: "ok")
    }
    let initial = sync([])
    guard initial.state.connected, let device = initial.state.device,
          !FileManager.default.fileExists(atPath: file.path) else {
        throw Retry(initial.state.error ?? "pair")
    }
    let files = DeviceStore()
    guard try files.read("attendance-setup-v1") == nil, let saved = try files.read("attendance-endpoint-v1"),
          try object(saved)["code"] == nil else { throw Retry("setup_cleanup") }
    var bad = config
    bad["server_key"] = wrong
    let invalidKey = try DeviceAPI(bad,store:files)
    do {
        _ = try invalidKey.post("local-sync",["health":"ok","app_version":"integration"])
        throw Retry("invalid key accepted")
    } catch let issue as Retry where issue.reason == "signature" {}
    let start = Date().addingTimeInterval(-86400)
    let terms = try RegistrationConsent(personal: true,biometric: true,at: start)
    var member = try TrialMember(name: "통신 시험",affiliation: "가상 소속",consent: terms)
    guard LocalReport(member) == nil else { throw Retry("initial_consent") }
    try member.share(with: device,agreed: true,at: Date())
    try member.confirm(at: start,face: false)
    try member.confirm(at: Date(),face: true)
    guard let report = LocalReport(member) else { throw Retry("consent") }
    let sent = sync([report])
    guard sent.state.accepted.contains(member.id),sent.state.pending == 0 else { throw Retry("send") }
    link = LocalLink(documents: folder)
    let resumed = sync([report])
    guard resumed.state.connected, resumed.profiles[member.id]?.name == member.name,
          link.authorize(member.id,device: device).attended != nil else { throw Retry("restart") }
    let unchanged = sync([report])
    guard unchanged.profiles.isEmpty,unchanged.state.connected,
          unchanged.state.accepted == resumed.state.accepted else { throw Retry("repeat") }
    print("published")
    fflush(stdout)
    guard readLine() == "changed" else { throw Retry("interrupted") }
    guard sync([report]).profiles[member.id]?.name == "수정 후" else { throw Retry("revision") }
    let changed = link.authorize(member.id,device:device)
    guard changed.profile?.name == "수정 후", changed.profile?.affiliation == "새 소속" else { throw Retry("rename") }
    print("updated")
    fflush(stdout)
    guard readLine() == "retired" else { throw Retry("interrupted") }
    let retired = sync([report])
    guard retired.state.retired.contains(member.id),retired.state.inactive.contains(member.id),
          link.authorize(member.id,device:device).profile == nil else { throw Retry("deleted") }
    let final = sync([])
    guard final.state.connected && final.state.accepted.isEmpty else { throw Retry("retire") }
    print("ready")
    fflush(stdout)
    guard let code = readLine() else { throw Retry("interrupted") }
    var known = try TrialMember(name:"연동 검증",affiliation:"가상 조직",consent:terms)
    try known.share(with: device,agreed: true,at: Date())
    guard let existing = LocalReport(known) else { throw Retry("report") }
    let blocked = sync([existing])
    guard blocked.state.conflicts.contains(known.id),
          !blocked.state.allows(known), !sync([existing]).state.accepted.contains(known.id) else { throw Retry("collision") }
    guard try link.linkExisting(existing,code:code) else { throw Retry("link") }
    let initialized = sync([existing])
    guard initialized.state.pending == 0,
          let moment = link.authorize(known.id,device:device,face:true).eventTime else { throw Retry("propose") }
    try known.confirm(at:moment,face:true)
    guard let reportWithEvent = LocalReport(known) else { throw Retry("confirm") }
    let applied = sync([reportWithEvent])
    guard applied.state.accepted.contains(known.id),applied.state.pending == 0,
          !applied.state.conflicts.contains(known.id),applied.state.allows(known),
          link.authorize(known.id,device:device).attended != nil else { throw Retry("new member") }
    guard let before = try LocalLink.previous(files), before.status([],connected:false).allows(known)
        else { throw Retry("policy") }
    print("online")
    fflush(stdout)
    guard readLine() == "revoked" else { throw Retry("interrupted") }
    let denied = link.authorize(known.id,device:device)
    guard denied.profile == nil, denied.offline == nil else { throw Retry("accepted revocation") }
    print("denied")
    fflush(stdout)
    guard readLine() == "offline" else { throw Retry("interrupted") }
    // The UI snapshot deliberately remains old here. A fresh signed denial
    // must win even if the next call cannot reach the server.
    guard applied.state.allows(known),let offline = link.authorize(known.id,device:device).offline,
          !offline.allows(known),offline.inactive.contains(known.id)
        else { throw Retry("stale authorization") }
}

DispatchQueue.global().async {
    do {
        try run()
        print("complete")
        exit(0)
    } catch {
        print("sync failed", (error as? Retry)?.reason ?? "fixture")
        exit(1)
    }
}
dispatchMain()
#endif
