import AVFoundation
import SwiftUI
#if MVPASS_FACE_TRIAL
import Vision
#endif

#if BEFORE || MVPASS_SMALL_BASELINE
private typealias CameraEnrollment = TrialFlow
#else
private typealias CameraEnrollment = CircularEnrollment
#endif

enum PilotCapture {
    case enrollment([Vector])
    case matched(Int)
}

/// Sessions require a manual request or an operator-enabled attendance visit.
/// Only a local index or enrollment vectors leave this capture pipeline.
final class PilotCamera: NSObject, ObservableObject, AVCaptureDataOutputSynchronizerDelegate {
    @Published private(set) var status = TrialStatus()
    #if MVPASS_FACE_TRIAL
    @Published private(set) var guide = RotationGuide()
    @Published private(set) var targets: FaceOverlay?
    @Published private(set) var feedback: FaceFeedback?
    private var targetExpiry: DispatchWorkItem?
    private var crowdNotice = FaceSound.CrowdNotice()
    // Only the capture queue may read or update this short-lived track.
    private var previewOnly: FaceFeedback?
    #if !MVPASS_FACE_CHECK
    private let approvedCamera: KioskFaceCamera
    private var motionSize: CGSize?
    private var motionPacer = RGBFramePacer()
    private var lastGuide: (TrialStatus, RotationGuide, RGBSession.Preparation?)?
    var usesMotion: Bool { approvedCamera == .motion }
    private var rgbSession: RGBSession?
    private var presentation: PresentationModel?
    private var cropModel: FaceCropModel?
    private let tablet = UIDevice.current.userInterfaceIdiom == .pad
    @Published private(set) var motionProgress: RGBSession.Preparation?
    var motionPrompt: ((String) -> Void)?

    init(camera: KioskFaceCamera) {
        approvedCamera = camera
        super.init()
    }
    #endif

    // Clear the overlay even when the next camera frame never arrives.
    private func showTargets(_ overlay: FaceOverlay? = nil) {
        targetExpiry?.cancel()
        targetExpiry = nil
        if targets != overlay { targets = overlay }
        guard overlay != nil else { return }
        let expiry = DispatchWorkItem { [weak self] in self?.targets = nil }
        targetExpiry = expiry
        DispatchQueue.main.asyncAfter(deadline:.now()+0.55,execute:expiry)
    }
    private var presence = EnrollmentSession.Presence(started:0)
    private var timing = EnrollmentSession.Timing()
    private(set) var completedTiming: EnrollmentSession.Timing?
    #endif
    @Published private(set) var live = false
    @Published private(set) var captureSize: CGSize?
    #if MVPASS_FACE_CHECK
    // Set once, before start. Only test captures display diagnostic metrics.
    var diagnostics = true
    @Published private(set) var reading = CaptureReading()
    private var runSummary = CaptureSummary()
    private(set) var summary = CaptureSummary()
    private var sampleStart: Int64?
    private var frameCount = 0
    private var processedFPS: Double?
    private var lastDisplay: Int64?
    #endif
    #if MVPASS_FIELD_TEST
    private var field = FieldTrace()
    private(set) var measurement: FieldReading?
    #endif
    let session = AVCaptureSession()
    private let worker = DispatchQueue(label:"studio.efface.pilot.camera",qos:.userInitiated)
    private let video = AVCaptureVideoDataOutput()
    private let depth = AVCaptureDepthDataOutput()
    private var link: AVCaptureDataOutputSynchronizer?
    private var engine: Embedder?
    private var flow = CameraEnrollment()
    private var scan: AttendanceScan?
    private var last: Int64 = 0
    private var idle = false
    private var automatic = false
    private var previous = CMTime.invalid
    private var previousDepth = CMTime.invalid
    private var started = false
    private var clearScene: EmptyScene?
    private var onClear: (() -> Void)?
    private var expiresAt: Int64?
    private var running = false
    #if !BEFORE
    private var detail: DetailOutcome = .primary
    #endif
    private var callback: ((Result<PilotCapture,Error>) -> Void)?
    private var observer: NSObjectProtocol?
    #if MVPASS_FACE_TRIAL
    private var rotationSource: AnyObject?
    private var rotationObserver: NSKeyValueObservation?
    private var deviceObserver: NSObjectProtocol?
    private var pendingTurn: DispatchWorkItem?
    #endif

