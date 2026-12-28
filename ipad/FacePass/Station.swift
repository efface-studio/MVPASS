import Foundation
import os

struct Screen: Equatable {
    let message, state: String
    let online, paired: Bool
    var purpose = "attendance"
    var percentages: [Int] = []
    var greeting: String?
    var brand = KioskBrand()
    var services = AttendanceOptions()
    var assistance = "idle"
    var welcome = WelcomeEdition()
    var appVersion: String?
    var enrolling: Bool { paired && !percentages.isEmpty && message != "enrolled" }
    var hasMenu: Bool {
        paired && ["ready","pending"].contains(state) && percentages.isEmpty && message != "registered"
    }
}

struct OperatorState: Equatable {
    let name: String
    let checks, requests: Int?
    let siteEnabled, paused, face: Bool

    init?(_ data: Any?) {
        guard let state = data as? JSON, let name = state["name"] as? String,
              let enabled = state["site_enabled"] as? Bool, let paused = state["paused"] as? Bool,
              let face = state["face"] as? Bool else { return nil }
        self.name = name
        checks = state["checks"] as? Int
        requests = state["requests"] as? Int
        siteEnabled = enabled
        self.paused = paused
        self.face = face
    }
}

enum PanelAction: String { case inspect, pause, resume }

struct RegistrationGrant: Equatable {
    let site: String
    let expires, validUntil: Int64
    var biometric: Bool
    let canIssueMember: Bool
    let form: SignupForm
    var panel: OperatorState?
    let purpose: String
}


final class Station {
    private let platform: String
    private let store = DeviceStore()
    private let render: (Screen) -> Void
    private var client: DeviceAPI?
    private var lease: Lease?
    private var leaseID: String?
    private var revision: Int64 = 0
    private var gallery: Gallery?
    private var capture: Capture?
    private var enrollment: Enrollment?
    private var ticket: String?
    private var ticketExpiry: Int64 = 0
    private var nextFrame: Int64 = 0
    private var status = "unpaired"
    private var setupMessage = "unpaired"
    private var services = AttendanceOptions()
    private var assistance = "idle"
    var choseFace = false

    func terminalPost(_ operation: String, _ fields: JSON) throws -> JSON {
        guard ["member-login","member-qr","member-end","apply","desk","help"].contains(operation),
              online, purpose == "attendance", ["ready","pending"].contains(status),
              let client else { throw Retry("offline") }
        let result = try client.post(operation,fields)
        if operation == "help", result["action"] as? String == "assistance" {
            assistance = result["status"] as? String ?? "idle"
        }
        return result
    }
    private var purpose = "attendance"
    private var grant: String?
    private var grantDeadline: Int64 = 0
    private var completedUntil: Int64 = 0
    var editing = false
    private var lastScreen: Screen?
    var online = false
    var cameraCheck = CameraCheck.standby
    #if MVPASS_FACE_TRIAL
    func recordPilotCamera(_ result: CameraCheck, permit: PilotPermit) {
        guard permit.valid, services.pilot == permit else { return }
        cameraCheck = result
    }
    #endif
    var memoryPressure = false
    private var overheating: Bool {
        let value = ProcessInfo.processInfo.thermalState
        return value == .serious || value == .critical
    }

    private let stationQueue: DispatchQueue
    private let updateQueue = DispatchQueue(label:"studio.efface.facepass.updates",qos:.utility)
    private var checking = false
    private var updateGeneration = 0
    private var offered = WelcomeEdition()
    private var applied = WelcomeEdition()
    private var release: AppEdition?
    private var attempted: Int64?
    private var attemptExpires: Int64 = 0
    private var lastApp: Int64 = 0
    private var version: String { Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "unknown" }
    private var build: Int64 { Int64(Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "") ?? 0 }

    init(platform: String, queue:DispatchQueue, render: @escaping (Screen) -> Void) {
        stationQueue = queue
        self.platform = platform
        self.render = render
    }

    private func show(_ message: String, greeting: String? = nil) {
        var screen = Screen(message: message,state: status,online: online,paired: client != nil,purpose: purpose)
        screen.services = services
        screen.assistance = assistance
        screen.welcome = offered
        screen.appVersion = release?.version
        screen.brand = client?.branding ?? KioskBrand()
        screen.greeting = greeting
        if let enrollment {
            screen.percentages = (0..<3).map { index in
                index < enrollment.count ? 100 : index == enrollment.count ? (capture?.progress ?? 0) : 0
            }
        } else if message == "enrolled" && uptime() < completedUntil { screen.percentages = [100,100,100] }
        if lastScreen != screen {
            render(screen)
            // A name is needed only by the visible, short-lived confirmation.
            screen.greeting = nil
            lastScreen = screen
        }
    }

