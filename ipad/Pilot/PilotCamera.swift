import AVFoundation
import SwiftUI

enum PilotCapture {
    case enrollment([Vector])
    case matched(Int)
}

/// A new session is created only after an explicit tap. The receiver never
/// hands frames or scores to Station, just a local index or enrollment vectors.
final class PilotCamera: NSObject, ObservableObject, AVCaptureDataOutputSynchronizerDelegate {
    @Published private(set) var status = TrialStatus()
    @Published private(set) var live = false
    @Published private(set) var captureSize: CGSize?
    let session = AVCaptureSession()
    private let worker = DispatchQueue(label:"studio.efface.pilot.camera",qos:.userInitiated)
    private let video = AVCaptureVideoDataOutput()
    private let depth = AVCaptureDepthDataOutput()
    private var link: AVCaptureDataOutputSynchronizer?
    private var engine: Embedder?
    private var flow = TrialFlow()
    private var scan: AttendanceScan?
    private var last: Int64 = 0
    private var previous = CMTime.invalid
    private var previousDepth = CMTime.invalid
    private var started = false
    private var running = false
    private var callback: ((Result<PilotCapture,Error>) -> Void)?
    private var observer: NSObjectProtocol?

    func start(templates: [[Vector]]?, completion: @escaping (Result<PilotCapture,Error>) -> Void) {
        guard !started else { return }
        started = true
        callback = completion
        worker.async { [weak self] in
            guard let self else { return }
            self.running = true
            do {
                if let templates { self.scan = AttendanceScan(gallery:templates) }
                self.engine = try Embedder()
                let sync = try trialSynchronizer(session:self.session,video:self.video,depth:self.depth)
                sync.setDelegate(self,queue:self.worker)
                self.link = sync
                self.observer = NotificationCenter.default.addObserver(
                    forName:AVCaptureSession.runtimeErrorNotification,object:self.session,queue:nil
                ) { [weak self] _ in
                    self?.worker.async { [weak self] in self?.finish(.failure(Retry("camera"))) }
                }
                self.session.startRunning()
                guard self.session.isRunning else { throw Retry("camera") }
                let initial = self.scan?.status ?? self.flow.status
                DispatchQueue.main.async {
                    guard self.callback != nil else { return }
                    self.status = initial
                    self.live = true
                }
                self.worker.asyncAfter(deadline:.now() + (templates == nil ? 90 : 30)) { [weak self] in
                    self?.finish(.failure(Retry("timeout")))
                }
            } catch { self.finish(.failure(error)) }
        }
    }

    func frontOnly() {
        worker.async {
            guard self.running, self.scan == nil else { return }
            self.flow.useFrontOnly()
            self.update()
        }
    }

    func cancel() {
        callback = nil
        live = false
        worker.async { self.finish(nil) }
    }

    private func finish(_ outcome: Result<PilotCapture, Error>?) {
        guard running else { return }
        running = false
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        link?.setDelegate(nil,queue:nil)
        link = nil
        engine = nil
        flow = TrialFlow()
        scan = nil
        if session.isRunning { session.stopRunning() }
        DispatchQueue.main.async {
            let completion = self.callback
            self.callback = nil
            self.live = false
            if let outcome { completion?(outcome) }
        }
    }

    private func update() {
        let value = scan?.status ?? flow.status
        DispatchQueue.main.async {
            if self.callback != nil && self.status != value { self.status = value }
        }
    }

    func dataOutputSynchronizer(_ synchronizer: AVCaptureDataOutputSynchronizer,
                                didOutput collection: AVCaptureSynchronizedDataCollection) {
        let now = uptime()
        guard running, let engine, now-last >= 90, scan != nil || flow.wantsFrame(now) else { return }
        let thermal = ProcessInfo.processInfo.thermalState
        guard thermal != .serious && thermal != .critical else { finish(.failure(Retry("heat"))); return }
        guard let videoFrame = collection.synchronizedData(for:video) as? AVCaptureSynchronizedSampleBufferData,
              !videoFrame.sampleBufferWasDropped, let image = CMSampleBufferGetImageBuffer(videoFrame.sampleBuffer),
              let map = collection.synchronizedData(for:depth) as? AVCaptureSynchronizedDepthData,
              !map.depthDataWasDropped else { return }
        let stamp = CMSampleBufferGetPresentationTimeStamp(videoFrame.sampleBuffer)
        guard stamp.isNumeric, map.timestamp.isNumeric,
              !previous.isValid || stamp > previous,
              !previousDepth.isValid || map.timestamp > previousDepth else { return }
        if !previous.isValid {
            // Report the buffers that actually arrived, after device rotation.
            let size = CGSize(width:CVPixelBufferGetWidth(image),height:CVPixelBufferGetHeight(image))
            DispatchQueue.main.async { if self.callback != nil { self.captureSize = size } }
        }
        previous = stamp
        previousDepth = map.timestamp
        last = now
        let captured = CMTimeConvertScale(stamp,timescale:1000,method:.roundTowardZero).value
        do {
            var result: LocalMatch?
            try withVisionFrame(image,retryMirrored: true) { faces, rgb in
                try withDepthSurface(map.depthData) { surface in
                    if scan != nil {
                        result = try scan?.frame(faces,rgb:rgb,surface:surface,now:captured,extract:engine.extract)
                    } else {
                        try flow.frame(faces,rgb:rgb,surface:surface,now:now,extract:engine.extract)
                    }
                }
            }
            if let result {
                if result.reason == .match, let index = result.index { finish(.success(.matched(index))) }
                else { finish(.failure(Retry(result.reason == .ambiguous ? "ambiguous" : "unknown"))) }
            } else if flow.status.step == .registered {
                finish(.success(.enrollment(flow.samples)))
            } else { update() }
        } catch { finish(.failure(error)) }
    }
}
