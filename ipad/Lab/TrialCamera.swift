import AVFoundation
import os
import SwiftUI

final class TrialCamera: NSObject, ObservableObject, AVCaptureDataOutputSynchronizerDelegate {
    let session = AVCaptureSession()
    @Published private(set) var active = false
    @Published private(set) var ready = false
    @Published private(set) var error: String?
    @Published private(set) var status = TrialStatus()
    @Published private(set) var count = 0
    @Published private(set) var notice: String?
    @Published private(set) var attendance: (greeting: String,time: Date,repeatVisit: Bool)?
    @Published private(set) var server = LinkState()
    @Published private(set) var brand = KioskBrand()
    @Published private(set) var recentScans = RecentScans()
    @Published private(set) var directory: [TrialMember] = []
    @Published private(set) var loaded = false
    private var directoryID = UUID()
    private let worker = DispatchQueue(label: "studio.efface.facepass.lab.camera", qos: .userInitiated)
    private var sequence = 0
    private let platform = UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios"
    private let network = DispatchQueue(label: "studio.efface.facepass.local.sync",qos: .utility)
    private let link = LocalLink()
    // Below this line all mutable state belongs to the camera worker.
    private var connection = LinkState()
    private var syncing = false
    private var syncAgain = false
    private var hasRoster = false
    private var sessionID = UUID()
    private var refreshTimer: DispatchWorkItem?
    private var releaseTimer: DispatchWorkItem?
    private var timing = ScanTiming()
    private var lastTimestamp = CMTime.invalid
    private var lastMapTimestamp = CMTime.invalid
    private var flow = TrialFlow()
    private var engine: Embedder?
    private var current: Int?
    private var last = 0 as Int64
    private var running = false
    private var observer: NSObjectProtocol?

    private let files = DeviceStore()
    private lazy var roster = TrialRoster(files)
    private var registering: TrialMember?
    private let video = AVCaptureVideoDataOutput()
    private let depth = AVCaptureDepthDataOutput()
    private var synchronizer: AVCaptureDataOutputSynchronizer?
    private var scan: AttendanceScan?
    private var scanIDs: [UUID] = []
    private var depthWait: Int64?
    private var cameraFault = false
    private var memoryWarningUntil: Int64 = 0
    private var expiryTimer: DispatchWorkItem?
    private var deadline: Date?
    private var expiryGeneration = UUID()

    func load() {
        guard !loaded else { return }
        worker.async {
            do {
                _ = try self.files.provision()
                try self.files.withReadBatch { try self.roster.restore() }
                let previous = try LocalLink.previous(self.files)
                self.connection = previous?.status(self.roster.people.compactMap { LocalReport($0) },connected: false)
                    ?? LinkState()
                self.hasRoster = true
                let known = self.connection
                DispatchQueue.main.async {
                    self.server = known
                    self.loaded = true
                }
                self.updated()
                if self.engine == nil { self.engine = try? Embedder() }
                if !self.roster.people.isEmpty { _ = try? self.gallery() }
            } catch {
                DispatchQueue.main.async { self.error = "기기 보안 저장소에 접근할 수 없습니다." }
            }
        }
    }

    // Called on the camera queue only. No networking or cryptographic handshake
    // occupies a frame callback, and refreshes are coalesced during an outage.
    private func synchronize() {
        guard hasRoster else { return }
        refreshTimer?.cancel()
        if syncing { syncAgain = true; return }
        syncing = true
        let generation = sessionID
        let people = roster.people
        let reports = people.compactMap { LocalReport($0) }
        let live = Set(people.map(\.id))
        let limited = ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue
        let access = AVCaptureDevice.authorizationStatus(for:.video)
        let badCamera = cameraFault || access == .denied || access == .restricted
        let health = limited ? "thermal" : badCamera ? "camera" : uptime() < memoryWarningUntil ? "memory" : "ok"
        let memoryMB = Int(os_proc_available_memory()/1048576)
        let kind = platform
        network.async { [weak self] in
            guard let self else { return }
            let result = self.link.sync(reports,liveIDs: live,platform:kind,health:health,memoryMB:memoryMB)
            let brand = self.link.branding
            self.worker.async { [weak self] in
                guard let self else { return }
                self.syncing = false
                guard self.hasRoster else { return }
                guard self.sessionID == generation else { self.synchronize(); return }
                self.updateLink(result, brand:brand)
                if self.syncAgain {
                    self.syncAgain = false
                    self.synchronize()
                } else {
                    let task = DispatchWorkItem { [weak self] in self?.synchronize() }
                    self.refreshTimer = task
                    let interval: Double = result.state.connected ? 30 : 8
                    self.worker.asyncAfter(deadline: .now()+interval,execute: task)
                }
            }
        }
    }

