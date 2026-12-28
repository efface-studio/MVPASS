import CryptoKit
import Foundation

struct MoveFaceSite {
    let organization, site: String
    let trial: String?
    let sharesWithinOrganization: Bool
    let expires: Int64

    var available: Bool { trial != nil && expires > epoch() }
}

// Only the current scan holds the vectors. The fingerprint is ephemeral and
// used locally to detect a roster change without reporting whom we matched.
struct MoveFaceRoster {
    let templates: [[Vector]]
    let expires: Int64
    let fingerprint: SHA256.Digest

    init(_ response: JSON, trial: String, until: Int64) throws {
        if response["action"] as? String == "full" { throw Retry("full") }
        guard response["action"] as? String == "templates",
              response["trial"] as? String == trial,
              response["profile"] as? String == MoveFaceService.profile,
              let issued = response["issued_at"] as? Int64,
              let end = response["expires"] as? Int64,
              end > epoch(), end <= min(until,issued+45),
              let rows = response["templates"] as? [[String]], rows.count <= 32,
              response["tickets"] == nil
        else { throw Retry("scope") }
        var hash = SHA256()
        templates = try rows.map { row in
            guard row.count == 5 else { throw Retry("vector") }
            let views = try row.map { value -> Vector in
                guard value.utf8.count == 684 else { throw Retry("vector") }
                let vector = try Vector(encoded:value)
                hash.update(data:Data(value.utf8))
                return vector
            }
            guard LocalMatch.consistent(views) else { throw Retry("vector") }
            return views
        }
        fingerprint = hash.finalize()
        expires = end
    }
}

final class MoveFaceService: @unchecked Sendable {
    static let profile = "sface-2021dec-int8-v1"
    static var version: String {
        let info = Bundle.main.infoDictionary
        let release = info?["CFBundleShortVersionString"] as? String ?? ""
        let build = info?["CFBundleVersion"] as? String ?? ""
        return "moveface-\(release)-\(build)"
    }

    // One serial worker for both tabs, including Keychain, encrypted pairing
    // state and revocation. No long-lived singleton holds a grant or a roster.
    private static let worker = DispatchQueue(label:"kr.mvpass.face.service",qos:.userInitiated)
    private let store = DeviceStore()
    private var client: DeviceAPI?
    private var site: MoveFaceSite?
    private var grant, member: String?
    private var until: Int64 = 0
    private let lock = NSLock()
    private var closed = false

    private func check() throws {
        guard !lock.withLock({ closed }) else { throw CancellationError() }
    }

    func run<T>(_ operation: @escaping (MoveFaceService) throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { resume in
            Self.worker.async {
                do {
                    try self.check()
                    let result = try operation(self)
                    try self.check()
                    resume.resume(returning:result)
                } catch { resume.resume(throwing:error) }
            }
        }
    }

    func close() {
        lock.withLock { closed = true }
        Self.worker.async {
            let grant = self.grant, client = self.client
            self.grant = nil
            self.member = nil
            self.client = nil
            self.site = nil
            self.until = 0
            // Locally invalid even if the device just went offline. Server
            // grants expire independently and an old close cannot end a new one.
            if let grant {
                _ = try? client?.post("moveface-end",["grant":grant])
            }
        }
    }

    func restore() throws -> MoveFaceSite? {
        if let bytes = try store.read("connection") {
            return try ready(DeviceAPI(object(bytes),store:store),draft:nil)
        }
        guard let draft = try store.read("pending-link") else { return nil }
        do {
            return try ready(DeviceAPI(object(draft),store:store),draft:draft)
        } catch let issue as Retry where issue.reason == "unpaired" {
            // A pending request may have arrived despite a lost response.
            // Keep its key and configuration until a new login succeeds.
            return nil
        }
    }

    func pair(id: String, password: String) throws -> MoveFaceSite {
        guard try store.read("connection") == nil else {
            throw Retry("restore")
        }
        // A reinstall may leave a keychain entry without an app container.
        // Never reuse that installation's identity for a new tenant.
        if try store.read("pending-link") == nil { try store.destroy() }
        let publicKey = try store.provision()
        try check()
        let invite = try DeviceAPI.kioskLogin(id,password:password,platform:"ios")
        guard let code = invite["code"] as? String, code.utf8.count == 43 else { throw Retry("pair_error") }
        let config = invite.filter { $0.key != "code" }
        if let draft = try store.read("pending-link") {
            let pending = try object(draft)
            guard let org = config["org_id"] as? String, org == pending["org_id"] as? String,
                  let device = config["device_id"] as? String, device == pending["device_id"] as? String
            else { throw Retry("restore") }
        }
        let client = try DeviceAPI(config,store:store)
        let bytes = try encode(config)
        try check()
        // Only the signed endpoint configuration survives a lost response.
        // No password, one-time code, operator key or face data goes to disk.
        try store.write("pending-link",bytes:bytes)
        let response = try client.post("pair",["client":"moveface","platform":"ios",
                                               "public_key":publicKey,"code":code])
        guard response["action"] as? String == "paired", response["client"] as? String == "moveface",
              response["purpose"] as? String == "attendance" else { throw Retry("scope") }
        try check()
        return try ready(client,draft:bytes)
    }