    #if MVPASS_FACE_TRIAL
    // This hardware capability only controls eligibility. A current server permit
    // is still required for every operation. Capture rechecks the camera mode.
    private lazy var faceCamera = KioskFaceCamera.current

    // Only execute on stationQueue. Never hand the operator token to the UI.
    func pilotContext(_ permit: PilotPermit, admin: Bool) throws -> PilotContext {
        guard ["ios","ipados"].contains(platform), permit.camera == faceCamera, faceCamera != .unavailable,
              status == "pending", online, purpose == "attendance",
              services.pilot == permit, permit.valid, let client else { throw Retry("offline") }
        guard !admin || (editing && grant != nil && uptime() < grantDeadline) else { throw Retry("key") }
        return PilotContext(permit:permit, client:client, grant:admin ? grant : nil)
    }
    #endif

    func closeOperator() {
        grant = nil
        grantDeadline = 0
        editing = false
    }

    func verifyOperator(_ code: String) throws -> RegistrationGrant {
        grant = nil
        guard online, editing, let client else { throw Retry("offline") }
        let answer = try client.post("operator",["key":code])
        guard answer["purpose"] as? String == purpose,
              answer["action"] as? String == "unlocked", let token = answer["grant"] as? String,
              let site = answer["site_name"] as? String, let expires = answer["expires_at"] as? Int64,
              let validUntil = answer["valid_until"] as? Int64, expires > epoch(), expires-epoch() <= 210,
              let form = SignupForm.read(answer["form"])
        else { throw Retry("key") }
        grant = token
        grantDeadline = uptime()+min(expires-epoch(),180)*1000
        return RegistrationGrant(site: site,expires: expires,validUntil: validUntil,
                                 biometric: answer["can_enroll"] as? Bool == true && gallery != nil,
                                 canIssueMember:answer["can_issue_member"] as? Bool == true, form:form,
                                 panel:OperatorState(answer["panel"]),purpose:purpose)
    }

    func manage(_ session: RegistrationGrant, _ action: PanelAction) throws -> RegistrationGrant {
        guard online, editing, let client, let token = grant, uptime() < grantDeadline,
              purpose == session.purpose else { throw Retry("key") }
        let reply = try client.post("operator-panel",["grant":token,"action":action.rawValue])
        guard reply["purpose"] as? String == purpose, reply["action"] as? String == "panel",
              let panel = OperatorState(reply["panel"]) else { throw Retry("key") }
        sync()
        guard editing, grant != nil, uptime() < grantDeadline, purpose == session.purpose else { throw Retry("key") }
        var current = session
        current.panel = panel
        current.biometric = session.biometric && gallery != nil && panel.face
        return current
    }

    func createProfile(name: String, affiliation: String, consent: String?, form: JSON, member: [String:String]?) throws -> Bool {
        guard online, editing, purpose != "access", let client, let token = grant, uptime() < grantDeadline else { throw Retry("key") }
        defer { closeOperator() }
        var fields: JSON = ["name":name,"affiliation":affiliation,"grant":token,"form":form]
        fields["consent_ref"] = consent
        if let member { fields["member"] = member }
        let reply = try client.post("register",fields)
        guard let action = reply["action"] as? String, action == "registered" else {
            if reply["action"] as? String == "rejected", let reason = reply["reason"] as? String {
                throw Retry(["member_login_taken","member_unavailable"].contains(reason) ? reason : "form")
            }
            throw Retry(reply["action"] as? String == "exists" ? "exists" : "register")
        }
        if let ticket = reply["ticket"] as? String {
            connect(ticket)
            return enrollment != nil
        }
        nextFrame = uptime()+2500
        show("registered")
        return false
    }