    private func updateLink(_ result: LocalLink.Result, brand: KioskBrand) {
        var updatedState = result.state
        if let device = updatedState.device {
            do {
                if result.wipeDevice == device {
                    // Only this site's explicitly linked rows are under remote
                    // administration. Independent device-only users stay intact.
                    try roster.removeLinked(to: device)
                    scan = nil
                    registering = nil
                    flow = TrialFlow()
                    running = false
                    network.async {
                        do {
                            try self.link.confirmWipe(device)
                            self.worker.async { self.synchronize() }
                        } catch { /* the signed command will be retried */ }
                    }
                } else {
                    if !updatedState.retired.isEmpty {
                        let previous = roster.people.count
                        try roster.removeLinked(to: device,ids: updatedState.retired)
                        if previous != roster.people.count {
                            scan = nil
                            scanIDs = []
                            running = false
                            if current != nil { fail("등록 정보가 바뀌었습니다. 다시 시도해 주세요.") }
                            syncAgain = true
                        }
                    }
                    if !result.profiles.isEmpty {
                        _ = try roster.apply(result.profiles,from: device)
                    }
                }
            } catch {
                updatedState.blocked = true
                updatedState.error = "기기 보관 상태 확인 필요"
            }
        }
        connection = updatedState
        if updatedState.blocked { running = false }
        let snapshot = updatedState
        let amount = roster.people.count
        DispatchQueue.main.async {
            guard self.loaded else { return }
            if self.brand != brand { self.brand = brand }
            if self.server != snapshot { self.server = snapshot }
            if self.count != amount { self.count = amount }
            if !self.directory.isEmpty { self.showDirectory() }
            if snapshot.blocked, self.active || self.attendance != nil {
                self.finish("관리자 서버에서 사용을 중지한 단말입니다.")
            }
        }
    }

    func refreshLink() { worker.async { self.synchronize() } }

    func share(_ member: TrialMember, with device: UUID, agreed: Bool) {
        hideDirectory()
        finish()
        let id = sequence
        worker.async {
            do {
                guard self.connection.device == device, !self.connection.blocked else { throw Retry("device") }
                try self.roster.share(member.id,with: device,agreed: agreed)
                self.updated()
                DispatchQueue.main.async {
                    if self.sequence == id { self.notice = "관리자 서버에 명단과 출석 기록을 동기화합니다." }
                }
            } catch {
                DispatchQueue.main.async {
                    if self.sequence == id { self.error = "연동 동의를 저장할 수 없습니다." }
                }
            }
        }
    }

    func linkExisting(_ person: UUID, code: String) {
        hideDirectory()
        finish()
        let id = sequence
        worker.async {
            guard self.hasRoster, !self.connection.blocked, self.connection.conflicts.contains(person),
                  let member = self.roster.people.first(where: { $0.id == person }),
                  let report = LocalReport(member), report.device == self.connection.device else {
                DispatchQueue.main.async {
                    if self.sequence == id { self.error = "등록 상태가 바뀌었습니다. 명단을 다시 확인해 주세요." }
                }
                return
            }
            self.network.async {
                let linked = try? self.link.linkExisting(report,code:code)
                self.worker.async { self.synchronize() }
                DispatchQueue.main.async {
                    guard self.sequence == id else { return }
                    if linked == true { self.notice = "관리자 명단에 연결했습니다." }
                    else if linked == false { self.error = "연결 코드와 사용자 정보를 확인해 주세요." }
                    else { self.error = "연결 결과를 받지 못했습니다. 동기화 후 명단을 확인해 주세요." }
                }
            }
        }
    }

