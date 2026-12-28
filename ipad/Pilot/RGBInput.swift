import AVFoundation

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
        guard let device = front(), device.formats.contains(where: supported) else { return .unavailable }
        return .motion
    }

    private static func front() -> AVCaptureDevice? {
        AVCaptureDevice.default(.builtInWideAngleCamera,for:.video,position:.front)
    }

    private static func supported(_ format: AVCaptureDevice.Format) -> Bool {
        let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
        let type = CMFormatDescriptionGetMediaSubType(format.formatDescription)
        return size.width >= 1280 && size.height >= 720 && size.width <= 1920 && size.height <= 1440
            && (type == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
                || type == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)
            && FaceVideo.fps(format) >= 24
    }

    static func configureMotion(_ session: AVCaptureSession, video: AVCaptureVideoDataOutput) throws {
        guard current == .motion, let camera = front(),
              let format = camera.formats.filter(supported).max(by:{ a,b in
                  let x = CMVideoFormatDescriptionGetDimensions(a.formatDescription)
                  let y = CMVideoFormatDescriptionGetDimensions(b.formatDescription)
                  // Prefer native 1080p. Preserve still usable 720p front cameras.
                  return (x.width, -abs(x.height-1080), FaceVideo.fps(a)) <
                         (y.width, -abs(y.height-1080), FaceVideo.fps(b))
              }) else { throw Retry("camera") }
        let input = try AVCaptureDeviceInput(device:camera)
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        guard session.canAddInput(input) else { throw Retry("camera") }
        session.addInput(input)
        do {
            try camera.lockForConfiguration()
            camera.activeFormat = format
            FaceVideo.setRate(camera)
            camera.unlockForConfiguration()
            video.alwaysDiscardsLateVideoFrames = true
            video.automaticallyConfiguresOutputBufferDimensions = false
            video.deliversPreviewSizedOutputBuffers = false
            guard session.canAddOutput(video) else { throw Retry("camera") }
            session.addOutput(video)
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
