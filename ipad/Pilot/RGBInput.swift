import AVFoundation

/// Rank the actual video stream, never a camera's advertised still-photo size.
/// Keep original pixels for landmark refinement and both on-device models.
struct RGBStream {
    let long, short: Int
    let period: CMTime

    static func supports(width: Int, height: Int) -> Bool {
        let wide = max(width,height), narrow = min(width,height)
        // Include 2592 × 1944 and 3072 × 1728. Bound the BGRA capture cost
        // on older hardware even when the front camera also advertises UHD.
        return (1280...3072).contains(wide) && (720...2048).contains(narrow)
            && wide*narrow <= 5_400_000
    }

    static func deliveredSize(_ buffer: CVPixelBuffer) -> CGSize? {
        let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer)
        guard supports(width:w,height:h),
              CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_32BGRA,
              CVPixelBufferGetBytesPerRow(buffer) >= w*4 else { return nil }
        return CGSize(width:w,height:h)
    }

    init?(width: Int, height: Int, period: CMTime) {
        guard Self.supports(width:width,height:height), period.isNumeric,
              period.seconds > 0, (23.95...60.01).contains(1/period.seconds) else { return nil }
        long = max(width,height)
        short = min(width,height)
        self.period = period
    }

    func preferred(over other: Self, conserving: Bool = false) -> Bool {
        func rank(_ value: Self) -> (Int,Int,Int,Double) {
            let native = value.long == 1920 && value.short == 1080
            let adequate = value.long >= 1920 && value.short >= 1080
            let rate = conserving || value.long*value.short > 1920*1440
                ? -abs(value.period.seconds - 1.0/30) : -value.period.seconds
            return (native ? 2 : (adequate ? 1 : 0), value.long, value.short, rate)
        }
        return rank(self) > rank(other)
    }
}

/// Pace only the serial analysis queue. The preview stays live at the
/// negotiated camera rate. Use camera timestamps for all security windows.
struct RGBFramePacer {
    private var cost = 0.0
    private var empty = 0
    private var loaded = 0
    private(set) var limited = false

    mutating func observe(milliseconds elapsed: Int64, faces: Int) {
        // A one-off model load must not put a fast tablet into a slow mode.
        cost = 0.75*cost + 0.25*Double(min(120,max(0,elapsed)))
        empty = faces == 0 ? min(3,empty+1) : 0
        loaded = elapsed > 26 ? min(2,loaded+1) : 0
        if cost > 26 && loaded == 2 { limited = true }
        if cost < 18 { limited = false }
    }

    func gap(automatic: Bool, conserving: Bool) -> Int64 {
        if automatic && empty > 0 { return 180 }
        if empty >= 3 { return 120 }
        let floor: Int64 = conserving ? 48 : 30
        guard limited else { return floor }
        // Keep two or more samples inside the 220 ms motion continuity
        // window even on a 24 Hz stream. Never lengthen that window.
        return max(floor,min(78,Int64((cost*1.4).rounded())))
    }
}

#if os(iOS)
/// Capability is measured on the device before requests. Only the method
/// explicitly returned by the signed service permit may be started.
enum KioskFaceCamera: String {
    case depth
    case motion = "rgb_challenge_v1"
    case unavailable

    static var current: Self {
        if AVCaptureDevice.default(.builtInTrueDepthCamera,for:.video,position:.front) != nil {
            return supportsTrialDepth() ? .depth : .unavailable
        }
        guard let device = front(), selection(device) != nil else { return .unavailable }
        return .motion
    }

    private static func front() -> AVCaptureDevice? {
        AVCaptureDevice.default(.builtInWideAngleCamera,for:.video,position:.front)
    }

    private typealias Selection = (format: AVCaptureDevice.Format, stream: RGBStream)

    private static func selection(_ camera: AVCaptureDevice) -> Selection? {
        var best: Selection?
        let system = ProcessInfo.processInfo
        let conserving = system.isLowPowerModeEnabled || system.physicalMemory <= 4 * 1024 * 1024 * 1024 ||
            system.thermalState != .nominal
        for format in camera.formats {
            let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            let type = CMFormatDescriptionGetMediaSubType(format.formatDescription)
            let w = Int(size.width), h = Int(size.height)
            guard RGBStream.supports(width:w,height:h),
                  type == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ||
                  type == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                  !format.unsupportedCaptureOutputClasses.contains(where: { $0 == AVCaptureVideoDataOutput.self })
            else { continue }
            // A 5 MP buffer costs ~20 MB. Avoid requesting twice as many
            // exposures as the analyser can consume on these larger streams.
            let rates = conserving || w*h > 1920*1440 ? [30,25,24,60,50] : [60,30,25,24,50]
            guard let period = FaceVideo.duration(format,rates:rates),
                  let stream = RGBStream(width:w,height:h,period:period) else { continue }
            if let best, !stream.preferred(over:best.stream,conserving:conserving) { continue }
            best = (format,stream)
        }
        return best
    }

    static func configureMotion(_ session: AVCaptureSession, video: AVCaptureVideoDataOutput) throws {
        guard AVCaptureDevice.default(.builtInTrueDepthCamera,for:.video,position:.front) == nil,
              let camera = front(), let choice = selection(camera) else { throw Retry("camera") }
        let input = try AVCaptureDeviceInput(device:camera)
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        guard session.canAddInput(input) else { throw Retry("camera") }
        session.addInput(input)
        do {
            try camera.lockForConfiguration()
            camera.activeFormat = choice.format
            FaceVideo.setRate(camera,selected:choice.stream.period)
            camera.unlockForConfiguration()
            video.alwaysDiscardsLateVideoFrames = true
            video.automaticallyConfiguresOutputBufferDimensions = false
            video.deliversPreviewSizedOutputBuffers = false
            guard session.canAddOutput(video) else { throw Retry("camera") }
            session.addOutput(video)
            guard video.availableVideoPixelFormatTypes.contains(kCVPixelFormatType_32BGRA)
            else { throw Retry("camera") }
            video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA]
            guard let link = video.connection(with:.video) else { throw Retry("camera") }
            if link.isVideoMirroringSupported {
                link.automaticallyAdjustsVideoMirroring = false
                link.isVideoMirrored = false
            }
            if #available(iOS 17, *) {
                let source = AVCaptureDevice.RotationCoordinator(device:camera,previewLayer:nil)
                let angle = source.videoRotationAngleForHorizonLevelCapture
                guard link.isVideoRotationAngleSupported(angle) else { throw Retry("camera") }
                link.videoRotationAngle = angle
            } else if link.isVideoOrientationSupported { link.videoOrientation = .portrait }
            else { throw Retry("camera") }
        } catch {
            if session.outputs.contains(video) { session.removeOutput(video) }
            session.removeInput(input)
            throw error
        }
    }
}
#endif
