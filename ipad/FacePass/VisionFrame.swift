import AVFoundation
import CoreImage
import SwiftUI
import Vision
import ImageIO

#if os(iOS)
/// Use a supported duration, including 59.94/29.97 variants, never a
/// rounded value outside the device's advertised range.
enum FaceVideo {
    static func duration(_ format: AVCaptureDevice.Format, rates: [Int] = [60,30,24]) -> CMTime? {
        let ranges = format.videoSupportedFrameRateRanges
        for hz in rates {
            let period = CMTime(value:1,timescale:CMTimeScale(hz))
            if ranges.contains(where: { $0.minFrameDuration <= period && period <= $0.maxFrameDuration }) {
                return period
            }
            if let range = ranges.first(where: {
                $0.maxFrameRate < Double(hz) && $0.maxFrameRate > Double(hz) * 0.998
            }) { return range.minFrameDuration }
        }
        return nil
    }

    static func fps(_ format: AVCaptureDevice.Format) -> Int {
        guard let d = duration(format), d.seconds.isFinite, d.seconds > 0 else { return 0 }
        return Int((1/d.seconds).rounded())
    }

    // Caller holds lockForConfiguration and has already selected the
    // video/depth pair, if applicable. Leave the depth rate to AVFoundation.
    static func setRate(_ camera: AVCaptureDevice, selected: CMTime? = nil) {
        guard let period = selected ?? duration(camera.activeFormat) else { return }
        camera.activeVideoMinFrameDuration = period
        camera.activeVideoMaxFrameDuration = period
    }

    static func configureRGB(_ camera: AVCaptureDevice) {
        let options = camera.formats.filter { format in
            let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
            let type = CMFormatDescriptionGetMediaSubType(format.formatDescription)
            return dims.width == 1920 && dims.height == 1080 &&
                (type == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ||
                 type == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange) && fps(format) > 0
        }
        guard let best = options.max(by: { fps($0) < fps($1) }) else { return }
        do {
            try camera.lockForConfiguration()
            defer { camera.unlockForConfiguration() }
            camera.activeFormat = best
            setRate(camera)
        } catch { return } // The negotiated session preset remains usable.
    }
}
#endif

extension VNFaceObservation {
    func measurements(width: Int, height: Int, alignToEyes: Bool = false,
                      motionCheck: Bool = false) -> Face {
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
        // At an angle the leftmost pixel of the mouth can belong to the
        // upper lip. Pick corners and the end of the crest in face axes.
        var axis = Point(x:1,y:0)
        if alignToEyes, eyes.count == 2 {
            let dx = eyes[1].x-eyes[0].x, dy = eyes[1].y-eyes[0].y
            if dx > 0, abs(dy) > dx*0.10 { axis = Point(x:dx,y:dy) }
        }
        func along(_ p: Point) -> Double { p.x*axis.x+p.y*axis.y }
        func below(_ p: Point) -> Double { p.y*axis.x-p.x*axis.y }
        let lips = points(landmarks?.outerLips).sorted { along($0) < along($1) }
        var marks = eyes
        let crest = points(landmarks?.noseCrest)
        #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
        let ridge = motionCheck ? RGBPresence.ridge(crest:crest,midline:points(landmarks?.medianLine),eyes:eyes) : nil
        if motionCheck {
            if let ridge { marks.append(ridge.tip) }
        } else if let nose = crest.max(by: { below($0) < below($1) }) { marks.append(nose) }
        #else
        if let nose = crest.max(by: { below($0) < below($1) }) { marks.append(nose) }
        #endif
        if let left = lips.first, let right = lips.last, left.x < right.x { marks += [left,right] }
        let span = eyes.count == 2 && marks.count < 5 ? hypot(eyes[1].x-eyes[0].x,eyes[1].y-eyes[0].y) : nil
        var expression: Face.Expression?
        #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
        if alignToEyes, marks.count == 5 {
            let dx = eyes[1].x-eyes[0].x, dy = eyes[1].y-eyes[0].y
            let scale = dx*dx + dy*dy
            // Work in the face's axes, not screen axes. A missing contour
            // must never count as a closed eye or mouth.
            func aperture(_ contour: VNFaceLandmarkRegion2D?, eye: Bool) -> Double? {
                let list = points(contour)
                guard list.count >= 4, scale > 0 else { return nil }
                let vertical = list.map { $0.y*dx - $0.x*dy }
                let horizontal = list.map { $0.x*dx + $0.y*dy }
                guard let a = vertical.min(), let b = vertical.max(),
                      let l = horizontal.min(), let r = horizontal.max(),
                      r-l > scale*0.10 else { return nil }
                return (b-a)/(eye ? r-l : scale)
            }
            if let a = aperture(landmarks?.leftEye,eye:true),
               let b = aperture(landmarks?.rightEye,eye:true),
               let lips = aperture(landmarks?.innerLips,eye:false) {
                expression = .init(smallerEye:min(a,b),largerEye:max(a,b),innerLipGap:lips)
                if let ridge {
                    expression?.bridge = RGBPresence.projectedFeature(marks,landmark:ridge.bridge)
                }
            }
        }
        #endif
        return Face(center: Point(x: rect.midX,y: Double(height)-rect.midY),width: rect.width,
                    yaw: (yaw?.doubleValue ?? .nan) * 180 / Double.pi, marks: marks, height: rect.height,
                    pitch: pitch.map { $0.doubleValue * 180 / Double.pi }, confidence: confidence, originalEyeSpan: span,
                    expression: expression)
    }
}

