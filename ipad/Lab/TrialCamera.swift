import AVFoundation
import SwiftUI

final class TrialCamera: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let session = AVCaptureSession()
    @Published private(set) var active = false
    @Published private(set) var ready = false
    @Published private(set) var error: String?
    @Published private(set) var status = TrialStatus()
    @Published private(set) var count = 0
    @Published private(set) var notice: String?
    @Published private(set) var attendance: (greeting: String,time: Date)?
    @Published private(set) var directory: [TrialMember] = []
    @Published private(set) var candidateID: UUID?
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
    private var compared: UUID?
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
            self.compared = nil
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
                let best = self.compared
                DispatchQueue.main.async {
                    guard self.directoryID == id else { return }
                    self.directory = people
                    self.candidateID = best
                }
            } catch { DispatchQueue.main.async { self.error = "명단을 불러올 수 없습니다." } }
        }
    }

    func hideDirectory() {
        directoryID = UUID()
        directory = []
        candidateID = nil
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
                    self.attendance = (member.welcome, recorded)
                    UIAccessibility.post(notification: .announcement, argument: "출석이 완료되었습니다.")
                    DispatchQueue.main.asyncAfter(deadline: .now()+5) {
                        if self.sequence == id { self.attendance = nil }
                    }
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
            self.compared = nil
            self.registering = member
            do {
                try self.roster.expire()
                if let member { try self.roster.check(member) }
                let gallery = member == nil ? try self.roster.list() : []
                guard member != nil || !gallery.isEmpty else { throw Retry("roster") }
                self.deadline = self.roster.people.map(\.expires).min()
                self.flow = TrialFlow(gallery: gallery)
                self.flow.start(register: member != nil)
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
            } catch { self.fail("전면 카메라를 연결하지 못했습니다.") }
        }
        DispatchQueue.main.asyncAfter(deadline: .now()+90) { [weak self] in
            if let self, self.sequence == id { self.finish("촬영 시간이 지났습니다. 다시 시도해 주세요.") }
        }
    }

    private func configure() throws {
        guard session.inputs.isEmpty else { return }
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
        else { throw Retry("camera") }
        let input = try AVCaptureDeviceInput(device: camera)
        let out = AVCaptureVideoDataOutput()
        out.alwaysDiscardsLateVideoFrames = true
        out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        out.setSampleBufferDelegate(self, queue: worker)
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
        guard session.canAddInput(input) else { throw Retry("camera") }
        session.addInput(input)
        guard session.canAddOutput(out) else { session.removeInput(input); throw Retry("camera") }
        session.addOutput(out)
        guard let link = out.connection(with: .video) else {
            session.removeOutput(out)
            session.removeInput(input)
            throw Retry("camera")
        }
        if link.isVideoMirroringSupported {
            link.automaticallyAdjustsVideoMirroring = false
            link.isVideoMirrored = false
        }
        if #available(iOS 17, *) {
            let rotation = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
            let angle = rotation.videoRotationAngleForHorizonLevelCapture
            if link.isVideoRotationAngleSupported(angle) { link.videoRotationAngle = angle }
        } else if link.isVideoOrientationSupported { link.videoOrientation = .portrait }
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
        let status = flow.status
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
            guard self.running else { return }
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
            self.compared = nil
            self.deadline = nil
            self.flow = TrialFlow()
            self.engine = nil
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        let now = Int64(ProcessInfo.processInfo.systemUptime * 1000)
        guard running, let engine, now-last >= 90, flow.wantsFrame(now),
              let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        if let deadline, deadline <= Date() { fail("명단을 갱신합니다. 다시 시도해 주세요."); return }
        last = now
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious, thermal != .critical else {
            fail("기기가 뜨거워 카메라를 껐습니다. 식은 뒤 다시 시도해 주세요.")
            return
        }
        do {
            try withVisionFrame(image) { faces, rgb in
                try flow.frame(faces, rgb: rgb, now: now, extract: engine.extract)
            }
            switch flow.status.step {
            case .registered:
                guard let member = registering, let vectors = flow.gallery.last else { throw Retry("roster") }
                do { try roster.add(member, vectors: vectors) }
                catch { fail("저장하지 못했습니다. 사용자를 다시 확인해 주세요."); return }
                registering = nil
                updated()
                stopAfterResult()
            case .result(let result):
                guard roster.people.indices.contains(result.index - 1) else { throw Retry("roster") }
                compared = roster.people[result.index - 1].id
                stopAfterResult()
            default: publish()
            }
        } catch let issue as Retry where issue.reason == "model" || issue.reason == "vector" {
            fail("특징값을 계산하지 못했습니다. 다시 시작해 주세요.")
        } catch {
            flow.interrupted("카메라를 정면으로 봐 주세요", now: now, reset: true)
            publish()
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