    // A managed installation may transfer a one-time configuration into the app container.
    // Never let it replace a previously paired identity.
    func provisionIfNeeded() {
        guard client == nil, online else { return }
        do {
            guard try store.read("config") == nil, try store.read("pending-link") == nil,
                  let dir = FileManager.default.urls(for: .documentDirectory,in: .userDomainMask).first else { return }
            let file = dir.appendingPathComponent("FacePass-setup.json")
            if FileManager.default.fileExists(atPath: file.path) {
                let metadata = try file.resourceValues(forKeys: [.fileSizeKey,.isRegularFileKey,.creationDateKey])
                guard metadata.isRegularFile == true, let size = metadata.fileSize, size <= 16384,
                      let created = metadata.creationDate, Date().timeIntervalSince(created) <= 600 else {
                    try FileManager.default.removeItem(at: file)
                    throw Retry("format")
                }
                let text = try String(contentsOf: file,encoding: .utf8)
                connect(text)
                // Local Network permission can interrupt the first attempt.
                if client != nil { try FileManager.default.removeItem(at: file) }
            }
        } catch { pairingFailure(error) }
    }

    private func pairingFailure(_ error: Error) {
        setupMessage = (error as? Retry)?.reason == "hardware_key" ? "hardware_key" : "pair_error"
        show(setupMessage)
    }

    // Do not overwrite an existing identity if device storage is still locked.
    private func canConnect() -> Bool {
        do { if try store.read("config") == nil { return true } }
        catch { /* An unreadable identity must also block setup. */ }
        setupMessage = "account_storage"
        show(setupMessage)
        return false
    }

    func loginKiosk(_ id: String, _ password: String) {
        guard client == nil else { sync(); return }
        guard canConnect() else { return }
        lastScreen = nil
        do {
            guard online else { throw Retry("account_network") }
            let invite = try DeviceAPI.kioskLogin(id,password:password,platform:platform)
            try link(invite,byAccount:true)
        } catch {
            let issue = (error as? Retry)?.reason ?? "account_network"
            setupMessage = issue.hasPrefix("account_") || issue == "hardware_key" ? issue : "pair_error"
            show(setupMessage)
        }
    }

    func connect(_ raw: String) {
        if client != nil {
            guard editing, grant != nil, uptime() < grantDeadline,
                  let p = gallery?.profile, online, raw.count == 10, raw.allSatisfy({ $0.isASCII && $0.isNumber })
            else { show("ticket"); return }
            enrollment = Enrollment(p)
            ticket = raw
            ticketExpiry = uptime()+90000
            capture?.clear()
            show("front")
            return
        }
        guard canConnect() else { return }
        do {
            guard raw.utf8.count <= 32768 else { throw Retry("pair_error") }
            try link(object(Data(raw.utf8)),byAccount:false)
        } catch { pairingFailure(error) }
    }

    private func link(_ invite: JSON, byAccount: Bool) throws {
        guard let code = invite["code"] as? String, code.utf8.count == 43,
              code.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
        else { throw Retry("pair_error") }
        let config = invite.filter { ["url","device_id","org_id","server_key","tls_ca"].contains($0.key) }
        let api = try DeviceAPI(config,store:store)
        let publicKey = try store.provision()
        // The encrypted draft lets a signed sync recover from a lost pair response.
        if byAccount { try store.write("pending-link",bytes:encode(config)) }
        let res = try api.post("pair", ["code":code, "public_key":publicKey, "platform":platform])
        guard res["action"] as? String == "paired", !byAccount || res["local_sync"] as? Bool != true
        else { throw Retry("pair_error") }
        try activate(config,api:api)
        purpose = res["purpose"] as? String ?? "attendance"
        sync()
    }

    private func activate(_ config: JSON, api: DeviceAPI) throws {
        try store.write("config",bytes:encode(config))
        try? store.remove("pending-link")
        client = api
        setupMessage = "unpaired"
    }

    func resetCapture() {
        capture?.clear()
        ticket = nil
        enrollment = nil
    }

    private func invalidate(_ state: String) {
        resetCapture()
        if state != "pending" { closeOperator() }
        capture = nil
        gallery = nil
        lease = nil
        leaseID = nil
        revision = 0
        status = state
    }

    private func model(_ api: DeviceAPI, _ p: Profile, _ kind: String, _ hash: String) throws -> Data {
        if let cached = try store.read(kind), cached.sha256 == hash { return cached }
        let reply = try api.post("model", ["kind":kind,"version":p.version])
        guard reply["action"] as? String == "model", let text = reply["data"] as? String,
              let data = Data(base64Encoded: text), data.sha256 == hash else { throw Retry("model") }
        try store.write(kind,bytes: data)
        return data
    }