    func start(templates: [[Vector]]?, existing: [[Vector]] = [],
               deadline: Int64? = nil, automatic: Bool = false,
               afterDeparture: (() -> Void)? = nil, didOpen: (() -> Void)? = nil,
               completion: @escaping (Result<PilotCapture,Error>) -> Void) {
        guard !started else { return }
        started = true
        self.automatic = automatic && templates != nil
        expiresAt = deadline
        onClear = afterDeparture
        if afterDeparture != nil { clearScene = EmptyScene() }
        callback = completion
        worker.async { [weak self] in
            guard let self else { return }
            self.running = true
            do {
                if let templates { self.scan = AttendanceScan(gallery:templates) }
                #if !BEFORE && !MVPASS_SMALL_BASELINE
                if templates == nil { self.flow = CameraEnrollment(gallery:existing) }
                #endif
                self.engine = try Embedder()
                #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
                guard self.approvedCamera == KioskFaceCamera.current else { throw Retry("camera") }
                switch self.approvedCamera {
                case .motion:
                    self.presentation = try PresentationModel()
                    self.cropModel = self.tablet ? try FaceCropModel() : nil
                    self.rgbSession = RGBSession(enrolling:templates == nil,gallery:templates ?? existing,
                                                 tablet:self.tablet)
                    self.lastGuide = nil
                    try KioskFaceCamera.configureMotion(self.session,video:self.video)
                    self.video.setSampleBufferDelegate(self,queue:self.worker)
                case .depth: try self.connectDepth()
                case .unavailable: throw Retry("camera")
                }
                #else
                try self.connectDepth()
                #endif
                self.observer = NotificationCenter.default.addObserver(
                    forName:AVCaptureSession.runtimeErrorNotification,object:self.session,queue:nil
                ) { [weak self] _ in
                    self?.worker.async { [weak self] in self?.finish(.failure(Retry("camera"))) }
                }
                self.session.startRunning()
                guard self.session.isRunning else { throw Retry("camera") }
                #if MVPASS_FACE_TRIAL
                self.followDevice()
                #endif
                let initial = self.scan?.status ?? self.flow.status
                DispatchQueue.main.async {
                    guard self.callback != nil else { return }
                    self.status = initial
                    self.live = true
                    didOpen?()
                }
                #if MVPASS_FACE_TRIAL
                if templates == nil {
                    self.presence = .init(started:uptime())
                    self.checkDepthStream()
                    return
                }
                #endif
                #if MVPASS_FIELD_TEST
                let lifetime: Int64 = templates == nil ? 90 : 5
                self.field.started = uptime()
                #else
                let lifetime: Int64 = 30
                #endif
                let remaining = min(lifetime,deadline.map { max(0,$0-epoch()) } ?? lifetime)
                self.worker.asyncAfter(deadline:.now() + Double(remaining)) { [weak self] in
                    self?.finish(.failure(Retry("timeout")))
                }
            } catch { self.finish(.failure(error)) }
        }
    }

    private func connectDepth() throws {
        let sync = try trialSynchronizer(session:session,video:video,depth:depth)
        sync.setDelegate(self,queue:worker)
        link = sync
    }

    func cancel() {
        #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
        motionPrompt = nil
        #endif
        callback = nil
        onClear = nil
        live = false
        #if MVPASS_FACE_TRIAL
        showTargets()
        feedback = nil
        #endif
        worker.async {
            if self.running { self.finish(nil) }
            else { self.stopPreview() }
        }
    }

