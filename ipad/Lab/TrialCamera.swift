import AVFoundation
import SwiftUI

final class TrialCamera: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let session = AVCaptureSession()
    @Published private(set) var active = false
    @Published private(set) var ready = false
    @Published private(set) var error: String?
    @Published private(set) var status = TrialStatus()
    private let worker = DispatchQueue(label: "studio.efface.facepass.lab.camera", qos: .userInitiated)
    private var sequence = 0
    // Below this line all mutable state belongs to the camera worker.
    private var flow = TrialFlow()
    private var engine: Embedder?
    private var current: Int?
    private var last = 0 as Int64
    private var running = false
    private var observer: NSObjectProtocol?

    func begin() {
        guard !active else { return }
        sequence += 1
        let id = sequence
        active = true
        error = nil
        UIApplication.shared.isIdleTimerDisabled = true
        let permission = AVCaptureDevice.authorizationStatus(for: .video)
        if permission == .notDetermined {
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async { [weak self] in self?.permission(granted, id: id) }
            }
        } else {
            self.permission(permission == .authorized, id: id)
        }
    }

    private func permission(_ granted: Bool, id: Int) {
        guard active, sequence == id else { return }
        guard granted else {
            finish("카메라 권한이 필요합니다. 설정에서 FacePass Lab의 카메라 접근을 허용해 주세요.")
            return
        }
        worker.async {
            self.current = id
            do {
                self.engine = try Embedder()
                try self.configure()
                self.flow.start(register: true)
                self.resume()
            } catch let issue as Retry where issue.reason == "model" {
                self.fail("체험 모델을 열 수 없습니다. 설치 파일을 확인해 주세요.")
            } catch {
                self.fail("전면 카메라를 연결하지 못했습니다. 다른 카메라 앱을 닫고 다시 시도해 주세요.")
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now()+300) { [weak self] in
            if let self, self.sequence == id { self.finish("5분이 지나 등록한 체험 정보를 지웠습니다.") }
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

    func next(register: Bool) {
        worker.async {
            guard case .result = self.flow.status.step, self.current != nil else { return }
            self.flow.start(register: register)
            self.resume()
        }
    }

    func finish(_ message: String? = nil) {
        sequence += 1
        ready = false
        active = false
        status = TrialStatus()
        error = message
        UIApplication.shared.isIdleTimerDisabled = false
        worker.async {
            self.running = false
            self.current = nil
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
            if case .result = flow.status.step {
                running = false
                session.stopRunning()
            }
            publish()
        } catch let issue as Retry where issue.reason == "model" || issue.reason == "vector" {
            fail("특징값을 계산하지 못했습니다. 체험을 다시 시작해 주세요.")
        } catch {
            flow.interrupted("카메라를 정면으로 봐 주세요", now: now, reset: true)
            publish()
        }
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }
}