// Borrow pixels only while the underlying buffer is locked.
func withVisionFrame(_ image: CVPixelBuffer, retryMirrored: Bool = false,
                     enrollment: Bool = false, alignToEyes: Bool = false, motionCheck: Bool = false,
                     retryGeometry: (Face,Int) -> Bool = { _,_ in false },
                     rules: (any AlignmentRules)? = nil, detail: (DetailOutcome) -> Void = { _ in },
                     _ body: ([Face], RgbFrame) throws -> Void) throws {
    let w = CVPixelBufferGetWidth(image), h = CVPixelBufferGetHeight(image)
    func detect(_ handler: VNImageRequestHandler, _ w: Int, _ h: Int, pose: Bool) throws -> [Face] {
        let detection = VNDetectFaceLandmarksRequest()
        try handler.perform([detection])
        let found = (detection.results ?? []).map {
            $0.measurements(width:w,height:h,alignToEyes:alignToEyes,motionCheck:motionCheck)
        }
        #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
        if motionCheck, found.count > 1, let index = RGBSession.foreground(found),
           !found[index].yaw.isFinite || (pose && found[index].pitch == nil) {
            let rectangles = VNDetectFaceRectanglesRequest()
            rectangles.revision = VNDetectFaceRectanglesRequestRevision3
            try handler.perform([rectangles])
            let extra = (rectangles.results ?? []).map { $0.measurements(width:w,height:h) }
            return RGBSession.addingAngles(to:found,from:extra)
        }
        #endif
        // Landmark geometry is the primary measurement. A continuous pose
        // request can fill a missing nod for enrollment, or an absent yaw
        // for the ordinary-camera challenge. It must
        // neither discard a second face nor replace the original landmarks.
        guard found.count == 1, var face = found.first,
              (pose && face.pitch == nil) || (motionCheck && !face.yaw.isFinite),
              face.noseOffset != nil else { return found }
        let rectangles = VNDetectFaceRectanglesRequest()
        rectangles.revision = VNDetectFaceRectanglesRequestRevision3
        try handler.perform([rectangles])
        let extra = (rectangles.results ?? []).map { $0.measurements(width:w,height:h) }
        guard let pose = extra.first else { return found }
        guard extra.count == 1,
              hypot(pose.center.x-face.center.x,pose.center.y-face.center.y) <= min(face.width,pose.width)*0.25
        else { return face.addingOtherDetections(extra) }
        face.pitch = pose.pitch
        if pose.yaw.isFinite { face.yaw = pose.yaw }
        return [face]
    }
    func full(_ orientation: CGImagePropertyOrientation) throws -> [Face] {
        try detect(VNImageRequestHandler(cvPixelBuffer:image,orientation:orientation),w,h,pose:enrollment)
    }
    let direct = try full(.up)
    var faces = retryMirrored ? try Face.recoveringLandmarks(direct,imageWidth:w,retryGeometry:retryGeometry) {
        try full(.upMirrored)
    } : direct
    if let rules {
        faces = try FaceWindow.refine(faces,width:w,height:h,rules:rules,report:detail) { window in
            // Core Image's origin is bottom-left. Keep the original pixels
            // upright and unscaled, and reset the extent before Vision.
            let n = window.side, bottom = h-window.top-n
            let tile = CIImage(cvPixelBuffer:image)
                .cropped(to:CGRect(x:window.left,y:bottom,width:n,height:n))
                .transformed(by:CGAffineTransform(translationX:-CGFloat(window.left),y:-CGFloat(bottom)))
            return try detect(VNImageRequestHandler(ciImage:tile,orientation:.up),n,n,pose:false)
        }
    }
    guard CVPixelBufferLockBaseAddress(image,.readOnly) == kCVReturnSuccess else { throw Retry("camera") }
    defer { CVPixelBufferUnlockBaseAddress(image,.readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(image) else { throw Retry("camera") }
    let stride = CVPixelBufferGetBytesPerRow(image)
    let pixels = UnsafeBufferPointer(start: base.assumingMemoryBound(to: UInt8.self),count: stride*h)
    try body(faces, RgbFrame(width: w,height: h,stride: stride,pixels: pixels))
}

final class FeedView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    #if MVPASS_FACE_TRIAL
    private var reticle: FaceReticle?
    func showFaces(_ overlay: FaceOverlay?) {
        if reticle == nil, overlay != nil {
            let frame = FaceReticle(frame:.zero)
            addSubview(frame)
            reticle = frame
        }
        guard let preview = layer as? AVCaptureVideoPreviewLayer else { return }
        reticle?.display(overlay,on:preview)
    }
    #endif

    private var coordinator: AnyObject?
    private var previewChange: NSKeyValueObservation?
    private weak var previewDevice: AVCaptureDevice?

    // Preview rotation also accounts for the orientation of the window.
    // It must not overwrite the synchronized video and depth connections.
    override func layoutSubviews() {
        super.layoutSubviews()
        #if MVPASS_FACE_TRIAL
        defer {
            if let preview = layer as? AVCaptureVideoPreviewLayer { reticle?.place(on:preview) }
        }
        #endif
        guard let preview = layer as? AVCaptureVideoPreviewLayer,
              preview.videoGravity == .resizeAspect, let connection = preview.connection,
              let input = connection.inputPorts.first?.input as? AVCaptureDeviceInput else { return }
        if #available(iOS 17, *) {
            if previewDevice !== input.device {
                previewChange?.invalidate()
                let source = AVCaptureDevice.RotationCoordinator(device:input.device,previewLayer:preview)
                coordinator = source
                previewDevice = input.device
                previewChange = source.observe(\.videoRotationAngleForHorizonLevelPreview,options:[.new]) {
                    [weak self] _,_ in
                    DispatchQueue.main.async { self?.setNeedsLayout() }
                }
            }
            guard let source = coordinator as? AVCaptureDevice.RotationCoordinator else { return }
            let angle = source.videoRotationAngleForHorizonLevelPreview
            if connection.isVideoRotationAngleSupported(angle), connection.videoRotationAngle != angle {
                connection.videoRotationAngle = angle
            }
        } else if connection.isVideoOrientationSupported {
            let orientation: AVCaptureVideoOrientation
            switch window?.windowScene?.interfaceOrientation {
            case .portrait: orientation = .portrait
            case .portraitUpsideDown: orientation = .portraitUpsideDown
            case .landscapeLeft: orientation = .landscapeLeft
            case .landscapeRight: orientation = .landscapeRight
            default: return
            }
            if connection.videoOrientation != orientation { connection.videoOrientation = orientation }
        }
    }
}