    private func configure(_ api: DeviceAPI, _ data: JSON) throws {
        guard let params = data["model"] as? JSON, let list = data["people"] as? [JSON],
              let site = data["site_id"] as? String, let next = data["revision"] as? Int64
        else { throw Retry("roster") }
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let p = try decoder.decode(Profile.self,from: encode(params))
        let people = try list.map { entry -> Person in
            guard let id = entry["id"] as? String, let start = entry["start"] as? Int64,
                  let end = entry["end"] as? Int64, let vectors = entry["vectors"] as? [String]
            else { throw Retry("roster") }
            return Person(id: id,start: start,end: end,vectors: try vectors.map(Vector.init(encoded:)))
        }
        let fresh = try Gallery(workplace: site,profile: p,people: people)
        invalidate("loading")
        let models = try LiteModels(p,embedding: model(api,p,"embedding",p.embeddingHash),
                                    pad: model(api,p,"pad",p.padHash))
        capture = try Capture(p,models)
        gallery = fresh
        revision = next
        try store.write("roster",bytes: encode(data))
    }

    private func flush(_ api: DeviceAPI) throws {
        let names = Array(try store.pending().prefix(256))
        for i in stride(from: 0,to: names.count,by: 32) {
            let batch = names[i..<min(i+32,names.count)]
            let events = try batch.map { name -> JSON in
                guard let bytes = try store.read(name) else { throw Retry("store") }
                return try object(bytes)
            }
            let receipt = try api.post("history",["events":events])
            guard receipt["action"] as? String == "recorded", let ids = receipt["ids"] as? [String],
                  Set(ids.map { "event-"+$0 }) == Set(batch) else { throw Retry("history") }
            for file in batch { try store.remove(file) }
        }
    }

    private func report(_ status: String) -> JSON {
        ["version":version, "build":build, "display":applied.revision, "app":lastApp, "status":status]
    }

    private func clearUpdates() {
        updateGeneration += 1
        offered = WelcomeEdition()
        applied = WelcomeEdition()
        release = nil
        attempted = nil
        lastApp = 0
    }

    func enteredWelcome(_ edition:WelcomeEdition) {
        guard edition.revision > applied.revision, offered == edition, client != nil else { return }
        do {
            try store.write("ota",bytes:encode(edition.fields))
            applied = edition
        } catch {
            // Retry this revision after the next successful sync.
        }
    }

    private func checkUpdates(_ api: DeviceAPI, sync: JSON) {
        guard !checking, build > 0 else { return }
        if release == nil && offered == applied && hasCurrentReceipt(sync, build:build, display:applied.revision) { return }
        checking = true
        let generation = updateGeneration
        if uptime() >= attemptExpires { attempted = nil }
        let body = report(release == nil ? "idle" : (attempted == release?.revision ? "installing" : "approval"))
        let queue = stationQueue
        updateQueue.async { [weak self] in
            let response = try? api.post("ota",body)
            queue.async {
                guard let self else { return }
                self.checking = false
                guard self.client === api, generation == self.updateGeneration, let response,
                      response["action"] as? String == "ota", response["platform"] as? String == "ios" else { return }
                if let fields = response["display"] as? JSON, let edition = WelcomeEdition(fields),
                   edition.revision > self.applied.revision {
                    self.offered = edition
                } else if response["display"] is NSNull {
                    self.offered = self.applied
                }
                self.release = (response["app"] as? JSON).flatMap {
                    AppEdition($0,now:epoch(),installed:self.build,last:self.lastApp)
                }
                if let app = self.release { self.lastApp = app.revision }
                guard var current = self.lastScreen, current.hasMenu,
                      current.welcome != self.offered || current.appVersion != self.release?.version else { return }
                current.welcome = self.offered
                current.appVersion = self.release?.version
                self.lastScreen = current
                self.render(current)
            }
        }
    }

    // The signed metadata is refreshed at approval. Never persist a short-lived install URL.
    func installer() throws -> URL {
        guard editing, grant != nil, uptime() < grantDeadline, online, let api = client, let release else {
            throw Retry("key")
        }
        let reply = try api.post("ota",report("approval"))
        guard reply["action"] as? String == "ota", reply["platform"] as? String == "ios",
              let data = reply["app"] as? JSON,
              let current = AppEdition(data,now:epoch(),installed:build,last:lastApp),
              current.matches(release), let installer = current.installer, uptime() < grantDeadline
        else { throw Retry("update") }
        attempted = current.revision
        attemptExpires = uptime() + 300000
        return installer
    }

    func installRefused() { attempted = nil }

