import Foundation

// This type is linked only into the manually started field measurement app.
// No camera buffers or vectors are serializable. Timestamps are elapsed ms.
struct FieldLens: Encodable {
    var videoFPS, depthFPS, analysisFPS: Double?
    var facePixels, eyePixels, depthEyePixels: Double?
    var maxFacePixels, decisionMaxFacePixels: Double?
    var videoDrops, depthDrops: Int?
    var checks: FieldChecks?
}

// Aggregate counts only. A missing record means the version did not measure
// these stages, not that it saw zero holds.
struct FieldChecks: Encodable {
    var recovered = 0, unresolved = 0, conflicts = 0
    var depthSmall = 0, depthSparse = 0, depthFlat = 0, depthFormat = 0
    var depthWaiting = 0, depthUncertain = 0, depthReady = 0
}

// Measure each delivered stream separately, before the recognition throttle.
// Do not count duplicated timestamps or confuse requested FPS with actual FPS.
private struct Frequency {
    private var start: Double?
    private var end: Double?
    private var intervals = 0

    mutating func tick(_ seconds: Double) {
        guard seconds.isFinite, end.map({ $0 < seconds }) ?? true else { return }
        if start == nil { start = seconds }
        else { intervals += 1 }
        end = seconds
    }

    var fps: Double? {
        guard intervals >= 2, let start, let end, end-start >= 0.15 else { return nil }
        return (Double(intervals)*10/(end-start)).rounded()/10
    }
}

struct FieldReading {
    var frames = 0
    var maximumFaces = 0
    var validFrames = 0
    var firstFaceMS: Int64?
    var firstUsableMS: Int64?
    var decisionMS: Int64?
    var elapsedMS: Int64?
    var cause = "absent"
    var videoWidth = 0
    var videoHeight = 0
    var depthWidth = 0
    var depthHeight = 0
    var observedCM: Int?
    var scoreBins: [Int] = []
    var capture = FieldLens()
}

struct FieldTrace {
    var started: Int64?
    private var firstUsable: Int64?
    private var observed: [Float] = []
    private var reading = FieldReading()
    private var vectors: [Vector] = []
    private var finished: Int64?
    private var videoClock = Frequency()
    private var depthClock = Frequency()
    private var analyzed = Frequency()
    private var widths: [Double] = []
    private var currentWidth: Double?
    private var invalidWidth = false
    private var probeWidths: [Double?] = []
    private var eyes: [Double] = []
    private var depthEyes: [Double] = []

    mutating func video(_ seconds: Double, dropped: Bool) {
        reading.capture.videoDrops = (reading.capture.videoDrops ?? 0) + (dropped ? 1 : 0)
        if !dropped { videoClock.tick(seconds) }
    }

    mutating func depth(_ seconds: Double, dropped: Bool) {
        reading.capture.depthDrops = (reading.capture.depthDrops ?? 0) + (dropped ? 1 : 0)
        if !dropped { depthClock.tick(seconds) }
    }

    mutating func observe(_ faces: [Face],frame: RgbFrame,surface: DepthSurface?,now: Int64) {
        guard let started else { return }
        analyzed.tick(Double(now)/1000)
        reading.frames += 1
        currentWidth = nil
        reading.maximumFaces = max(reading.maximumFaces,faces.count)
        reading.videoWidth = frame.width
        reading.videoHeight = frame.height
        if !faces.isEmpty && reading.firstFaceMS == nil { reading.firstFaceMS = max(0,now-started) }
        if faces.count == 1, frame.width > 0, frame.height > 0 {
            let face = faces[0]
            if face.width > 0, face.width <= Double(frame.width) {
                widths.append(face.width)
                currentWidth = face.width
            } else {
                invalidWidth = true
            }
            if face.marks.count == 5 {
                let a = face.marks[0], b = face.marks[1]
                let dx = b.x-a.x, dy = b.y-a.y
                let span = hypot(dx,dy)
                if span > 0, span <= Double(frame.width) {
                    eyes.append(span)
                    if let surface, surface.width > 0, surface.height > 0 {
                        depthEyes.append(hypot(dx*Double(surface.width)/Double(frame.width),
                                               dy*Double(surface.height)/Double(frame.height)))
                    }
                }
            }
        }
        guard let d = surface else { return }
        reading.depthWidth = d.width
        reading.depthHeight = d.height
        guard faces.count == 1, faces[0].marks.count == 5, frame.width > 0, frame.height > 0 else { return }
        let p = faces[0].marks[2]
        let x = (p.x*Double(d.width)/Double(frame.width)).rounded()
        let y = (p.y*Double(d.height)/Double(frame.height)).rounded()
        guard x >= 0, y >= 0, x < Double(d.width), y < Double(d.height) else { return }
        let index = Int(y)*d.stride+Int(x)
        guard d.pixels.indices.contains(index), (0.1...4).contains(d.pixels[index]) else { return }
        observed.append(d.pixels[index])
    }

    #if !BEFORE
    mutating func checks(_ detail: DetailOutcome, depth: DepthEvidence?) {
        var values = reading.capture.checks ?? FieldChecks()
        switch detail {
        case .primary: break
        case .recovered: values.recovered += 1
        case .unresolved: values.unresolved += 1
        case .conflict: values.conflicts += 1
        }
        switch depth {
        case .none: break
        case .tooSmall: values.depthSmall += 1
        case .sparse: values.depthSparse += 1
        case .flat: values.depthFlat += 1
        case .format: values.depthFormat += 1
        case .subtle: values.depthWaiting += 1
        case .uncertain: values.depthUncertain += 1
        case .relief: values.depthReady += 1
        }
        reading.capture.checks = values
    }
    #endif

