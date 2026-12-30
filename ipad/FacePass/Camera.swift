import AVFoundation
import Network
import SwiftUI
import Vision

final class Kiosk: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    @Published private(set) var screen = Screen(message: "starting",state: "starting",online: false,paired: false)
    @Published private(set) var cameraIssue: String?
    @Published private(set) var qrPreviewReady = false
    @Published private(set) var authorization: RegistrationGrant?
    @Published private(set) var operatorError: String?
    @Published private(set) var submitting = false
    @Published private(set) var linking = false
    private(set) var loading = KioskLoading.startup
    @Published private(set) var registered = false
    @Published private(set) var step = AttendanceStep.home
    @Published private(set) var language = VisitorLanguage.ko
    @Published private(set) var largeText = false
    @Published private(set) var welcome = WelcomeEdition()
    @Published private(set) var editing = false
    #if MVPASS_FACE_TRIAL
    @Published private(set) var automaticPermit: PilotPermit?
    var needsClearCamera = true
    var automaticVisit: Int { visitID }

    func pilotCameraCheck(_ result: CameraCheck, permit: PilotPermit) {
        queue.async {
            guard !self.paused else { return }
            self.station.recordPilotCamera(result, permit:permit)
        }
    }

    func automaticAttendance(_ enabled: Bool) {
        guard enabled else { automaticPermit = nil; return }
        guard editing, let grant = authorization, grant.expires > epoch(), grant.panel?.face == true,
              screen.online, screen.purpose == "attendance", let permit = screen.services.pilot, permit.valid,
              AVCaptureDevice.authorizationStatus(for:.video) == .authorized else { return }
        needsClearCamera = true
        automaticPermit = permit
    }
    #endif
    var askingPilotCamera = false
    private var customized: Bool {
        language.rawValue != welcome.language || largeText != welcome.large || helpOverlay != nil
    }
    @Published private(set) var helpStatus = "idle"
    @Published var passwordStep = false
    @Published var helpOverlay: HelpOverlay?
    private var helpEpoch = 0
    @Published private(set) var deskPage: DeskPage?
    private(set) var deskVersion = 0
    @Published private(set) var deskMessage = ""
    @Published private(set) var serviceIntent = false
    private(set) var shortcut: DeskShortcut?
    private var serviceGrant: DeskGrant?
    private var pendingDesk: Progress?
    private static func wallTime() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    private var authorizationLeft: Int64 {
        serviceGrant?.remaining(uptime:uptime(),wall:Self.wallTime()) ?? Int64.max
    }
    private var trail = DeskTrail()
    private var entry: DeskShortcut?
    var canGoBack: Bool { trail.available || entry != nil && (screen.services.login || screen.services.qr) }
    private(set) var responses: [String:String] = [:]
    private var visitID = 0
    private var idle: DispatchWorkItem?
    private var scanID: Int?
    private var qrConfirmation = QRConfirmation()
    private var suppressCamera = true
    private var operationID = 0
    let session = AVCaptureSession()
    private var configuredForQR: Bool?
    private var rotationSource: AnyObject?
    private var rotationChange: NSKeyValueObservation?
    private var interfaceOrientation = AVCaptureVideoOrientation.portrait
    private let queue = DispatchQueue(label: "studio.efface.facepass.station",qos: .userInitiated)
    private let path = NWPathMonitor()
    private var timer: DispatchSourceTimer?
    private var started = false
    private var lastFrame: Int64 = 0
    private var lastQRRetry: Int64 = 0
    private var paused = true
    private var warnings: [NSObjectProtocol] = []
    private let platform = UIDevice.current.userInterfaceIdiom == .phone ? "ios" : "ipados"
    private lazy var station: Station = Station(platform: platform,queue: queue) { [weak self] result in
        DispatchQueue.main.async {
            guard let self else { return }
            let previous = self.screen
            self.screen = result
            #if MVPASS_FACE_TRIAL
            if self.automaticPermit != result.services.pilot || !result.online || result.purpose != "attendance" {
                self.automaticPermit = nil
            }
            #endif
            if self.helpStatus != "sending" { self.helpStatus = result.assistance }
            if previous.hasMenu != result.hasMenu || previous.services != result.services ||
                previous.purpose != result.purpose || previous.enrolling != result.enrolling ||
                (previous.online && !result.online && self.step != .face) ||
                (self.step == .face && result.purpose == "attendance" && !result.services.face &&
                 !(result.services.pilotEnabled && result.online) && result.state != "ready") {
                self.choose(.home)
            }
            if result.hasMenu && self.step == .home && !self.customized && !self.editing &&
               self.helpStatus != "sending" && self.welcome != result.welcome {
                self.applyWelcome()
            }
            if self.step == .face && ["attended","already_attended","queued","allow","redeemed","already_used"].contains(result.message) {
                self.touch(seconds: 5)
            }
            if ["registered","enrolled"].contains(result.message) {
                self.finishEnrollment()
            }
            if result.greeting != nil {
                DispatchQueue.main.asyncAfter(deadline: .now()+5) {
                    self.screen.greeting = nil
                }
            }
        }
    }

    private func finishEnrollment() {
        queue.asyncAfter(deadline:.now()+3) { [weak self] in
            guard let self, !self.paused else { return }
            self.station.sync()
        }
    }

    func start() {
        UIApplication.shared.isIdleTimerDisabled = true
        if !started {
            started = true
            path.pathUpdateHandler = { [weak self] state in
                guard let self else { return }
                self.station.online = state.status == .satisfied
                if !self.paused { self.station.provisionIfNeeded(); self.station.sync() }
            }
            path.start(queue: queue)
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now()+45,repeating: 45)
            timer.setEventHandler { [weak self] in
                guard let self, !self.paused else { return }
                self.station.provisionIfNeeded()
                self.station.sync()
                if !self.session.isRunning { self.configure() }
            }
            timer.resume()
            self.timer = timer
            let center = NotificationCenter.default
            if #unavailable(iOS 17) {
                updateInterfaceOrientation()
                warnings.append(center.addObserver(forName: UIDevice.orientationDidChangeNotification,
                                                    object:nil,queue:.main) { [weak self] _ in
                    self?.updateInterfaceOrientation()
                })
            }
            for signal in [AVCaptureSession.runtimeErrorNotification,AVCaptureSession.wasInterruptedNotification] {
                warnings.append(center.addObserver(forName: signal,object: session,queue: nil) { [weak self] _ in
                    self?.queue.async { [weak self] in self?.problem("camera") }
                })
            }
            warnings.append(center.addObserver(forName: AVCaptureSession.interruptionEndedNotification,
                                                object: session,queue: nil) { [weak self] _ in
                self?.queue.async { [weak self] in self?.configure() }
            })
            warnings.append(center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification,
                                                object: nil,queue: nil) { [weak self] _ in
                self?.queue.async { [weak self] in
                    self?.station.memoryPressure = true
                    self?.queue.asyncAfter(deadline: .now()+30) { [weak self] in self?.station.memoryPressure = false }
                }
            })
        }
        queue.async { self.paused = false; self.station.provisionIfNeeded(); self.station.sync() }
    }

    func stop() {
        #if MVPASS_FACE_TRIAL
        automaticPermit = nil
        #endif
        helpEpoch += 1
        helpStatus = screen.assistance
        choose(.home)
        screen.greeting = nil
        UIApplication.shared.isIdleTimerDisabled = false
        endEditing()
        queue.async {
            self.paused = true
            self.qrConfirmation = QRConfirmation()
            self.station.cameraCheck = self.station.cameraCheck.afterStop
            self.station.resetCapture()
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    func loginKiosk(_ id: String, _ password: String) {
        guard !linking, !screen.paired else { return }
        linking = true
        choose(.home)
        queue.async {
            self.station.loginKiosk(id,password)
            DispatchQueue.main.async { self.linking = false }
        }
    }

    func pair(_ raw: String) {
        guard !linking else { return }
        linking = true
        queue.async {
            self.station.connect(raw.trimmingCharacters(in:.whitespacesAndNewlines))
            DispatchQueue.main.async { self.linking = false }
        }
    }

    func cameraAccess() {
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { [weak self] _ in
                self?.queue.async { [weak self] in self?.configure(); self?.station.sync() }
            }
        } else if AVCaptureDevice.authorizationStatus(for: .video) == .denied {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        } else { queue.async { self.configure(); self.station.sync() } }
    }

    func touch(seconds: Double? = nil) {
        idle?.cancel()
        idle = nil
        let interval = seconds ?? (step == .home && customized ? 60 : step.interval)
        guard interval > 0 else { return }
        let id = visitID
        let job = DispatchWorkItem { [weak self] in
            guard let self, self.visitID == id else { return }
            self.choose(.home)
        }
        idle = job
        let delay = min(interval, Double(authorizationLeft)/1000)
        DispatchQueue.main.asyncAfter(deadline: .now()+delay,execute: job)
    }

    func setLanguage(_ value: VisitorLanguage) {
        guard step == .home else { return }
        language = value
        touch()
    }

    func toggleLargeText() {
        guard step == .home else { return }
        largeText.toggle()
        touch()
    }

    func requestStaff() {
        guard screen.hasMenu, screen.online, helpStatus == "idle" else { return }
        let code = language.rawValue
        let version = helpEpoch
        helpStatus = "sending"
        helpOverlay = nil
        queue.async {
            let result = try? self.station.terminalPost("help",["language":code])
            DispatchQueue.main.async {
                guard version == self.helpEpoch else { return }
                if result?["action"] as? String == "assistance",
                   let status = result?["status"] as? String, ["requested","accepted"].contains(status) {
                    self.helpStatus = status
                } else {
                    self.helpStatus = "idle"
                    if self.screen.hasMenu { self.helpOverlay = .failed }
                }
            }
        }
    }

    private func applyWelcome() {
        let edition = screen.hasMenu ? screen.welcome : WelcomeEdition()
        welcome = edition
        language = VisitorLanguage(rawValue:edition.language) ?? .ko
        largeText = edition.large
        if edition.revision > 0 {
            queue.async { self.station.enteredWelcome(edition) }
        }
    }

    func choose(_ next: AttendanceStep) {
        #if MVPASS_FACE_TRIAL
        if next != .home || step != .home { needsClearCamera = true }
        #endif
        helpOverlay = nil
        passwordStep = false
        if next == .home {
            applyWelcome()
            if !screen.hasMenu {
                helpEpoch += 1
                helpStatus = "idle"
            }
        }
        if next == .home || next == .menu || next == .face {
            clearDesk()
        } else if next == .service {
            serviceIntent = true
        }
        pendingDesk?.cancel()
        pendingDesk = nil
        visitID += 1
        let id = visitID
        qrPreviewReady = false
        step = next
        touch()
        let menu = screen.hasMenu
        let enroll = screen.enrolling
        let commercial = next == .face && !screen.services.pilotEnabled
        let refresh = commercial && screen.state == "pending"
        queue.async {
            self.scanID = next == .qr ? id : nil
            self.qrConfirmation = QRConfirmation()
            self.station.choseFace = commercial
            if menu { self.station.resetCapture() }
            self.suppressCamera = !enroll && !commercial && next != .qr
            if self.suppressCamera {
                if self.session.isRunning { self.session.stopRunning() }
            } else if !self.session.isRunning || self.configuredForQR != (next == .qr) { self.configure() }
            else if next == .qr { self.cameraReady() }
            if refresh && self.session.isRunning { self.station.sync() }
        }
    }

    private func endGrant(_ token: String?) {
        guard let token else { return }
        queue.async { _ = try? self.station.terminalPost("member-end",["grant":token]) }
    }

    private func clearDesk() {
        endGrant(serviceGrant?.value)
        serviceGrant = nil
        trail.clear()
        entry = nil
        shortcut = nil
        deskPage = nil
        responses.removeAll()
        deskMessage = ""
        serviceIntent = false
    }

    func startService(_ destination: DeskShortcut? = nil) {
        let options = screen.services
        guard step == .menu, screen.online else { return }
        if destination == .signup, options.signup {
            shortcut = destination
            entry = destination
            openDesk()
            return
        }
        guard !options.methods(for:destination).isEmpty else { return }
        if !options.guestDesk && destination != .clubs { return }
        if let destination, destination != .history, !options.shortcuts.contains(destination) { return }
        shortcut = destination
        entry = destination
        if options.qr || options.login { choose(.service) }
        else { openDesk() }
    }

    func deskBack() {
        if step == .login, serviceIntent, screen.online {
            choose(.service)
            return
        }
        guard step == .desk, screen.online else { choose(.home); return }
        if let last = trail.back() {
            deskVersion += 1
            deskPage = last.page
            responses = last.page.defaults.merging(last.choices) { _, choice in choice }
            deskMessage = ""
            choose(.desk)
        } else {
            let original = entry
            choose(.menu)
            if let original, original != .signup { startService(original) }
        }
    }

    func openDesk(command: String = "", values: [String:String] = [:]) {
        guard screen.online, screen.services.guestDesk || screen.services.signup || serviceGrant != nil else { choose(.home); return }
        serviceIntent = true
        responses = deskPage?.retained(values) ?? [:]
        var body: JSON = ["request_id":UUID().uuidString,"command":command,"values":values]
        if let grant = serviceGrant { body["grant"] = grant.value }
        submit("desk",body)
    }

    func login(_ name: String, _ password: String) {
        guard step == .login, AttendanceOptions.validLogin(name), !password.isEmpty,
              password.count <= 256 else { return }
        submit("member-login",["login":name,"password":password])
    }

    private func submit(_ operation: String, _ fields: JSON) {
        guard authorizationLeft > 0 else { choose(.home); return }
        let current = serviceGrant
        let request = serviceIntent && operation != "desk" ? fields.merging(["intent":"service"]) { _,new in new } : fields
        loading = .destination(service:serviceIntent,shortcut:shortcut,page:deskPage,command:fields["command"] as? String ?? "")
        choose(.sending)
        let id = visitID
        let pending = Progress(totalUnitCount:1)
        pendingDesk = pending
        queue.async {
            let sent = uptime()
            func post() -> JSON? {
                guard !pending.isCancelled,
                      current?.remaining(uptime:uptime(),wall:Self.wallTime()) != 0 else { return nil }
                return try? self.station.terminalPost(operation,request)
            }
            // Only an idempotent request may be sent again after a lost response.
            let data = post() ?? (operation == "desk" ? post() : nil)
            let token = operation == "desk" ? nil : DeskGrant.verified(data)
            DispatchQueue.main.async {
                guard self.visitID == id else { self.endGrant(token); return }
                self.pendingDesk = nil
                guard self.authorizationLeft > 0 else { self.choose(.home); return }
                if operation == "desk" {
                    self.receiveDesk(data)
                } else if let token {
                    guard self.serviceIntent, let grant = DeskGrant(data,sent:sent,uptime:uptime(),wall:Self.wallTime()) else {
                        self.endGrant(token)
                        self.choose(.home)
                        return
                    }
                    self.serviceGrant = grant
                    self.openDesk()
                } else {
                    self.choose(.answer(data,qr: operation == "member-qr"))
                }
            }
        }
    }

    private func receiveDesk(_ data: JSON?) {
        if let data, let page = DeskPage.read(data) {
            if let destination = shortcut {
                shortcut = nil
                if let next = destination.command(on: page, member: serviceGrant != nil) {
                    openDesk(command:next)
                    return
                }
            }
            if page.finished {
                trail.clear()
                entry = nil
            } else if let previous = deskPage, previous.calendar == nil || page.calendar == nil {
                trail.push(previous,values:responses)
            }
            deskVersion += 1
            deskPage = page
            responses = page.defaults
            deskMessage = ""
            if page.finished {
                serviceGrant = nil
                choose(.receipt(page.ticket?.isEmpty == false))
            } else { choose(.desk) }
        } else if let data, data["action"] as? String == "rejected", deskPage != nil {
            deskMessage = data["reason"] as? String ?? "입력 내용을 확인해 주세요."
            choose(.desk)
        } else {
            clearDesk()
            choose(.error("연결 상태와 접수 내역을 확인해 주세요."))
        }
    }

    private func readCode(_ image: CVPixelBuffer, _ id: Int, _ time: Int64) {
        let retry = time - lastQRRetry >= 360
        if retry { lastQRRetry = time }
        let code = MemberScanner.read(image, retrySmall: retry || qrConfirmation.retryNext)
        guard let value = qrConfirmation.confirm(code, at:time, regularRetry:retry) else { return }
        scanID = nil
        DispatchQueue.main.async {
            guard id == self.visitID, self.step == .qr else { return }
            self.submit("member-qr",["code":value])
        }
    }

    #if MVPASS_FACE_TRIAL
    func pilot<T>(_ permit: PilotPermit, admin: Bool, operation: @escaping (PilotContext) throws -> T,
                  completion: @escaping (Result<T,Error>) -> Void) {
        let visit = visitID
        let session = operationID
        queue.async {
            let result = Result {
                guard !self.paused else { throw Retry("offline") }
                return try operation(self.station.pilotContext(permit,admin:admin))
            }
            DispatchQueue.main.async {
                guard self.visitID == visit, self.operationID == session else { return }
                completion(result)
            }
        }
    }
    #endif

    func beginEditing() {
        choose(.home)
        endEditing()
        editing = true
        queue.async { self.station.editing = true; self.station.resetCapture() }
    }

    func endEditing() {
        editing = false
        if step == .home && screen.hasMenu && !customized && screen.welcome != welcome { applyWelcome() }
        operationID += 1
        authorization = nil
        registered = false
        submitting = false
        operatorError = nil
        queue.async { self.station.closeOperator() }
    }

    func installUpdate() {
        guard let grant = authorization, grant.expires > epoch(), editing, !submitting else { return }
        let id = operationID
        submitting = true
        operatorError = nil
        queue.async {
            let installer = try? self.station.installer()
            DispatchQueue.main.async {
                guard id == self.operationID, self.editing else { return }
                self.submitting = false
                guard self.authorization == grant, grant.expires > epoch(), let installer else {
                    self.operatorError = "업데이트를 확인할 수 없습니다. 기기 동기화 후 다시 시도하세요."
                    return
                }
                UIApplication.shared.open(installer,options:[:]) { opened in
                    if !opened {
                        self.queue.async { self.station.installRefused() }
                        if id == self.operationID {
                            self.operatorError = "설치를 열 수 없습니다. 기기 등록과 배포 권한을 확인하세요."
                        }
                    }
                }
            }
        }
    }

    func unlock(_ key: String, onVerified: (() -> Void)? = nil) {
        guard !submitting else { return }
        submitting = true
        operatorError = nil
        let id = operationID
        queue.async {
            let response = Result { try self.station.verifyOperator(key) }
            DispatchQueue.main.async {
                guard id == self.operationID else { return }
                self.submitting = false
                switch response {
                case .success(let grant):
                    self.authorization = grant
                    onVerified?()
                case .failure(let error):
                    self.operatorError = (error as? Retry)?.reason == "key"
                        ? "관리자 키가 맞지 않거나 만료되었습니다. 5회 실패하면 새 키가 필요합니다."
                        : "단말 연결 상태를 확인해 주세요."
                }
            }
        }
    }

    func manage(_ command: PanelAction) {
        guard let session = authorization, !submitting else { return }
        submitting = true
        operatorError = nil
        let id = operationID
        queue.async {
            let response = Result { try self.station.manage(session,command) }
            if case .failure = response {
                self.station.closeOperator()
                self.station.editing = true
            }
            DispatchQueue.main.async {
                guard id == self.operationID else { return }
                self.submitting = false
                switch response {
                case .success(let session):
                    self.authorization = session
                    UIAccessibility.post(notification: .announcement,argument: "기기 정보가 업데이트되었습니다.")
                case .failure:
                    self.authorization = nil
                    self.operatorError = "연결 상태를 확인하고 다시 인증해 주세요."
                }
            }
        }
    }

    func register(name: String, affiliation: String, consent: String?, answers: [String:String], member: AssistedMember) {
        guard let grant = authorization, let form = grant.form.submission(answers), !submitting,
              member.problem == nil, member.login.isEmpty || grant.canIssueMember else { return }
        let credentials = member.credentials
        let id = operationID
        submitting = true
        operatorError = nil
        queue.async {
            let response = Result { try self.station.createProfile(name: name, affiliation: affiliation, consent: consent, form:form, member:credentials) }
            if case .failure = response { self.station.editing = true }
            DispatchQueue.main.async {
                guard id == self.operationID else { return }
                self.submitting = false
                self.authorization = nil
                switch response {
                case .success: self.registered = true
                case .failure(let error) where (error as? Retry)?.reason == "member_login_taken":
                    self.operatorError = "이미 사용 중인 회원 아이디입니다. 새로 인증하고 다른 아이디를 입력해 주세요."
                case .failure(let error) where (error as? Retry)?.reason == "member_unavailable":
                    self.operatorError = "회원 계정을 발급할 권한이 없습니다. 기관 관리자에게 문의해 주세요."
                case .failure(let error) where (error as? Retry)?.reason == "form":
                    self.operatorError = "가입 양식이 변경됐거나 응답을 확인할 수 없습니다. 새로 인증해 주세요."
                case .failure(let error): self.operatorError = (error as? Retry)?.reason == "exists"
                    ? "같은 이름과 소속이 이미 있습니다. 관리자 웹에서 확인해 주세요."
                    : "저장 여부를 관리자 웹에서 확인하고 새로 인증해 주세요."
                }
            }
        }
    }

    private func problem(_ message: String) {
        guard !paused, !suppressCamera else { return }
        station.cameraCheck = message == "start" ? .standby : .failed
        station.resetCapture()
        let scan = scanID
        DispatchQueue.main.async {
            if let scan, scan != self.visitID { return }
            self.qrPreviewReady = false
            self.cameraIssue = message
        }
    }

    // Keep the ordinary QR / camera session separate from the synchronized depth session.
    private func updateInterfaceOrientation() {
        let target: AVCaptureVideoOrientation
        switch UIDevice.current.orientation {
        case .portrait: target = .portrait
        case .portraitUpsideDown: target = .portraitUpsideDown
        case .landscapeLeft: target = .landscapeRight
        case .landscapeRight: target = .landscapeLeft
        default: return
        }
        queue.async { [weak self] in
            guard let self else { return }
            self.interfaceOrientation = target
            guard let connection = self.session.outputs.first?.connection(with:.video),
                  connection.isVideoOrientationSupported, connection.videoOrientation != target else { return }
            connection.videoOrientation = target
            self.qrConfirmation = QRConfirmation()
        }
    }

    private func configure() {
        guard !paused, !suppressCamera else { return }
        qrConfirmation = QRConfirmation()
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
        else { problem("camera"); return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .notDetermined:
            problem("start")
            return
        case .authorized: break
        default: problem("permission"); return
        }
        let qr = scanID != nil
        if let previous = configuredForQR, previous != qr {
            if session.isRunning { session.stopRunning() }
            session.beginConfiguration()
            rotationChange?.invalidate()
            rotationChange = nil
            rotationSource = nil
            session.outputs.forEach { session.removeOutput($0) }
            session.inputs.forEach { session.removeInput($0) }
            session.commitConfiguration()
            configuredForQR = nil
        }
        if session.inputs.isEmpty {
            guard let input = try? AVCaptureDeviceInput(device: camera) else { problem("camera"); return }
            let output = AVCaptureVideoDataOutput()
            output.alwaysDiscardsLateVideoFrames = true
            output.setSampleBufferDelegate(self,queue: queue)
            session.beginConfiguration()
            guard session.canAddInput(input) else { session.commitConfiguration(); problem("camera"); return }
            session.addInput(input)
            let presets: [AVCaptureSession.Preset] = [.hd1920x1080,.hd1280x720,.vga640x480]
            if let preferred = presets.first(where: { session.canSetSessionPreset($0) }) {
                session.sessionPreset = preferred
            }
            if !qr { FaceVideo.configureRGB(camera) }
            output.automaticallyConfiguresOutputBufferDimensions = false
            output.deliversPreviewSizedOutputBuffers = false
            guard session.canAddOutput(output) else {
                session.removeInput(input); session.commitConfiguration(); problem("camera"); return
            }
            session.addOutput(output)
            // Vision consumes native luminance. Avoid a full HD color conversion on each QR frame.
            let formats = output.availableVideoPixelFormatTypes
            let yuv = [kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                       kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange].first { formats.contains($0) }
            let pixelFormat = qr ? (yuv ?? kCVPixelFormatType_32BGRA) : kCVPixelFormatType_32BGRA
            output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: pixelFormat]
            if let connection = output.connection(with: .video) {
                if connection.isVideoMirroringSupported {
                    connection.automaticallyAdjustsVideoMirroring = false
                    connection.isVideoMirrored = false
                }
                if #available(iOS 17, *) {
                    let rotation = AVCaptureDevice.RotationCoordinator(device: camera,previewLayer: nil)
                    let angle = rotation.videoRotationAngleForHorizonLevelCapture
                    if connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
                    rotationSource = rotation
                    rotationChange = rotation.observe(\.videoRotationAngleForHorizonLevelCapture,options:[.new]) {
                        [weak self, weak connection] source,_ in
                        let angle = source.videoRotationAngleForHorizonLevelCapture
                        self?.queue.async { [weak self, weak connection] in
                            guard let self, let connection,
                                  self.session.outputs.first?.connection(with:.video) === connection,
                                  connection.videoRotationAngle != angle,
                                  connection.isVideoRotationAngleSupported(angle) else { return }
                            connection.videoRotationAngle = angle
                            self.qrConfirmation = QRConfirmation()
                        }
                    }
                } else if connection.isVideoOrientationSupported { connection.videoOrientation = interfaceOrientation }
            }
            session.commitConfiguration()
            configuredForQR = qr
        }
        if !session.isRunning { session.startRunning() }
        guard session.isRunning else { problem("camera"); return }
        station.cameraCheck = .ready
        cameraReady()
    }

    // Attach the preview layer only after the serial capture queue has
    // finished configuring and starting this visit's session.
    private func cameraReady() {
        let scan = scanID
        DispatchQueue.main.async {
            if let scan, scan != self.visitID { return }
            self.cameraIssue = nil
            self.qrPreviewReady = scan != nil && self.step == .qr
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let time = uptime()
        guard !paused, !suppressCamera else { return }
        if let id = scanID {
            guard time-lastFrame >= 120 else { return }
            guard let image = CMSampleBufferGetImageBuffer(buffer) else {
                qrConfirmation = QRConfirmation()
                return
            }
            lastFrame = time
            readCode(image,id,time)
            return
        }
        guard time-lastFrame >= 16, station.needsFrame(),
              let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        lastFrame = time
        do {
            try withVisionFrame(image,rules:station.cameraProfile) { faces, rgb in
                guard uptime()-time <= 1500 else { station.resetCapture(); return }
                station.frame(faces, rgb: rgb, timestamp: time)
            }
        } catch { problem("camera") }
    }

    deinit {
        path.cancel()
        timer?.cancel()
        warnings.forEach { NotificationCenter.default.removeObserver($0) }
    }
}