    func sync() {
        do {
            var draft: JSON?
            if client == nil {
                if let bytes = try store.read("config") {
                    client = try DeviceAPI(object(bytes),store: store)
                } else if online, let bytes = try store.read("pending-link") {
                    let data = try object(bytes)
                    guard data["url"] as? String == DeviceAPI.kioskOrigin, data["tls_ca"] == nil
                    else { throw Retry("pair_error") }
                    draft = data
                } else { show(setupMessage); return }
                if client != nil, let cached = try? store.read("ota"), let fields = try? object(cached),
                   let edition = WelcomeEdition(fields) {
                    applied = edition
                    offered = edition
                }
            }
            #if MVPASS_FACE_TRIAL
            try store.remove(PilotContext.file)
            #endif
            let api: DeviceAPI
            if let draft { api = try DeviceAPI(draft,store:store) }
            else if let client, online { api = client }
            else { show("offline"); return }
            var cache: JSON?
            if gallery == nil, let bytes = try store.read("roster") { cache = try object(bytes) }
            let previous = (cache?["revision"] as? Int64) ?? revision
            let health = cameraCheck.health(overheating:overheating, memoryPressure:memoryPressure)
            var request: JSON = ["app_version":version,"revision":previous,"health":health,
                                 "memory_mb":os_proc_available_memory()/1048576]
            request["model_version"] = gallery?.profile.version
            #if MVPASS_FACE_TRIAL
            request["face_camera"] = faceCamera.rawValue
            #endif
            let began = uptime()
            let res = try api.post("sync",request)
            guard let action = res["action"] as? String, let service = res["purpose"] as? String,
                  ["attendance","reservation","access"].contains(service) else { throw Retry("format") }
            if let draft { try activate(draft,api:api) }
            purpose = service
            let hasFace = service == "attendance" && (res["features"] as? [String])?.contains("face") == true
            services = AttendanceOptions(res["services"] as? JSON ?? [:], includesFace:hasFace)
            assistance = res["assistance"] as? String ?? "idle"
            if purpose == "attendance" && !services.face && action == "pending" { choseFace = false }
            switch action {
            case "wipe":
                clearUpdates()
                invalidate("unpaired")
                for name in try store.pending()+["roster","embedding","pad"] { try store.remove(name) }
                _ = try? api.post("wipe",[:])
                try store.destroy()
                client = nil
                show("wiped")
                return
            case "blocked", "pending":
                invalidate(action)
                for name in ["roster","embedding","pad"] { try store.remove(name) }
                if action == "pending" { try flush(api); checkUpdates(api, sync:res) }
                else { clearUpdates() }
                show(action)
                return
            case "ready", "unchanged":
                guard let next = res["revision"] as? Int64, next >= previous, next > 0,
                      let issued = res["issued_at"] as? Int64, let until = res["lease_until"] as? Int64,
                      let offline = res["offline_until"] as? Int64 else { throw Retry("lease") }
                if action == "ready" { try configure(api,res) }
                else {
                    guard next == previous else { throw Retry("revision") }
                    if let cache { try configure(api,cache) }
                    guard next == revision, gallery != nil else { throw Retry("revision") }
                }
                leaseID = res["nonce"] as? String
                lease = Lease(issued: issued,uptime: began,until: until,offlineUntil: offline)
                status = "ready"
            default: throw Retry("format")
            }
            try flush(api)
            checkUpdates(api, sync:res)
            if uptime() >= nextFrame { show("absent") }
        } catch {
            if client == nil && status == "unpaired" {
                if canConnect() { show(setupMessage) }
                return
            }
            invalidate("sync_error")
            show("sync_error")
        }
    }

    private func now() throws -> Int64 {
        guard let lease else { throw Retry("expired") }
        return try lease.now(wall: epoch(),monotonic: uptime(),online: online)
    }

    var cameraProfile: Profile? { gallery?.profile }

    func needsFrame() -> Bool {
        if editing || uptime() < nextFrame { return false }
        if overheating || memoryPressure {
            capture?.clear()
            show(overheating ? "thermal" : "memory")
            return false
        }
        if enrollment != nil && (uptime() >= ticketExpiry || !online) {
            resetCapture()
            show("ticket")
            return false
        }
        if enrollment == nil && !choseFace { return false }
        guard lease != nil else { return false }
        guard (try? now()) != nil else { capture?.clear(); show("expired"); return false }
        return true
    }

