import Foundation

/// Independent time history for one clip in one sensor mode. Only successful
/// engine output is eligible for insertion in a capture gallery.
struct HeadSession {
    let channel: Observation
    let enrolling: Bool
    private var rgbFlow: RGBSession
    private var capture: CircularEnrollment
    private var scan: AttendanceScan
    private(set) var samples: [Vector] = []
    private(set) var result: LocalMatch?
    private(set) var status = "unfinished"
    #if MVPASS_NEUTRAL_CADENCE
        private var cadence = NeutralCadence()
    #endif
    #if MVPASS_OMIT_UNUSED_VIEWS
        private let isolated: Bool
    #endif
    #if MVPASS_PAIRED_REPLAY
        let proof = CaptureProof()
        private let confirmation: [PairedTemplate]
    #endif

    init(_ mode: Observation, enrolling: Bool, roster: Roster) {
        channel = mode
        self.enrolling = enrolling
        rgbFlow = RGBSession(enrolling: enrolling, gallery: roster.views)
        capture = CircularEnrollment(gallery: roster.views)
        scan = AttendanceScan(gallery: roster.views)
        #if MVPASS_PAIRED_REPLAY
            confirmation = roster.confirmation
        #endif
        #if MVPASS_OMIT_UNUSED_VIEWS
            isolated = roster.views.isEmpty && roster.ids.isEmpty && roster.confirmation.isEmpty
        #endif
    }

    var directionCounts: [Int] {
        let progress = channel == .rgb ? rgbFlow.guide : capture.guide
        return [progress.front] + RotationGuide.turns.map { progress.counts[$0] ?? 0 }
    }

