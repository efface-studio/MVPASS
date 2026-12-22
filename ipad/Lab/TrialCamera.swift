import AVFoundation
import SwiftUI

final class TrialCamera: NSObject, ObservableObject, AVCaptureDataOutputSynchronizerDelegate {
    let session = AVCaptureSession()
    @Published private(set) var active = false
    @Published private(set) var ready = false
    @Published private(set) var error: String?
    @Published private(set) var status = TrialStatus()
    @Published private(set) var count = 0
    @Published private(set) var notice: String?
    @Published private(set) var attendance: (greeting: String,time: Date)?
    @Published private(set) var directory: [TrialMember] = []
    @Published private(set) var loaded = false
    private var directoryID = UUID()
    private let worker = DispatchQueue(label: "studio.efface.facepass.lab.camera", qos: .userInitiated)
    private var sequence = 0
    // Below this line all mutable state belongs to the camera worker.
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
    private var depthWait: Int64?
    private var expiryTimer: DispatchWorkItem?
    private var deadline: Date?
    private var expiryGeneration = UUID()

    func load() {
        guard !loaded else { return }
        worker.async {
            do {
                _ = try self.files.provision()
                try self.roster.restore()
                self.updated()
                DispatchQueue.main.async { self.loaded = true }
            } catch {
                DispatchQueue.main.async { self.error = "기기 보안 저장소에 접근할 수 없습니다." }
            }
        }
    }