    private func gallery() throws -> [[Vector]] {
        let index = try roster.list(batch: files.withReadBatch)
        releaseTimer?.cancel()
        let task = DispatchWorkItem { [weak self] in self?.roster.releaseGallery() }
        releaseTimer = task
        worker.asyncAfter(deadline: .now()+120,execute: task)
        return index
    }

    func releaseIdleModel() {
        worker.async {
            self.roster.releaseGallery()
            if !self.running { self.engine = nil }
            self.memoryWarningUntil = uptime()+60_000
            self.synchronize()
        }
    }

    private func updated() {
        synchronize()
        let list = roster.people
        let amount = list.count
        DispatchQueue.main.async { self.count = amount }
        expiryTimer?.cancel()
        let id = UUID()
        expiryGeneration = id
        guard let next = list.map(\.expires).min() else { return }
        let task = DispatchWorkItem { [weak self] in
            guard let self, id == self.expiryGeneration else { return }
            do {
                try self.roster.expire()
                self.updated()
            } catch { self.roster.clear() }
            self.running = false
            DispatchQueue.main.async {
                self.hideDirectory()
                self.finish("보관 기간이 끝난 사용자를 제외했습니다.")
            }
        }
        expiryTimer = task
        worker.asyncAfter(deadline: .now()+max(1,next.timeIntervalSinceNow), execute: task)
    }

    func showDirectory() {
        let id = UUID()
        directoryID = id
        worker.async {
            do {
                try self.roster.expire()
                let people = self.roster.people
                DispatchQueue.main.async {
                    guard self.directoryID == id else { return }
                    self.directory = people
                }
            } catch { DispatchQueue.main.async { self.error = "명단을 불러올 수 없습니다." } }
        }
    }

    func hideDirectory() {
        directoryID = UUID()
        directory = []
    }

    func closeForPrivacy() {
        hideDirectory()
        finish()
        loaded = false
        count = 0
        server = LinkState()
        brand = KioskBrand()
        recentScans = RecentScans()
        worker.async {
            self.hasRoster = false
            self.sessionID = UUID()
            self.refreshTimer?.cancel()
            self.releaseTimer?.cancel()
            self.engine = nil
            self.expiryTimer?.cancel()
            self.expiryGeneration = UUID()
            self.roster.clear()
        }
    }

    func renew(_ member: TrialMember, with consent: RegistrationConsent) {
        hideDirectory()
        finish()
        let id = sequence
        worker.async {
            do {
                try self.roster.renew(member.id,consent: consent)
                self.updated()
                DispatchQueue.main.async {
                    if self.sequence == id { self.notice = "새 동의일 기준으로 5년 보관을 적용했습니다." }
                }
            } catch {
                DispatchQueue.main.async {
                    if self.sequence == id { self.error = "보관 기간을 변경할 수 없습니다." }
                }
            }
        }
    }

    func change(_ member: TrialMember, remove: Bool) {
        hideDirectory()
        finish()
        let id = sequence
        worker.async {
            do {
                guard remove else { self.record(member,id: id,face: false); return }
                try self.roster.remove(member.id)
                self.updated()
                DispatchQueue.main.async {
                    guard self.sequence == id else { return }
                    self.notice = "사용자와 얼굴 정보를 삭제했습니다."
                }
            } catch {
                let duplicate = (error as? Retry)?.reason == "already"
                DispatchQueue.main.async {
                    guard self.sequence == id else { return }
                    self.error = duplicate ? "오늘 이미 출석한 사용자입니다." : "저장 상태를 다시 확인해 주세요."
                }
            }
        }
    }