    mutating func observe(_ frame: Exposure, source: String, sampler: Sampler) throws {
        let image = try sampler.decoder.decode(frame)
        let grid = channel == .rgb ? [] : try channel.load(frame)
        let now = frame.ms + 1000
        let started = DispatchTime.now().uptimeNanoseconds
        var count = 0
        #if MVPASS_NATIVE_VETO
            var unfiltered: DepthEvidence?
        #endif
        #if MVPASS_NEUTRAL_CADENCE
            var retained = true
        #endif
        do {
            #if MVPASS_PAIRED_REPLAY
                // Use the tip shared by Vision's median line and nasal ridge
                // in both channels. A low point on the nose contour can track
                // the lip instead when the head dips. Depth is still required.
                let useRidge = true
            #else
                let useRidge = channel == .rgb
            #endif
            try withTrialFrame(image, enrollment: enrolling, motionCheck: useRidge) { faces, rgb in
                count = faces.count
                #if MVPASS_PAIRED_REPLAY
                    let record = proof
                    let eligible =
                        channel != .rgb || !rgbFlow.checkingPresence
                        || rgbFlow.challenge?.measuredTurn == true
                    func extract(_ pixels: [Float]) throws -> Vector {
                        guard eligible else { return try sampler.embedder.extract(pixels) }
                        return try record.extract(pixels, faces: faces, model: sampler.embedder)
                    }
                #else
                    let extract = sampler.embedder.extract
                #endif
                if channel == .rgb {
                    result = try rgbFlow.frame(
                        faces, rgb: rgb, now: now, assess: sampler.pad.score,
                        extract: extract)
                    if rgbFlow.status.step == .registered { samples = rgbFlow.samples }
                } else {
                    #if MVPASS_NATIVE_VETO
                        // Read the native pixels with the side-view rule
                        // from CircularEnrollment or AttendanceScan. Only
                        // a label is written to the trace.
                        if faces.count == 1, let face = faces.first, let pose = try? TrialPose(face) {
                            try withVirtualSurface(grid) { surface in
                                unfiltered = surface.captureEvidence(
                                    face, rgb: rgb, sideView: abs(pose.offset) >= (enrolling ? 0.11 : 0.055))
                            }
                        }
                    #endif
                    #if MVPASS_SURFACE_REPLAY
                        #if MVPASS_ENROLLMENT_SURFACE
                            let surfaceGrid =
                                enrolling
                                ? NativeSurface.registration(grid, faces: faces, rgb: rgb)
                                : NativeSurface.conditioned(
                                    grid, faces: faces, rgbWidth: rgb.width, rgbHeight: rgb.height)
                        #elseif MVPASS_NATIVE_VETO
                            // The comparison arm changes only the scan. Keep
                            // the native registration and motion challenge.
                            let surfaceGrid: [Float]
                            switch unfiltered {
                            case .relief, .subtle, .uncertain:
                                surfaceGrid =
                                    enrolling
                                    ? grid
                                    : NativeSurface.conditioned(
                                        grid, faces: faces, rgbWidth: rgb.width, rgbHeight: rgb.height)
                            case .flat, .sparse, .tooSmall, .format, nil:
                                surfaceGrid = grid
                            }
                        #else
                            let surfaceGrid =
                                enrolling
                                ? grid
                                : NativeSurface.conditioned(
                                    grid, faces: faces, rgbWidth: rgb.width, rgbHeight: rgb.height)
                        #endif
                    #else
                        let surfaceGrid = grid
                    #endif
                    try withVirtualSurface(surfaceGrid) { surface in
                        if enrolling {
                            #if MVPASS_NEUTRAL_CADENCE
                                #if MVPASS_OMIT_UNUSED_VIEWS
                                    let allowDirectOnly = isolated && faces.count == 1
                                #endif
                                retained = try cadence.advance(
                                    &capture, faces: faces, rgb: rgb, surface: surface, now: now
                                ) { pixels, waiting in
                                    #if MVPASS_OMIT_UNUSED_VIEWS
                                        // This exposure was excluded before extraction. Run the
                                        // original identity checks but build no discarded views.
                                        if waiting && allowDirectOnly {
                                            return try sampler.embedder.extract(pixels)
                                        }
                                    #endif
                                    return try extract(pixels)
                                }
                            #else
                                try capture.frame(
                                    faces, rgb: rgb, surface: surface, now: now,
                                    extract: extract)
                            #endif
                            if capture.status.step == .registered { samples = capture.samples }
                        } else {
                            result = try scan.frame(
                                faces, rgb: rgb, surface: surface, now: now,
                                extract: extract)
                        }
                    }
                }
            }
            #if MVPASS_PAIRED_REPLAY
                let progress = channel == .rgb ? rgbFlow.status : scan.status
                // The original session only increments its vote count on
                // accepted frames, even if it extracts extra RGB vectors.
                let votes = progress.holding ? [33: 1, 66: 2][progress.percent] ?? 0 : 0
                let verified = channel != .rgb || !rgbFlow.checkingPresence
                #if MVPASS_NEUTRAL_CADENCE
                    let acceptProof = verified && retained
                #else
                    let acceptProof = verified
                #endif
                proof.finishFrame(
                    at: now, enrolling: enrolling, verified: acceptProof,
                    accepted: result == nil ? votes : 3)
                if let verdict = result { result = proof.review(verdict, gallery: confirmation) }
            #endif
            if let result { status = String(describing: result.reason) }
            if !samples.isEmpty { status = "registered" }
        } catch let issue as Retry {
            guard ["enrolled", "similar", "inconsistent", "presentation"].contains(issue.reason) else {
                throw issue
            }
            status = issue.reason
            #if MVPASS_PAIRED_REPLAY
                if status == "enrolled" {
                    proof.finishFrame(
                        at: now, enrolling: enrolling,
                        verified: channel != .rgb || !rgbFlow.checkingPresence, accepted: 0)
                    if !proof.hasDuplicateEvidence(confirmation) { status = "similar" }
                }
            #endif
        }
        let elapsed = Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6
        let color = channel == .rgb
        let guide = color ? rgbFlow.guide : capture.guide
        let hint =
            color
            ? rgbFlow.status.instruction : (enrolling ? capture.status.instruction : scan.status.instruction)
        let front = color ? rgbFlow.preparation?.percent ?? guide.frontPercent : guide.frontPercent
        let check =
            color
            ? (rgbFlow.challenge != nil ? "prompt" : "-")
            : (enrolling
                ? capture.status.captureCheck ?? "-" : scan.depthCheck.map { String(describing: $0) } ?? "-")
        #if MVPASS_NEUTRAL_CADENCE
            let detail = retained ? check : "neutral-window"
        #elseif MVPASS_NATIVE_VETO
            let detail = check + "|raw=" + (unfiltered.map { String(describing: $0) } ?? "missing")
        #else
            let detail = check
        #endif
        evidence(
            "T", frame.dataset, frame.key, channel.rawValue, source, frame.ms, count,
            enrolling ? front : -1, enrolling ? guide.percent : -1, detail, hint, decimal(elapsed))
    }
}