    #if MVPASS_FACE_TRIAL
    private func followDevice() {
        guard let input = session.inputs.first as? AVCaptureDeviceInput else { return }
        if #available(iOS 17, *) {
            // Retain the coordinator. A one-time reading at launch misses
            // every subsequent portrait/landscape transition.
            let source = AVCaptureDevice.RotationCoordinator(device:input.device,previewLayer:nil)
            rotationSource = source
            rotationObserver = source.observe(\.videoRotationAngleForHorizonLevelCapture,
                                                options:[.initial,.new]) { [weak self] value,_ in
                let angle = value.videoRotationAngleForHorizonLevelCapture
                self?.requestTurn { connections in
                    guard connections.allSatisfy({ $0.isVideoRotationAngleSupported(angle) }),
                          connections.contains(where:{ $0.videoRotationAngle != angle }) else { return nil }
                    return { $0.videoRotationAngle = angle }
                }
            }
        } else {
            let changed: () -> Void = { [weak self] in
                let orientation: AVCaptureVideoOrientation
                switch UIDevice.current.orientation {
                case .portrait: orientation = .portrait
                case .portraitUpsideDown: orientation = .portraitUpsideDown
                case .landscapeLeft: orientation = .landscapeRight
                case .landscapeRight: orientation = .landscapeLeft
                default: return
                }
                self?.requestTurn { connections in
                    guard connections.allSatisfy({ $0.isVideoOrientationSupported }),
                          connections.contains(where:{ $0.videoOrientation != orientation }) else { return nil }
                    return { $0.videoOrientation = orientation }
                }
            }
            deviceObserver = NotificationCenter.default.addObserver(
                forName:UIDevice.orientationDidChangeNotification,object:nil,queue:.main
            ) { _ in changed() }
            DispatchQueue.main.async(execute:changed)
        }
    }

    private typealias Turn = (AVCaptureConnection) -> Void
    private func requestTurn(_ prepare: @escaping ([AVCaptureConnection]) -> Turn?) {
        worker.async { [weak self] in
            guard let self, self.running else { return }
            self.pendingTurn?.cancel()
            let work = DispatchWorkItem { [weak self] in
                guard let self, self.running, let image = self.video.connection(with:.video) else { return }
                var connections = [image]
                let synchronized = self.link != nil
                if synchronized {
                    guard let map = self.depth.connection(with:.depthData) else { return }
                    connections.append(map)
                }
                guard let apply = prepare(connections) else { return }
                self.link?.setDelegate(nil,queue:nil)
                #if !MVPASS_FACE_CHECK
                if !synchronized { self.video.setSampleBufferDelegate(nil,queue:nil) }
                #endif
                self.link = nil
                self.session.stopRunning()
                self.session.beginConfiguration()
                connections.forEach(apply)
                self.session.commitConfiguration()
                self.previous = .invalid
                self.previousDepth = .invalid
                self.flow.cameraRotated()
                self.scan?.reset("카메라를 바라봐 주세요")
                DispatchQueue.main.async {
                    self.showTargets()
                    self.captureSize = nil
                }
                if synchronized {
                    let sync = AVCaptureDataOutputSynchronizer(dataOutputs:[self.video,self.depth])
                    self.link = sync
                    sync.setDelegate(self,queue:self.worker)
                }
                #if !MVPASS_FACE_CHECK
                if !synchronized {
                    self.rgbSession?.cameraRotated()
                    self.motionSize = nil
                    self.timing = .init()
                    self.video.setSampleBufferDelegate(self,queue:self.worker)
                }
                #endif
                self.session.startRunning()
                if !self.session.isRunning { self.finish(.failure(Retry("camera"))) }
            }
            self.pendingTurn = work
            self.worker.asyncAfter(deadline:.now()+0.18,execute:work)
        }
    }

    // Keep the synchronized capture session warm. All mutable collector
    // state belongs to the same serial queue as the frame callbacks.
    func restartEnrollment() {
        worker.async { [weak self] in
            guard let self, self.running, self.scan == nil else { return }
            self.flow.restart()
            #if !MVPASS_FACE_CHECK
            self.rgbSession?.reset()
            #endif
            #if MVPASS_FACE_CHECK
            self.lastDisplay = nil
            self.runSummary = CaptureSummary()
            #endif
            self.presence = .init(started:uptime())
            self.timing = .init()
            self.update()
        }
    }

    // The preview can still be moving while no synchronized pair reaches
    // the worker. Do not leave a stale pose instruction on screen at 0%.
    private func checkDepthStream() {
        worker.asyncAfter(deadline:.now()+1.5) { [weak self] in
            guard let self, self.running, self.scan == nil else { return }
            if let deadline = self.expiresAt, epoch() >= deadline {
                self.finish(.failure(Retry("timeout")))
                return
            }
            if self.presence.unattended(at:uptime()) {
                self.finish(.failure(Retry("unattended")))
                return
            }
            if self.last == 0 || uptime()-self.last >= 1500 {
                var stalled = self.flow.status
                stalled.instruction = self.link == nil ? "카메라 신호를 기다리고 있어요" : "깊이 카메라 신호를 기다리고 있어요"
                stalled.interrupted = true
                let value = stalled
                DispatchQueue.main.async {
                    if self.callback != nil, self.status != value { self.status = value }
                }
            }
            self.checkDepthStream()
        }
    }
    #endif

    private func stopPreview() {
        #if MVPASS_FACE_TRIAL
        previewOnly = nil
        #if !MVPASS_FACE_CHECK
        if approvedCamera == .motion { video.setSampleBufferDelegate(nil,queue:nil) }
        #endif
        #endif
        link?.setDelegate(nil,queue:nil)
        link = nil
        if session.isRunning { session.stopRunning() }
    }

    #if MVPASS_FACE_TRIAL
    // The preview layer draws the live video at camera speed. Only refresh
    // rectangles here. Never run the embedder or send another attendance.
    private func trackPreview(_ collection: AVCaptureSynchronizedDataCollection) {
        guard let frame = collection.synchronizedData(for:video) as? AVCaptureSynchronizedSampleBufferData,
              !frame.sampleBufferWasDropped,
              let image = CMSampleBufferGetImageBuffer(frame.sampleBuffer) else { return }
        trackPreview(image,stamp:CMSampleBufferGetPresentationTimeStamp(frame.sampleBuffer))
    }

    private func trackPreview(_ image: CVPixelBuffer, stamp: CMTime) {
        guard var current = previewOnly, stamp.isNumeric, stamp > previous else { return }
        let elapsed = CMTimeSubtract(stamp,previous).seconds
        guard elapsed >= 0.05 else { return }
        previous = stamp
        let width = CVPixelBufferGetWidth(image), height = CVPixelBufferGetHeight(image)
        if elapsed > 0.25 || current.size != CGSize(width:width,height:height) {
            current.follow([])
        } else {
            let rectangles = VNDetectFaceRectanglesRequest()
            let handler = VNImageRequestHandler(cvPixelBuffer:image,orientation:.up)
            do {
                try handler.perform([rectangles])
                current.follow((rectangles.results ?? []).map {
                    $0.measurements(width:width,height:height)
                })
            } catch { current.follow([]) }
        }
        previewOnly = current
        let updated = current
        DispatchQueue.main.async { [weak self] in
            guard let self, self.feedback != nil else { return }
            self.feedback = updated
        }
    }
    #endif

    private func finish(_ outcome: Result<PilotCapture, Error>?, decisionSize: CGSize? = nil,
                        enrollmentFaces: [Face] = []) {
        guard running else { return }
        running = false
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        #if MVPASS_FACE_TRIAL
        pendingTurn?.cancel()
        pendingTurn = nil
        rotationObserver?.invalidate()
        rotationObserver = nil
        rotationSource = nil
        if let deviceObserver { NotificationCenter.default.removeObserver(deviceObserver) }
        deviceObserver = nil
        #endif
        engine = nil
        #if MVPASS_FACE_TRIAL
        #if MVPASS_FACE_CHECK
        let recorded = flow.status.step == .registered ? timing : nil
        #else
        let recorded = (rgbSession?.status.step ?? flow.status.step) == .registered ? timing : nil
        let motionBoxes = rgbSession?.boxes
        rgbSession = nil
        presentation = nil
        cropModel = nil
        #endif
        #if MVPASS_FACE_CHECK
        // The service tab must recheck the roster before showing success.
        let showFeedback = diagnostics && !automatic
        #else
        let showFeedback = !automatic
        #endif
        let feedback = !showFeedback ? nil : decisionSize.flatMap { size in
            #if !MVPASS_FACE_CHECK
            if let motionBoxes { return FaceFeedback(size:size,boxes:motionBoxes) }
            #endif
            let boxes = scan?.boxes ?? FaceBox.detections(enrollmentFaces,in:CGRect(origin:.zero,size:size),
                                                          subject:flow.subjectIndex,state:.rejected)
            return FaceFeedback(size:size,boxes:boxes)
        }
        previewOnly = feedback
        #if MVPASS_FACE_CHECK
        let totals = runSummary
        #endif
        #endif
        flow = CameraEnrollment()
        scan = nil
        #if MVPASS_FIELD_TEST
        let reading = field.end(at:uptime())
        field = FieldTrace()
        #endif
        #if MVPASS_FACE_TRIAL
        if feedback != nil {
            // The view stops the session on dismissal. Bound its lifetime
            // even if the result view is never mounted or the UI stalls.
            worker.asyncAfter(deadline:.now()+FaceFeedback.duration+0.15) { self.stopPreview() }
        } else { stopPreview() }
        #else
        stopPreview()
        #endif
        DispatchQueue.main.async {
            #if MVPASS_FACE_TRIAL
            self.completedTiming = recorded
            #if !MVPASS_FACE_CHECK
            self.motionPrompt = nil
            self.motionProgress = nil
            #endif
            #if MVPASS_FACE_CHECK
            self.summary = totals
            #endif
            self.showTargets()
            if self.callback != nil { self.feedback = feedback }
            #endif
            #if MVPASS_FIELD_TEST
            self.measurement = reading
            #endif
            let completion = self.callback
            self.callback = nil
            self.onClear = nil
            self.live = false
            if let outcome { completion?(outcome) }
        }
    }

    private func update(frameSize: CGSize? = nil) {
        #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
        if let motion = rgbSession {
            let feedback = motion.status, guide = motion.guide
            let progress = motion.preparation
            // Enrollment has no tracking boxes. A stationary prompt can last
            // seconds. Do not enqueue the same view for each camera frame.
            if motion.enrolling {
                if let lastGuide, lastGuide.0 == feedback && lastGuide.1 == guide && lastGuide.2 == progress {
                    return
                }
                lastGuide = (feedback,guide,progress)
            }
            let overlay = frameSize.flatMap { size -> FaceOverlay? in
                guard !automatic, !motion.enrolling, !motion.boxes.isEmpty else { return nil }
                return FaceOverlay(size:size,boxes:motion.boxes)
            }
            DispatchQueue.main.async {
                guard self.callback != nil else { return }
                if self.guide != guide { self.guide = guide }
                if self.motionProgress != progress { self.motionProgress = progress }
                if self.status != feedback {
                    self.status = feedback
                    self.motionPrompt?(feedback.instruction)
                }
                self.showTargets(overlay)
            }
            return
        }
        #endif
        #if BEFORE
        let value = scan?.status ?? flow.status
        #else
        var value = scan?.status ?? flow.status
        if scan == nil {
            switch detail {
            case .primary: break
            case .recovered:
                if value.captureCheck == nil { value.captureCheck = "원본 재정렬" }
            case .unresolved: value.captureCheck = "재검출 보류"
            case .conflict: value.captureCheck = "얼굴 위치 충돌"
            }
        }
        #endif
        #if MVPASS_FACE_TRIAL
        let guide = flow.guide
        let overlay = frameSize.flatMap { size -> FaceOverlay? in
            guard !automatic, let boxes = scan?.boxes, !boxes.isEmpty else { return nil }
            return FaceOverlay(size:size,boxes:boxes)
        }
        #endif
        #if MVPASS_FACE_CHECK
        let report = diagnostics ? currentReading() : nil
        let totals = runSummary
        #endif
        DispatchQueue.main.async {
            guard self.callback != nil else { return }
            #if MVPASS_FACE_CHECK
            if let report {
                self.reading = report
                self.summary = totals
            }
            #endif
            #if MVPASS_FACE_TRIAL
            if self.guide != guide { self.guide = guide }
            self.showTargets(overlay)
            #endif
            if self.status != value { self.status = value }
        }
    }

    #if MVPASS_FACE_CHECK
    private func currentReading() -> CaptureReading? {
        let now = uptime()
        // Limit diagnostics refresh independently from capture and matching.
        var snapshot = scan?.reading ?? flow.reading
        if let lastDisplay, now - lastDisplay < 140, snapshot.score == nil { return nil }
        lastDisplay = now
        snapshot.fps = processedFPS
        return snapshot
    }
    #endif

    private func analyze(_ image: CVPixelBuffer, _ body: ([Face],RgbFrame) throws -> Void) throws {
        #if BEFORE
        try withTrialFrame(image,enrollment:scan == nil,body)
        #else
        try withTrialFrame(image,enrollment:scan == nil,detail:{ self.detail = $0 },body)
        #endif
    }

    func dataOutputSynchronizer(_ synchronizer: AVCaptureDataOutputSynchronizer,
                                didOutput collection: AVCaptureSynchronizedDataCollection) {
        guard synchronizer === link else { return }
        #if MVPASS_FACE_TRIAL
        if previewOnly != nil {
            trackPreview(collection)
            return
        }
        #endif
        let now = uptime()
        #if MVPASS_FIELD_TEST
        if running && scan != nil {
            if let frame = collection.synchronizedData(for:video) as? AVCaptureSynchronizedSampleBufferData {
                field.video(frame.timestamp.seconds,dropped:frame.sampleBufferWasDropped)
            }
            if let map = collection.synchronizedData(for:depth) as? AVCaptureSynchronizedDepthData {
                field.depth(map.timestamp.seconds,dropped:map.depthDataWasDropped)
            }
        }
        #endif
        #if BEFORE || MVPASS_SMALL_BASELINE
        let interval: Int64 = idle ? 180 : 90
        guard now-last >= interval else { return }
        #endif
        guard running, let engine, scan != nil || flow.wantsFrame(now) else { return }
        if let expiresAt, epoch() >= expiresAt { finish(.failure(Retry("timeout"))); return }
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious && thermal != .critical else { finish(.failure(Retry("heat"))); return }
        guard let videoFrame = collection.synchronizedData(for:video) as? AVCaptureSynchronizedSampleBufferData,
              !videoFrame.sampleBufferWasDropped, let image = CMSampleBufferGetImageBuffer(videoFrame.sampleBuffer),
              let map = collection.synchronizedData(for:depth) as? AVCaptureSynchronizedDepthData,
              !map.depthDataWasDropped else { return }
        let stamp = CMSampleBufferGetPresentationTimeStamp(videoFrame.sampleBuffer)
        guard stamp.isNumeric, map.timestamp.isNumeric,
              abs(CMTimeSubtract(stamp,map.timestamp).seconds) <= 1.0/30.0,
              !previous.isValid || stamp > previous,
              !previousDepth.isValid || map.timestamp > previousDepth else { return }
        let captured = CMTimeConvertScale(stamp,timescale:1000,method:.roundTowardZero).value
        #if !BEFORE && !MVPASS_SMALL_BASELINE
        // Schedule from capture time on both paths. If inference took
        // longer on one frame, queue delivery times can appear too close
        // together even when the sensor observations are independent.
        if previous.isValid {
            let elapsed = CMTimeConvertScale(CMTimeSubtract(stamp,previous),timescale:1000,method:.roundTowardZero).value
            if let scan {
                guard idle ? elapsed >= 180 : scan.shouldProcess(elapsed:elapsed,captured:captured) else { return }
            } else if elapsed < 30 { return }
        }
        #endif
        if !previous.isValid {
            #if MVPASS_FACE_CHECK
            sampleStart = now
            frameCount = 0
            processedFPS = nil
            #endif
            // Report the buffers that actually arrived, after device rotation.
            let size = CGSize(width:CVPixelBufferGetWidth(image),height:CVPixelBufferGetHeight(image))
            DispatchQueue.main.async { if self.callback != nil { self.captureSize = size } }
        }
        #if MVPASS_FACE_CHECK
        if let start = sampleStart, now > start {
            frameCount += 1
            if now - start >= 750 {
                processedFPS = Double(frameCount) * 1000 / Double(now - start)
                frameCount = 0
                sampleStart = now
            }
        }
        #endif
        previous = stamp
        previousDepth = map.timestamp
        last = now
        let decisionSize = CGSize(width:CVPixelBufferGetWidth(image),height:CVPixelBufferGetHeight(image))
        var enrollmentFaces: [Face] = []
        do {
            var result: LocalMatch?
            try analyze(image) { faces, rgb in
                // Keep full speed when tracking. On an empty welcome screen
                // avoid repeated full-resolution Vision work between visitors.
                idle = automatic && faces.isEmpty
                if clearScene != nil {
                    if clearScene?.observe(faces:faces.count,at:captured) == true {
                        clearScene = nil
                        DispatchQueue.main.async {
                            self.onClear?()
                            self.onClear = nil
                        }
                    }
                    return
                }
                try withDepthSurface(map.depthData) { surface in
                    if scan != nil {
                        #if MVPASS_FIELD_TEST
                        field.observe(faces,frame:rgb,surface:surface,now:now)
                        result = try scan?.frame(faces,rgb:rgb,surface:surface,now:captured) { input in
                            let vector = try engine.extract(input)
                            field.add(vector,at:now)
                            return vector
                        }
                        #if !BEFORE
                        field.checks(detail,depth:scan?.depthCheck)
                        #endif
                        field.complete(result,scan:scan,at:uptime())
                        #else
                        result = try scan?.frame(faces,rgb:rgb,surface:surface,now:captured,extract:engine.extract)
                        #endif
                    } else {
                        #if BEFORE || MVPASS_SMALL_BASELINE
                        try flow.frame(faces,rgb:rgb,surface:surface,now:now,extract:engine.extract)
                        #else
                        enrollmentFaces = faces
                        try flow.frame(faces,rgb:rgb,surface:surface,now:captured,extract:engine.extract)
                        #if MVPASS_FACE_TRIAL
                        let focused = flow.hasSubject ? 1 : 0
                        presence.observe(faces:focused,at:now)
                        timing.observe(faces:focused,at:now)
                        timing.progress(ready:flow.guide.ready,complete:flow.status.step == .registered,at:uptime())
                        #endif
                        #endif
                    }
                    #if MVPASS_FACE_TRIAL && !BEFORE && !MVPASS_SMALL_BASELINE
                    let ambiguous = faces.count > 1 && (scan.map { $0.issue == "multiple" } ?? !flow.hasSubject)
                    if crowdNotice.observe(ambiguous:ambiguous,now:captured) {
                        DispatchQueue.main.async {
                            if self.callback != nil, self.live { FaceSound.crowd.play() }
                        }
                    }
                    #endif
                }
            }
            #if MVPASS_FACE_CHECK
            if diagnostics { runSummary.observe(scan?.reading ?? flow.reading) }
            #endif
            if let expiresAt, epoch() >= expiresAt { finish(.failure(Retry("timeout"))); return }
            if let result {
                if result.reason == .match, let index = result.index {
                    finish(.success(.matched(index)),decisionSize:decisionSize)
                } else {
                    let reason = result.reason == .ambiguous ? "ambiguous" : "unknown"
                    finish(.failure(Retry(reason)),decisionSize:decisionSize)
                }
            } else if flow.status.step == .registered {
                update()
                finish(.success(.enrollment(flow.samples)))
            } else { update(frameSize:decisionSize) }
        } catch let problem as Retry where ["enrolled","similar","inconsistent"].contains(problem.reason) {
            finish(.failure(problem),decisionSize:decisionSize,enrollmentFaces:enrollmentFaces)
        } catch { finish(.failure(error)) }
    }
}