    private func presentAttendance(_ greeting: String, at date: Date, repeatVisit: Bool = false) {
        finish()
        let id = sequence
        attendance = (greeting,date,repeatVisit)
        UIAccessibility.post(notification: .announcement,argument: repeatVisit ? "오늘 이미 출석했습니다." : "출석이 완료되었습니다.")
        DispatchQueue.main.asyncAfter(deadline: .now()+5) {
            if self.sequence == id { self.attendance = nil }
        }
    }

    func begin(member: TrialMember? = nil) {
        guard loaded, !active, member != nil || count > 0 else { return }
        guard !server.blocked else { error = "단말 사용이 중지되었습니다."; return }
        let tap = uptime()
        worker.async { self.timing = ScanTiming(started: tap) }
        sequence += 1
        let id = sequence
        active = true
        error = nil
        attendance = nil
        notice = nil
        status = TrialStatus(step: member == nil ? .compare : .register)
        UIApplication.shared.isIdleTimerDisabled = true
        let permission = AVCaptureDevice.authorizationStatus(for: .video)
        if permission == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async { [weak self] in self?.permission(granted, id: id, member: member) }
            }
        } else { self.permission(permission == .authorized, id: id, member: member) }
    }

    private func permission(_ granted: Bool, id: Int, member: TrialMember?) {
        guard active, sequence == id else { return }
        guard granted else {
            finish("설정에서 MovePass의 카메라 접근을 허용해 주세요.")
            refreshLink()
            return
        }
        worker.async {
            self.current = id
            self.registering = member
            do {
                guard self.hasRoster, !self.connection.blocked else { throw Retry("disabled") }
                try self.roster.expire()
                if let member { try self.roster.check(member) }
                let gallery = member == nil ? try self.gallery() : []
                guard member != nil || !gallery.isEmpty else { throw Retry("roster") }
                self.deadline = self.roster.people.map(\.expires).min()
                self.flow = TrialFlow()
                self.scanIDs = member == nil ? self.roster.people.map(\.id) : []
                self.scan = member == nil ? AttendanceScan(gallery: gallery) : nil
                self.depthWait = nil
            } catch {
                self.fail((error as? Retry)?.reason == "duplicate"
                          ? "같은 이름과 소속이 이미 있습니다. 등록 명단을 확인하세요." : "등록 명단을 확인해 주세요.")
                return
            }
            do {
                if self.engine == nil { self.engine = try Embedder() }
                try self.configure()
                self.resume()
            } catch let issue as Retry where issue.reason == "model" {
                self.fail("인식 모델을 열 수 없습니다. 설치 파일을 확인해 주세요.")
            } catch let issue as Retry where issue.reason == "depth" {
                self.failCamera("자동 출석에는 TrueDepth 전면 카메라가 필요합니다. 기기와 카메라 상태를 확인하세요.")
            } catch { self.failCamera("전면 카메라를 연결하지 못했습니다.") }
        }
        DispatchQueue.main.asyncAfter(deadline: .now()+90) { [weak self] in
            if let self, self.sequence == id, self.status.step != .registered {
                self.worker.async {
                    guard self.current == id else { return }
                    self.fail("촬영 시간이 지났습니다. 다시 시도해 주세요.")
                }
            }
        }
    }

    private func configure() throws {
        guard session.inputs.isEmpty else { return }
        guard let camera = AVCaptureDevice.default(.builtInTrueDepthCamera, for: .video, position: .front)
        else { throw Retry("depth") }
        let input = try AVCaptureDeviceInput(device: camera)
        video.alwaysDiscardsLateVideoFrames = true
        depth.alwaysDiscardsLateDepthData = true
        depth.isFilteringEnabled = false
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
        guard session.canAddInput(input) else { throw Retry("camera") }
        session.addInput(input)
        guard session.canAddOutput(video) else { session.removeInput(input); throw Retry("camera") }
        session.addOutput(video)
        video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        guard session.canAddOutput(depth) else {
            session.removeOutput(video); session.removeInput(input); throw Retry("depth")
        }
        session.addOutput(depth)
        do {
            guard let imageLink = video.connection(with: .video), let depthLink = depth.connection(with: .depthData)
            else { throw Retry("depth") }
            let imageSize = CMVideoFormatDescriptionGetDimensions(camera.activeFormat.formatDescription)
            let formats = camera.activeFormat.supportedDepthDataFormats.filter {
                let mapSize = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
                guard mapSize.width*imageSize.height == mapSize.height*imageSize.width else { return false }
                let type = CMFormatDescriptionGetMediaSubType($0.formatDescription)
                return type == kCVPixelFormatType_DepthFloat16 || type == kCVPixelFormatType_DepthFloat32
            }
            guard let format = formats.max(by: {
                CMVideoFormatDescriptionGetDimensions($0.formatDescription).width <
                CMVideoFormatDescriptionGetDimensions($1.formatDescription).width
            }) else { throw Retry("depth") }
            try camera.lockForConfiguration()
            camera.activeDepthDataFormat = format
            camera.unlockForConfiguration()
            for link in [imageLink, depthLink] {
                link.isEnabled = true
                if link.isVideoMirroringSupported {
                    link.automaticallyAdjustsVideoMirroring = false
                    link.isVideoMirrored = false
                }
                if #available(iOS 17, *) {
                    let rotation = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
                    let angle = rotation.videoRotationAngleForHorizonLevelCapture
                    guard link.isVideoRotationAngleSupported(angle) else { throw Retry("depth") }
                    link.videoRotationAngle = angle
                } else if link.isVideoOrientationSupported { link.videoOrientation = .portrait }
                else { throw Retry("depth") }
            }
            let output = AVCaptureDataOutputSynchronizer(dataOutputs: [video,depth])
            output.setDelegate(self,queue: worker)
            synchronizer = output
        } catch {
            session.removeOutput(depth)
            session.removeOutput(video)
            session.removeInput(input)
            throw error
        }
        observer = NotificationCenter.default.addObserver(
            forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: nil
        ) { [weak self] _ in
            self?.worker.async { [weak self] in self?.failCamera("카메라가 중단되었습니다. 다시 시작해 주세요.") }
        }
    }

    private func failCamera(_ message: String) {
        cameraFault = true
        timing.record("camera")
        fail(message)
        synchronize()
    }

    private func fail(_ message: String) {
        guard let id = current else { return }
        running = false
        let isAttendance = registering == nil
        timing.finished = uptime()
        let stats = timing
        DispatchQueue.main.async {
            if self.sequence == id {
                if isAttendance { self.recentScans.append(stats) }
                self.finish(message)
            }
        }
    }

    private func publish() {
        guard let id = current else { return }
        let status = scan?.status ?? flow.status
        DispatchQueue.main.async {
            guard id == self.sequence else { return }
            if self.status != status { self.status = status }
            if !self.ready { self.ready = true }
        }
    }

    private func resume() {
        guard current != nil else { return }
        session.startRunning()
        guard session.isRunning else { failCamera("카메라를 시작하지 못했습니다."); return }
        running = true
        last = 0
        lastTimestamp = .invalid
        lastMapTimestamp = .invalid
        publish()
    }

    func frontOnly() {
        worker.async {
            guard self.running, self.registering != nil else { return }
            self.flow.useFrontOnly()
            self.publish()
        }
    }

    func finish(_ message: String? = nil) {
        sequence += 1
        ready = false
        active = false
        status = TrialStatus()
        attendance = nil
        notice = nil
        error = message
        UIApplication.shared.isIdleTimerDisabled = false
        worker.async {
            self.running = false
            self.current = nil
            self.registering = nil
            self.deadline = nil
            self.scan = nil
            self.scanIDs = []
            self.depthWait = nil
            self.flow = TrialFlow()
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    func dataOutputSynchronizer(_ synchronizer: AVCaptureDataOutputSynchronizer,
                                didOutput collection: AVCaptureSynchronizedDataCollection) {
        let now = uptime()
        guard running, let engine, now-last >= 90, (scan != nil || flow.wantsFrame(now)) else { return }
        guard let rgb = collection.synchronizedData(for: video) as? AVCaptureSynchronizedSampleBufferData,
              !rgb.sampleBufferWasDropped, let image = CMSampleBufferGetImageBuffer(rgb.sampleBuffer),
              let map = collection.synchronizedData(for: depth) as? AVCaptureSynchronizedDepthData,
              !map.depthDataWasDropped else {
            if let waited = depthWait, now-waited > 4000 {
                failCamera("깊이 영상을 받지 못했습니다. 전면 카메라를 확인한 뒤 다시 시도하세요.")
            } else if depthWait == nil { depthWait = now }
            return
        }
        let stamp = CMSampleBufferGetPresentationTimeStamp(rgb.sampleBuffer)
        guard stamp.isNumeric, map.timestamp.isNumeric,
              !lastTimestamp.isValid || stamp > lastTimestamp,
              !lastMapTimestamp.isValid || map.timestamp > lastMapTimestamp else { return }
        lastTimestamp = stamp
        lastMapTimestamp = map.timestamp
        let captured = CMTimeConvertScale(stamp,timescale: 1000,method: .roundTowardZero).value
        depthWait = nil
        if let deadline, deadline <= Date() { fail("명단을 갱신합니다. 다시 시도해 주세요."); return }
        last = now
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious, thermal != .critical else {
            fail("기기가 뜨거워 카메라를 껐습니다. 식은 뒤 다시 시도해 주세요.")
            synchronize()
            return
        }
        if cameraFault { cameraFault = false; synchronize() }
        if scan != nil { timing.observe(face:false,at:now) }
        do {
            var decision: LocalMatch?
            try withVisionFrame(image) { faces, rgb in
                try withDepthSurface(map.depthData) { surface in
                    if scan != nil {
                        timing.observe(face:faces.count == 1,at:uptime())
                        decision = try scan?.frame(faces,rgb:rgb,surface:surface,now:captured) { image in
                            let started = uptime()
                            let vector = try engine.extract(image)
                            timing.inference(uptime()-started)
                            return vector
                        }
                        if let issue = scan?.issue { timing.record(issue) }
                    } else {
                        try flow.frame(faces, rgb: rgb, surface: surface, now: now, extract: engine.extract)
                    }
                }
            }
            if scan != nil {
                if let decision { resolve(decision) } else { publish() }
                return
            }
            switch flow.status.step {
            case .registered:
                guard let member = registering, flow.samples.count == 3 else { throw Retry("roster") }
                let vectors = flow.samples
                guard LocalMatch.consistent(vectors) else {
                    fail("세 번 촬영한 얼굴이 일치하지 않습니다. 다시 등록해 주세요.")
                    return
                }
                let existing = try gallery()
                let duplicate = LocalMatch.identify(vectors,gallery: existing)
                guard duplicate.reason != .match else {
                    fail("이미 등록된 얼굴입니다. 출석하기를 눌러 주세요.")
                    return
                }
                do { try roster.add(member, vectors: vectors) }
                catch { fail("저장하지 못했습니다. 사용자를 다시 확인해 주세요."); return }
                registering = nil
                updated()
                stopAfterResult()

            default: publish()
            }
        } catch let issue as Retry where issue.reason == "model" || issue.reason == "vector" {
            fail("특징값을 계산하지 못했습니다. 다시 시작해 주세요.")
        } catch {
            scan?.reset("카메라를 바라봐 주세요")
            flow.interrupted("눈과 코, 입이 보이게 해 주세요", now: now)
            publish()
        }
    }

    private func resolve(_ decision: LocalMatch) {
        guard let id = current else { return }
        guard decision.reason == .match, let index = decision.index, scanIDs.indices.contains(index),
              let member = roster.people.first(where: { $0.id == scanIDs[index] }) else {
            switch decision.reason {
            case .ambiguous: timing.record("ambiguous"); fail("비슷한 얼굴을 구분하지 못했습니다. 정면에서 다시 시도해 주세요.")
            case .changed: timing.record("changed"); fail("같은 분만 화면에 서서 다시 시도해 주세요.")
            default: timing.record("unknown"); fail("등록된 얼굴을 찾지 못했습니다. 정면에서 다시 시도해 주세요.")
            }
            return
        }
        timing.matched = uptime()
        running = false
        scan = nil
        scanIDs = []
        record(member,id: id,face: true)
    }

    private func record(_ member: TrialMember, id: Int, face: Bool) {
        guard let grant = member.serverConsent else {
            complete(member.id,id: id,face: face,answer: nil)
            return
        }
        let personID = member.id
        if face {
            DispatchQueue.main.async {
                guard self.sequence == id else { return }
                self.status.instruction = "출석 상태를 확인하고 있습니다"
                self.status.percent = 100
            }
        }
        let wait = uptime()
        network.async {
            let answer = self.link.authorize(personID,device: grant.device,face:face)
            self.complete(personID,id:id,face:face,answer:answer,wait:uptime()-wait)
        }
    }

    private func complete(_ personID: UUID, id: Int, face: Bool, answer: LocalLink.Authorization?, wait: Int64? = nil) {
        // A cancellation, a new user or a background transition during an
        // authorization request must not write a late attendance record.
        DispatchQueue.main.async {
            guard self.sequence == id, !face || self.active, UIApplication.shared.applicationState == .active else { return }
            self.worker.async {
                guard self.hasRoster, !face || self.current == id else { return }
                if face { self.timing.serverWait = wait }
                func failure(_ text: String) {
                    if face { self.fail(text) }
                    else { DispatchQueue.main.async { if self.sequence == id { self.error = text } } }
                    self.synchronize()
                }
                let now = Date()
                do {
                    guard var latest = self.roster.people.first(where: { $0.id == personID }),
                          !self.connection.blocked, latest.expires > now else {
                        failure("등록 상태를 확인해 주세요.")
                        return
                    }
                    var previous = latest.attendance(on: now)
                    if let grant = latest.serverConsent {
                        guard let answer, self.connection.device == grant.device else {
                            failure("관리자 서버 연동이 필요합니다.")
                            return
                        }
                        if let offline = answer.offline {
                            guard offline.allows(latest,now: now) else {
                                failure("오프라인 출석을 사용할 수 없습니다. 서버 연결을 확인해 주세요.")
                                return
                            }
                        } else {
                            guard let profile = answer.profile, let until = answer.until, now < until else {
                                failure("이용 기간 또는 서버 연동 상태를 확인해 주세요.")
                                return
                            }
                            _ = try self.roster.apply([personID:profile],from: grant.device)
                            try latest.refresh(name: profile.name,affiliation: profile.affiliation)
                            if let web = answer.attended, TrialMember.sameDay(web,now) { previous = web }
                        }
                    }
                    let moment = answer?.eventTime ?? now
                    guard TrialMember.sameDay(moment,now) else {
                        failure("날짜가 바뀌었습니다. 다시 출석해 주세요.")
                        return
                    }
                    if previous == nil { try self.roster.confirm(personID,now: moment,face: face) }
                    self.timing.finished = uptime()
                    self.timing.confirmed = true
                    let stats = self.timing
                    let greeting = latest.welcome
                    let original = previous
                    DispatchQueue.main.async {
                        if self.sequence == id {
                            if face { self.recentScans.append(stats) }
                            self.presentAttendance(greeting,at: original ?? moment,repeatVisit: original != nil)
                        }
                    }
                    self.synchronize()
                } catch { failure("출석을 저장할 수 없습니다. 다시 시도해 주세요.") }
            }
        }
    }

    private func stopAfterResult() {
        running = false
        publish()
        session.stopRunning()
        flow = TrialFlow()
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }
}