    private func ready(_ api: DeviceAPI, draft: Data?) throws -> MoveFaceSite {
        let result = try api.post("moveface-ready",["app_version":Self.version])
        switch result["action"] as? String {
        case "wipe":
            // A signed replacement/retirement, never an ordinary connection failure.
            try store.remove("connection")
            try store.remove("pending-link")
            _ = try? api.post("wipe",[:])
            try store.destroy()
            throw Retry("retired")
        case "blocked": throw Retry("blocked")
        case "ready","pending": break
        default: throw Retry("scope")
        }
        guard result["purpose"] as? String == "attendance", result["client"] as? String == "moveface",
              result["app_version"] as? String == Self.version,
              let organization = result["organization"] as? String, !organization.isEmpty,
              let name = result["site"] as? String, !name.isEmpty else { throw Retry("scope") }
        let info: MoveFaceSite
        if result["action"] as? String == "pending" {
            info = MoveFaceSite(organization:organization,site:name,trial:nil,
                                sharesWithinOrganization:false,expires:0)
        } else {
            guard result["profile"] as? String == Self.profile,
                  let id = result["trial"] as? String, UUID(uuidString:id) != nil,
                  let scope = result["sharing"] as? String, ["organization","site"].contains(scope),
                  let end = result["expires"] as? Int64, epoch() < end else { throw Retry("scope") }
            info = MoveFaceSite(organization:organization,site:name,trial:id,
                                sharesWithinOrganization:scope == "organization",expires:end)
        }
        if let draft {
            try store.write("connection",bytes:draft)
            try store.remove("pending-link")
        }
        self.client = api
        site = info
        return info
    }

    func unlock(key: String) throws -> Int64 {
        guard let client, let site, site.available else { throw Retry("scope") }
        let response = try client.post("operator",["key":key])
        guard response["action"] as? String == "unlocked",
              let value = response["grant"] as? String, value.count == 43,
              let expiry = response["expires_at"] as? Int64, expiry > epoch()
        else { throw Retry("operator") }
        grant = value
        until = min(expiry,site.expires)
        return until
    }

    private func authorized() throws -> (DeviceAPI,String,String) {
        try check()
        guard let client, let grant, let trial = site?.trial, until > epoch() else { throw Retry("timeout") }
        return (client,grant,trial)
    }

    func authenticate(id: String, password: String) throws -> (String,Int64) {
        let (api,key,trial) = try authorized()
        let response = try api.post("moveface-member",["trial":trial,"grant":key,
                                                       "login":id,"password":password])
        guard response["action"] as? String == "verified", let token = response["grant"] as? String,
              token.count == 64, let name = response["name"] as? String, !name.isEmpty,
              let expiry = response["expires_at"] as? Int64, expiry > epoch()
        else { throw Retry(response["action"] as? String == "limited" ? "limited" : "credentials") }
        member = token
        until = min(until,expiry)
        return (name,until)
    }

    func roster() throws -> MoveFaceRoster {
        let (api,key,trial) = try authorized()
        let result = try api.post("moveface-read",["trial":trial,"profile":Self.profile,"grant":key])
        return try MoveFaceRoster(result,trial:trial,until:until)
    }

    func confirm(_ original: SHA256.Digest, expires: Int64) throws {
        guard epoch() < expires else { throw Retry("timeout") }
        let current = try roster()
        guard current.fingerprint == original, epoch() < min(expires,current.expires)
        else { throw Retry("changed") }
    }

    func enroll(_ samples: [Vector], personal: Bool, biometric: Bool) throws {
        guard personal, biometric, let site, let member else { throw Retry("scope") }
        guard samples.count == 5, LocalMatch.consistent(samples) else { throw Retry("inconsistent") }
        let known = try roster()
        guard known.templates.count < 32 else { throw Retry("full") }
        guard !LocalMatch.overlaps(samples,gallery:known.templates) else { throw Retry("similar") }
        let (api,key,trial) = try authorized()
        let ref = uuid()
        let body: JSON = ["trial":trial,"ref":ref,"member":member,"grant":key,"version":2,
                          "personal":personal,"biometric":biometric,
                          "sharing":site.sharesWithinOrganization ? "organization" : "site",
                          "profile":Self.profile,"vectors":samples.map(\.encoded)]
        try check()
        let response: JSON
        do { response = try api.post("trial-enroll",body) }
        catch let issue as Retry where ["scope","changed","upgrade"].contains(issue.reason) { throw issue }
        catch { throw Retry("uncertain") }
        guard response["action"] as? String == "registered", response["ref"] as? String == ref else {
            switch response["action"] as? String {
            case "exists": throw Retry("linked")
            case "full": throw Retry("full")
            default: throw Retry("uncertain")
            }
        }
        self.member = nil
        self.grant = nil
    }
}