#if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
extension PilotCamera: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        guard approvedCamera == .motion, output === video, link == nil,
              connection === video.connection(with:.video), CMSampleBufferDataIsReady(buffer),
              let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        let stamp = CMSampleBufferGetPresentationTimeStamp(buffer)
        guard stamp.isNumeric else { return }
        if previewOnly != nil {
            trackPreview(image,stamp:stamp)
            return
        }
        guard running, let engine, rgbSession != nil else { return }
        guard let size = RGBStream.deliveredSize(image) else { finish(.failure(Retry("camera"))); return }
        guard let presentation else { finish(.failure(Retry("model"))); return }
        if let expiresAt, epoch() >= expiresAt { finish(.failure(Retry("timeout"))); return }
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious && thermal != .critical else { finish(.failure(Retry("heat"))); return }
        // A stream change requires fresh live evidence even on the same device.
        if size != motionSize {
            motionPacer = RGBFramePacer()
            if motionSize != nil {
                rgbSession?.cameraRotated()
                timing = .init()
                previous = .invalid
            }
            motionSize = size
            DispatchQueue.main.async { if self.callback != nil { self.captureSize = size } }
        }
        if previous.isValid {
            let delta = CMTimeSubtract(stamp,previous).seconds
            let gap = motionPacer.gap(automatic:automatic,conserving:
                thermal == .fair || ProcessInfo.processInfo.isLowPowerModeEnabled)
            guard delta*1000 >= Double(gap) else { return }
        }
        previous = stamp
        let captured = CMTimeConvertScale(stamp,timescale:1000,method:.roundTowardZero).value
        let now = uptime()
        last = now
        var result: LocalMatch?
        do {
            try withTrialFrame(image,enrollment:scan == nil,motionCheck:true) { faces, rgb in
                let count = faces.count
                defer { motionPacer.observe(milliseconds:uptime()-now,faces:count) }
                if clearScene != nil {
                    if clearScene?.observe(faces:faces.count,at:captured) == true {
                        clearScene = nil
                        DispatchQueue.main.async {
                            self.onClear?()
                            self.onClear = nil
                        }
                    }
                    return
                }
                result = try rgbSession?.frame(faces,rgb:rgb,now:captured,
                                               assess:presentation.score,assessCrop:cropModel?.score,extract:engine.extract)
                guard let current = rgbSession else { return }
                if current.enrolling {
                    let count = current.subjectIndex == nil ? 0 : 1
                    presence.observe(faces:count,at:now)
                    timing.observe(faces:count,at:now)
                    timing.progress(ready:current.guide.ready,complete:current.status.step == .registered,at:uptime())
                }
                if crowdNotice.observe(ambiguous:faces.count > 1 && current.subjectIndex == nil,now:captured) {
                    DispatchQueue.main.async {
                        if self.callback != nil, self.live { FaceSound.crowd.play() }
                    }
                }
            }
            if let expiresAt, epoch() >= expiresAt { finish(.failure(Retry("timeout"))); return }
            if let result {
                if result.reason == .match, let index = result.index {
                    finish(.success(.matched(index)),decisionSize:size)
                } else {
                    let reason = result.reason == .ambiguous ? "ambiguous" : "unknown"
                    finish(.failure(Retry(reason)),decisionSize:size)
                }
            } else if let current = rgbSession, current.status.step == .registered {
                update()
                finish(.success(.enrollment(current.samples)))
            } else if clearScene == nil { update(frameSize:size) }
        } catch let issue as Retry where ["enrolled","similar","inconsistent","presentation"].contains(issue.reason) {
            finish(.failure(issue),decisionSize:size)
        } catch { finish(.failure(error)) }
    }
}
#endif