    mutating func add(_ sample: Vector, at time: Int64) {
        if firstUsable == nil { firstUsable = time }
        reading.validFrames += 1
        if vectors.count == 3 {
            vectors.removeFirst()
            probeWidths.removeFirst()
        }
        probeWidths.append(currentWidth)
        currentWidth = nil
        vectors.append(sample)
    }

    mutating func complete(_ match: LocalMatch?, scan: AttendanceScan?, at now: Int64) {
        guard let match, let scan else {
            if let code = scan?.issue { reading.cause = code }
            return
        }
        finished = now
        reading.cause = String(describing:match.reason)
        // This diagnostic runs after the timed decision. Each pair has one
        // score: minimum over three probes of the median across actual views.
        // Preserve all tie groups when building the ROC. It is not the 1:N gate.
        guard vectors.count == 3 else { return }
        for reference in scan.gallery where !reference.isEmpty {
            let scores = vectors.map { sample -> Double in
                let keys = reference.map { sample.similarity($0) }.sorted()
                return keys[keys.count/2]
            }
            if let score = scores.min() {
                reading.scoreBins.append(Int((score*1000).rounded(.down)))
            }
        }
        vectors.removeAll()
    }

    mutating func end(at time: Int64) -> FieldReading {
        if let started {
            reading.elapsedMS = max(0,(finished ?? time)-started)
            if let firstUsable {
                reading.firstUsableMS = max(0,firstUsable-started)
                // A timeout is still a failed attempt, but not a completed
                // identity comparison or a sample of inference latency.
                if let finished { reading.decisionMS = max(0,finished-firstUsable) }
            }
        }
        if !observed.isEmpty { reading.observedCM = Int((observed.sorted()[observed.count/2]*100).rounded()) }
        func median(_ values: [Double]) -> Double? {
            guard !values.isEmpty else { return nil }
            let sorted = values.sorted()
            let middle = (sorted[(sorted.count-1)/2]+sorted[sorted.count/2])/2
            return (middle*10).rounded()/10
        }
        reading.capture.videoFPS = videoClock.fps
        reading.capture.depthFPS = depthClock.fps
        reading.capture.analysisFPS = analyzed.fps
        reading.capture.facePixels = median(widths)
        // Round the upper bound outwards. 93.01 must not enter a <= 93 px group.
        if reading.maximumFaces == 1, !invalidWidth, let widest = widths.max() {
            reading.capture.maxFacePixels = ceil(widest*10)/10
            let final = probeWidths.compactMap { $0 }
            if finished != nil, final.count == 3, let peak = final.max() {
                reading.capture.decisionMaxFacePixels = ceil(peak*10)/10
            }
        }
        reading.capture.eyePixels = median(eyes)
        reading.capture.depthEyePixels = median(depthEyes)
        return reading
    }
}

struct FieldCondition: Codable, Equatable {
    var distance = 100
    var pose = "front"
    var light = "normal"
    var truth = "known"
    var subject = 1
}

struct FieldRow: Encodable {
    let test: FieldCondition
    let gallery: Int
    let result: String
    let detected, multiple: Bool
    let frames, probes: Int
    let firstFaceMS, firstUsableMS, decisionMS, elapsedMS: Int64?
    let observedCM: Int?
    let resolution: [Int]
    let cause: String
    let capture: FieldLens
}

struct FieldReport: Encodable {
    let variant: String
    #if MVPASS_SMALL_SEQUENCE
    let comparison = "five-view-small-v1"
    #endif
    private(set) var rows: [FieldRow] = []
    private(set) var genuine: [Int:Int] = [:]
    private(set) var impostor: [Int:Int] = [:]

    init(variant: String) { self.variant = variant }

    mutating func append(_ test: FieldCondition, gallery: Int, reading r: FieldReading,
                         winner: Int?, failure: String?) {
        let known = test.truth == "known"
        let result = winner.map { known && $0+1 == test.subject ? "correct" : "wrong" } ?? "reject"
        let timed = r.elapsedMS != nil && r.frames > 0
        let cause = timed && (failure == "timeout" || failure == nil || failure == "unknown" ||
                              failure == "ambiguous") ? r.cause : failure ?? "camera"
        rows.append(.init(test:test,gallery:gallery,result:result,detected:r.maximumFaces > 0,
                          multiple:r.maximumFaces > 1,frames:r.frames,probes:r.validFrames,
                          firstFaceMS:r.firstFaceMS,firstUsableMS:r.firstUsableMS,
                          decisionMS:r.decisionMS,elapsedMS:r.elapsedMS,
                          observedCM:r.observedCM,resolution:[r.videoWidth,r.videoHeight,r.depthWidth,r.depthHeight],
                          cause:cause,capture:r.capture))
        guard (known || test.truth == "unknown"), r.scoreBins.count == gallery else { return }
        for (index,bin) in r.scoreBins.enumerated() {
            if known && index+1 == test.subject { genuine[bin,default:0] += 1 }
            else { impostor[bin,default:0] += 1 }
        }
    }
}

#if BEFORE && MVPASS_FIELD_TEST
import AVFoundation

// Older source trees have no separate continuous-pose enrollment request.
func withTrialFrame(_ image: CVPixelBuffer, enrollment: Bool,
                     _ body: ([Face],RgbFrame) throws -> Void) throws {
    try withVisionFrame(image,retryMirrored:true,body)
}
#endif