    private func updated() {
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
        worker.async {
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
                let recorded = Date()
                if remove { try self.roster.remove(member.id) }
                else { try self.roster.confirm(member.id, now: recorded) }
                self.updated()
                DispatchQueue.main.async {
                    guard self.sequence == id else { return }
                    if remove { self.notice = "사용자와 얼굴 정보를 삭제했습니다."; return }
                    self.presentAttendance(member.welcome, at: recorded)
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

    private func presentAttendance(_ greeting: String, at date: Date) {
        finish()
        let id = sequence
        attendance = (greeting, date)
        UIAccessibility.post(notification: .announcement,argument: "출석이 완료되었습니다.")
        DispatchQueue.main.asyncAfter(deadline: .now()+5) {
            if self.sequence == id { self.attendance = nil }
        }
    }

    func begin(member: TrialMember? = nil) {
        guard loaded, !active, member != nil || count > 0 else { return }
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
            finish("설정에서 FacePass Lab의 카메라 접근을 허용해 주세요.")
            return
        }
        worker.async {
            self.current = id
            self.registering = member
            do {
                try self.roster.expire()
                if let member { try self.roster.check(member) }
                let gallery = member == nil ? try self.roster.list() : []
                guard member != nil || !gallery.isEmpty else { throw Retry("roster") }
                self.deadline = self.roster.people.map(\.expires).min()
                self.flow = TrialFlow()
                self.flow.start(register: true)
                self.scan = member == nil ? AttendanceScan(gallery: gallery) : nil
                self.depthWait = nil
            } catch {
                self.fail((error as? Retry)?.reason == "duplicate"
                          ? "같은 이름과 소속이 이미 있습니다. 등록 명단을 확인하세요." : "등록 명단을 확인해 주세요.")
                return
            }
            do {
                self.engine = try Embedder()
                try self.configure()
                self.resume()
            } catch let issue as Retry where issue.reason == "model" {
                self.fail("인식 모델을 열 수 없습니다. 설치 파일을 확인해 주세요.")
            } catch let issue as Retry where issue.reason == "depth" {
                self.fail("자동 출석에는 TrueDepth 전면 카메라가 필요합니다. 기기와 카메라 상태를 확인하세요.")
            } catch { self.fail("전면 카메라를 연결하지 못했습니다.") }
        }
        DispatchQueue.main.asyncAfter(deadline: .now()+90) { [weak self] in
            if let self, self.sequence == id { self.finish("촬영 시간이 지났습니다. 다시 시도해 주세요.") }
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
            let formats = camera.activeFormat.supportedDepthDataFormats.filter {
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
            self?.worker.async { [weak self] in self?.fail("카메라가 중단되었습니다. 다시 시작해 주세요.") }
        }
    }

    private func fail(_ message: String) {
        guard let id = current else { return }
        running = false
        DispatchQueue.main.async {
            if self.sequence == id { self.finish(message) }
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
        guard session.isRunning else { fail("카메라를 시작하지 못했습니다."); return }
        running = true
        last = 0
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
            self.depthWait = nil
            self.flow = TrialFlow()
            self.engine = nil
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    func dataOutputSynchronizer(_ synchronizer: AVCaptureDataOutputSynchronizer,
                                didOutput collection: AVCaptureSynchronizedDataCollection) {
        let now = Int64(ProcessInfo.processInfo.systemUptime * 1000)
        guard running, let engine, now-last >= 90, (scan != nil || flow.wantsFrame(now)) else { return }
        guard let rgb = collection.synchronizedData(for: video) as? AVCaptureSynchronizedSampleBufferData,
              !rgb.sampleBufferWasDropped, let image = CMSampleBufferGetImageBuffer(rgb.sampleBuffer),
              let map = collection.synchronizedData(for: depth) as? AVCaptureSynchronizedDepthData,
              !map.depthDataWasDropped else {
            if let waited = depthWait, now-waited > 4000 {
                fail("깊이 영상을 받지 못했습니다. 전면 카메라를 확인한 뒤 다시 시도하세요.")
            } else if depthWait == nil { depthWait = now }
            return
        }
        depthWait = nil
        if let deadline, deadline <= Date() { fail("명단을 갱신합니다. 다시 시도해 주세요."); return }
        last = now
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious, thermal != .critical else {
            fail("기기가 뜨거워 카메라를 껐습니다. 식은 뒤 다시 시도해 주세요.")
            return
        }
        do {
            var decision: LocalMatch?
            try withVisionFrame(image) { faces, rgb in
                try withDepthSurface(map.depthData) { surface in
                    if scan != nil {
                        decision = try scan?.frame(faces,rgb: rgb,surface: surface,now: now,extract: engine.extract)
                    } else if faces.count == 1, let face = faces.first, face.marks.count == 5,
                              surface?.supports(face,videoWidth: rgb.width,videoHeight: rgb.height) != true {
                        flow.interrupted("얼굴 전체가 보이게 해 주세요", now: now)
                    } else {
                        try flow.frame(faces, rgb: rgb, now: now, extract: engine.extract)
                    }
                }
            }
            if scan != nil {
                if let decision { resolve(decision) } else { publish() }
                return
            }
            switch flow.status.step {
            case .registered:
                guard let member = registering, let vectors = flow.gallery.last else { throw Retry("roster") }
                guard LocalMatch.consistent(vectors) else {
                    fail("촬영한 세 방향의 얼굴이 일치하지 않습니다. 다시 등록해 주세요.")
                    return
                }
                let existing = try roster.list()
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
            scan?.reset("다시 정면을 바라봐 주세요")
            flow.interrupted("카메라를 정면으로 봐 주세요", now: now, reset: true)
            publish()
        }
    }

    private func resolve(_ decision: LocalMatch) {
        guard let id = current else { return }
        guard decision.reason == .match, let index = decision.index, roster.people.indices.contains(index) else {
            switch decision.reason {
            case .ambiguous: fail("비슷한 얼굴을 구분하지 못했습니다. 정면에서 다시 시도해 주세요.")
            case .changed: fail("같은 분만 화면에 서서 다시 시도해 주세요.")
            default: fail("등록된 얼굴을 찾지 못했습니다. 정면에서 다시 시도해 주세요.")
            }
            return
        }
        let member = roster.people[index]
        running = false
        scan = nil
        if session.isRunning { session.stopRunning() }
        // Check the current UI session after queued cancellation/background notifications.
        DispatchQueue.main.async {
            guard self.sequence == id, self.active, UIApplication.shared.applicationState == .active else { return }
            self.worker.async {
                guard self.current == id else { return }
                let now = Date()
                do {
                    try self.roster.confirm(member.id,now: now,face: true)
                    DispatchQueue.main.async {
                        if self.sequence == id { self.presentAttendance(member.welcome,at: now) }
                    }
                } catch {
                    self.fail((error as? Retry)?.reason == "already"
                              ? "오늘 이미 출석했습니다." : "출석을 저장할 수 없습니다. 다시 시도해 주세요.")
                }
            }
        }
    }

    private func stopAfterResult() {
        running = false
        session.stopRunning()
        publish()
        flow = TrialFlow()
        engine = nil
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }
}
