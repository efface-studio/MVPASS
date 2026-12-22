import AVFoundation
import Network
import SwiftUI
import Vision

private extension VNFaceObservation {
    func measurements(width: Int, height: Int) -> Face {
        let rect = VNImageRectForNormalizedRect(boundingBox, width, height)
        let size = CGSize(width: width,height: height)
        func points(_ region: VNFaceLandmarkRegion2D?) -> [Point] {
            (region?.pointsInImage(imageSize: size) ?? []).map { Point(x: $0.x,y: Double(height)-$0.y) }
        }
        func center(_ region: VNFaceLandmarkRegion2D?) -> Point? {
            let list = points(region)
            guard !list.isEmpty else { return nil }
            return Point(x: list.reduce(0) { $0+$1.x }/Double(list.count),
                         y: list.reduce(0) { $0+$1.y }/Double(list.count))
        }
        let eyes = [center(landmarks?.leftEye),center(landmarks?.rightEye)].compactMap { $0 }.sorted { $0.x < $1.x }
        let lips = points(landmarks?.outerLips).sorted { $0.x < $1.x }
        var marks = eyes
        if let nose = points(landmarks?.noseCrest).max(by: { $0.y < $1.y }) { marks.append(nose) }
        if let left = lips.first, let right = lips.last, left.x < right.x { marks += [left,right] }
        return Face(center: Point(x: rect.midX,y: Double(height)-rect.midY),width: rect.width,
                    yaw: (yaw?.doubleValue ?? .nan) * 180 / Double.pi, marks: marks)
    }
}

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
    private lazy var station = Station { [weak self] result in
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
        let detection = VNDetectFaceLandmarksRequest()
        do {
            try VNImageRequestHandler(cvPixelBuffer: image, orientation: .up).perform([detection])
            guard uptime()-time <= 1500 else { station.resetCapture(); return }
            let w = CVPixelBufferGetWidth(image), h = CVPixelBufferGetHeight(image)
            let faces = (detection.results ?? []).map { $0.measurements(width: w,height: h) }
            guard CVPixelBufferLockBaseAddress(image,.readOnly) == kCVReturnSuccess else { throw Retry("camera") }
            defer { CVPixelBufferUnlockBaseAddress(image,.readOnly) }
            guard let base = CVPixelBufferGetBaseAddress(image) else { throw Retry("camera") }
            let stride = CVPixelBufferGetBytesPerRow(image)
            let pixels = UnsafeBufferPointer(start: base.assumingMemoryBound(to: UInt8.self),count: stride*h)
            station.frame(faces, rgb: RgbFrame(width: w,height: h,stride: stride,pixels: pixels),timestamp: time)
        } catch { problem("camera") }
    }

    deinit {
        path.cancel()
        timer?.cancel()
        warnings.forEach { NotificationCenter.default.removeObserver($0) }
    }
}

final class FeedView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
}

struct Feed: UIViewRepresentable {
    let session: AVCaptureSession
    func makeUIView(context: Context) -> FeedView {
        let view = FeedView()
        if let layer = view.layer as? AVCaptureVideoPreviewLayer {
            layer.session = session
            layer.videoGravity = .resizeAspectFill
        }
        return view
    }
    func updateUIView(_ view: FeedView,context: Context) {}
}