struct Feed: UIViewRepresentable {
    let session: AVCaptureSession
    var fullFrame = false
    #if MVPASS_FACE_TRIAL
    var overlay: FaceOverlay? = nil
    #endif
    func makeUIView(context: Context) -> FeedView {
        let view = FeedView()
        if let layer = view.layer as? AVCaptureVideoPreviewLayer {
            layer.session = session
            layer.videoGravity = fullFrame ? .resizeAspect : .resizeAspectFill
            mirrorPreview(layer)
        }
        return view
    }
    func updateUIView(_ view: FeedView,context: Context) {
        if let layer = view.layer as? AVCaptureVideoPreviewLayer {
            let gravity: AVLayerVideoGravity = fullFrame ? .resizeAspect : .resizeAspectFill
            if layer.videoGravity != gravity { layer.videoGravity = gravity }
            mirrorPreview(layer)
            #if MVPASS_FACE_TRIAL
            view.showFaces(overlay)
            #endif
        }
    }

    // Never mirror the separate video/depth connections used by the recognition engine.
    private func mirrorPreview(_ layer: AVCaptureVideoPreviewLayer) {
        guard let link = layer.connection, link.isVideoMirroringSupported else { return }
        if link.automaticallyAdjustsVideoMirroring { link.automaticallyAdjustsVideoMirroring = false }
        if !link.isVideoMirrored { link.isVideoMirrored = true }
    }
}
