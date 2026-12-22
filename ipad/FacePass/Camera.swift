import AVFoundation
import Network
import SwiftUI
import Vision

final class Kiosk: NSObject, ObservableObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    @Published private(set) var screen = Screen(message: "unpaired",state: "unpaired",online: false,paired: false)
    @Published private(set) var cameraIssue: String?
    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "studio.efface.facepass.station",qos: .userInitiated)
    private let path = NWPathMonitor()
    private var timer: DispatchSourceTimer?
    private var started = false
    private var lastFrame: Int64 = 0
    private var paused = true
    private var warnings: [NSObjectProtocol] = []
    private let platform = UIDevice.current.userInterfaceIdiom == .phone ? "ios" : "ipados"
    private lazy var station = Station(platform: platform) { [weak self] result in
        DispatchQueue.main.async { self?.screen = result }
    }

    func start() {
        UIApplication.shared.isIdleTimerDisabled = true
        if !started {
            started = true
            path.pathUpdateHandler = { [weak self] state in
                guard let self else { return }
                self.station.online = state.status == .satisfied
                if !self.paused { self.station.sync() }
            }
            path.start(queue: queue)
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now()+45,repeating: 45)
            timer.setEventHandler { [weak self] in
                guard let self, !self.paused else { return }
                self.station.sync()
                if !self.session.isRunning { self.configure() }
            }
            timer.resume()
            self.timer = timer
            let center = NotificationCenter.default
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
        queue.async { self.paused = false; self.configure(); self.station.sync() }
    }

    func stop() {
        UIApplication.shared.isIdleTimerDisabled = false
        queue.async {
            self.paused = true
            self.station.resetCapture()
            if self.session.isRunning { self.session.stopRunning() }
        }
    }

    func pair(_ raw: String) { queue.async { self.station.connect(raw.trimmingCharacters(in: .whitespacesAndNewlines)) } }

    private func problem(_ message: String) {
        station.cameraReady = false
        station.resetCapture()
        DispatchQueue.main.async { self.cameraIssue = message }
    }

    private func configure() {
        guard !paused else { return }
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
        else { problem("camera"); return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] _ in
                self?.queue.async { [weak self] in self?.configure() }
            }
            return
        case .authorized: break
        default: problem("permission"); return
        }
        if session.inputs.isEmpty {
            guard let input = try? AVCaptureDeviceInput(device: camera) else { problem("camera"); return }
            let output = AVCaptureVideoDataOutput()
            output.alwaysDiscardsLateVideoFrames = true
            output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            output.setSampleBufferDelegate(self,queue: queue)
            session.beginConfiguration()
            if session.canSetSessionPreset(.vga640x480) { session.sessionPreset = .vga640x480 }
            guard session.canAddInput(input) else { session.commitConfiguration(); problem("camera"); return }
            session.addInput(input)
            guard session.canAddOutput(output) else {
                session.removeInput(input); session.commitConfiguration(); problem("camera"); return
            }
            session.addOutput(output)
            if let connection = output.connection(with: .video) {
                if connection.isVideoMirroringSupported {
                    connection.automaticallyAdjustsVideoMirroring = false
                    connection.isVideoMirrored = false
                }
                if #available(iOS 17, *) {
                    let rotation = AVCaptureDevice.RotationCoordinator(device: camera,previewLayer: nil)
                    let angle = rotation.videoRotationAngleForHorizonLevelCapture
                    if connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
                } else if connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
            }
            session.commitConfiguration()
        }
        if !session.isRunning { session.startRunning() }
        guard session.isRunning else { problem("camera"); return }
        station.cameraReady = true
        DispatchQueue.main.async { self.cameraIssue = nil }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let time = uptime()
        guard !paused, time-lastFrame >= 70, station.needsFrame(),
              let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        lastFrame = time
        do {
            try withVisionFrame(image) { faces, rgb in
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