    private func register(_ scan: Scan, _ flow: Enrollment, _ roster: Gallery, _ face: Face) throws {
        guard online, uptime() < ticketExpiry, let api = client, let code = ticket else { throw Retry("ticket") }
        guard let shots = try flow.add(scan,face: face) else { show(flow.count == 1 ? "left" : "right"); return }
        let body: JSON = ["ticket":code, "version":roster.profile.version,"revision":revision,
                          "shots":shots.map { ["vector":$0.vector.encoded,"live":$0.live,
                                               "yaw":$0.yaw,"span_ms":$0.spanMs] as JSON }]
        resetCapture()
        let res = try api.post("enroll",body)
        guard res["action"] as? String == "enrolled" else { throw Retry("ticket") }
        nextFrame = uptime()+2800
        completedUntil = nextFrame
        show("enrolled")
        sync()
    }

    private func record(_ match: Match, _ scan: Scan?) throws {
        guard let api = client, let roster = gallery, let leaseID, try store.pending().count < 10000 else { throw Retry("store") }
        let id = uuid()
        var event: JSON = ["id":id,"at":try now(),"revision":revision,"lease_id":leaseID,"version":roster.profile.version,
                           "reason":match.reason, "mode":online ? "online" : "offline"]
        event["user_id"] = match.person?.id
        event["score"] = match.best
        event["next"] = match.next
        event["live"] = scan?.live
        event["span_ms"] = scan?.spanMs
        try store.write("event-"+id,bytes: encode(event))
        var result = match.reason == "candidate" ? "allow" : match.reason
        var greeting: String?
        if online {
            let start = uptime()
            let reply = try api.post("decide",event)
            guard reply["id"] as? String == id, let action = reply["action"] as? String,
                  ["allow","deny"].contains(action), uptime()-start <= 5000 else { throw Retry("sync_error") }
            try store.remove("event-"+id)
            let reason = reply["reason"] as? String ?? "denied"
            if action == "deny" {
                let known = ["forbidden","already_attended","already_used","no_reservation","online_required"]
                result = known.contains(reason) ? reason : match.reason == "candidate" ? "denied" : match.reason
            } else {
                guard match.reason == "candidate", reply["purpose"] as? String == purpose,
                      ["attendance":"attended","reservation":"redeemed","access":"matched"][purpose] == reason
                else { throw Retry("sync_error") }
                if reason == "attended", let fields = reply["welcome"] as? JSON,
                   let name = fields["name"] as? String, !name.isEmpty, name.count <= 80,
                   let affiliation = fields["affiliation"] as? String, affiliation.count <= 80 {
                    greeting = "환영합니다, \(name)님" + (affiliation.isEmpty ? "" : " (\(affiliation))")
                }
            }
        }
        if result == "allow" {
            let stamp = try now()
            guard let person = match.person, stamp >= person.start, stamp < person.end else { throw Retry("expired") }
            if purpose == "attendance" { result = online ? "attended" : "queued" }
            if purpose == "reservation" { result = online ? "redeemed" : "online_required" }
        }
        if purpose == "attendance" && ["attended","already_attended","queued"].contains(result) {
            choseFace = false
        }
        nextFrame = uptime() + (greeting == nil ? 2600 : 5000)
        show(result,greeting: greeting)
    }

    private var pose: String { enrollment?.count == 1 ? "left" : enrollment?.count == 2 ? "right" : "front" }

    func frame(_ faces: [Face], rgb: RgbFrame, timestamp: Int64) {
        guard let roster = gallery, let capture else { return }
        do {
            var observed = faces
            if let flow = enrollment, faces.count == 1, let face = faces.first {
                guard let corrected = try? flow.oriented(face) else {
                    capture.clear()
                    show("landmarks")
                    return
                }
                guard flow.accepts(corrected.yaw) else {
                    capture.clear()
                    show(pose)
                    return
                }
                observed = [corrected]
            }
            let scan: Scan
            do {
                guard let ready = try capture.accept(observed,frame: rgb,ms: timestamp)
                else { show(enrollment == nil ? "scanning" : pose); return }
                scan = ready
            } catch let retry as Retry {
                if retry.reason == "spoof" && enrollment == nil { try record(Match(reason: "spoof"),nil) }
                else { show(retry.reason) }
                return
            }
            if let flow = enrollment, let face = observed.first {
                do { try register(scan,flow,roster,face) }
                catch let retry as Retry where retry.reason == "pose" { show(pose) }
                catch let retry as Retry where retry.reason == "inconsistent" { show("inconsistent") }
            } else {
                try record(roster.identify(scan.vector,now: now()),scan)
            }
        } catch { invalidate("sync_error"); show("sync_error") }
    }
}
