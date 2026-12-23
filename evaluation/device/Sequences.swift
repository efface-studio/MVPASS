#if MVPASS_SEQUENCE_BENCH
import AVFoundation

// Isolated synthetic workload. No device, attendance or enrollment interfaces.
// The surface is fixed by the source fixture's coordinates *before* playback.
// It cannot use the detector's output on the test frames to correct itself.
private let mapWidth = SyntheticFrame.width / 3
private let mapHeight = SyntheticFrame.height / 3

private struct Rendered {
    let image: CVPixelBuffer
    let map: [Float]
}

private func render(_ photo: CGImage, _ source: Face, size: Int, position: Int,
                    mirrored: Bool, shift: Double, control: String) throws -> Rendered {
    let video = try image(photo,source,size,position,mirrored:mirrored,shift:shift)
    guard source.marks.count == 5 else { throw Retry("fixture") }
    let a = source.marks[0], b = source.marks[1], nose = source.marks[2]
    let k = Double(size)/source.width
    let x = (nose.x-source.center.x)*k + Double((position%5-2)*11) + shift
    let y = (nose.y-source.center.y)*k - Double((position%7-3)*9)
    let cx = Double(mapWidth)/2 + (mirrored ? -x : x)/3
    let cy = Double(mapHeight)/2 + y/3
    let span = k*hypot(b.x-a.x,b.y-a.y)/3
    // Same analytic test family as evaluation/depth, no sensor calibration.
    // Keep fixed geometry for the flat and the curved case at all positions.
    var depth = [Float](repeating:1,count:mapWidth*mapHeight)
    if control != "flat" && control != "missing" {
        for row in (mapHeight/2-80)..<(mapHeight/2+80) {
            for col in (mapWidth/2-80)..<(mapWidth/2+80) {
                let u = Double(col)-cx, v = Double(row)-cy
                let relief = 0.024*exp(-(u*u+v*v)/(0.15*span*span))
                let z: Double
                switch control {
                case "tilt":
                    z = 1 / (1 + 0.0025*u - 0.001*v)
                case "spike":
                    z = abs(u) < 0.5 && abs(v) < 0.5 ? 0.976 : 1
                case "cylinder":
                    z = 1 - 0.024*exp(-u*u/(0.15*span*span))
                default:
                    z = 1-relief
                }
                depth[row*mapWidth+col] = Float(Float16(z))
            }
        }
    }
    return Rendered(image:video,map:depth)
}

private func reference(_ photo: CGImage, _ source: Face, engine: Embedder) throws -> Vector {
    let video = try image(photo,source,260,0,mirrored:false)
    var vector: Vector?
    try withVisionFrame(video) { faces, rgb in
        guard faces.count == 1, var face = faces.first else { throw Retry("reference") }
        if !face.yaw.isFinite { face.yaw = 0 }
        let input: [Float]
        do { input = try rgb.align(face,TrialAlignment(),border:.sfaceContext) }
        catch is Retry { throw Retry("reference") }
        vector = try engine.extract(input)
    }
    guard let vector else { throw Retry("reference") }
    return vector
}

private func playback(_ frames: [Rendered], gallery: [[Vector]], engine: Embedder,
                      control: String) throws -> [String:Any] {
    var scan = AttendanceScan(gallery:gallery)
    var firstUsable: Double?, firstFace: Double?, result: LocalMatch?
    var inference = 0.0, samples = 0, delivered = 0
    var issues = [String:Int]()
    var smallRGB = 0, smallDepth = 0
    var measured = 0, widthSum = 0.0, spanSum = 0.0, maxWidth = 0.0
    let start = tick()
    var due = start, finish = start
    // Target 10 Hz. Use measured monotonic time, never a synthetic frame
    // counter or the sum of per-stage latencies, to time the decision.
    while delivered < 20 {
        #if os(iOS)
        try Task.checkCancellation()
        #endif
        let delay = due-tick()
        if delay > 0 { Thread.sleep(forTimeInterval:delay/1000) }
        let frame = frames[delivered % frames.count]
        let now = tick()
        if now-start >= 2000 { break }
        due = now+100
        delivered += 1
        try autoreleasepool {
            try withTrialFrame(frame.image,enrollment:false) { faces, rgb in
                if firstFace == nil && !faces.isEmpty { firstFace = now }
                if faces.count == 1, let face = faces.first, face.marks.count == 5 {
                    let a = face.marks[0], b = face.marks[1]
                    let span = hypot(a.x-b.x, a.y-b.y)
                    measured += 1
                    widthSum += face.width
                    maxWidth = max(maxWidth,face.width)
                    spanSum += span*Double(mapWidth)/Double(rgb.width)
                    if face.width < 64 || span < 26 { smallRGB += 1 }
                    #if BEFORE
                    let minimum = 14.0
                    #else
                    let minimum = 10.0
                    #endif
                    if span*Double(mapWidth)/Double(rgb.width) < minimum { smallDepth += 1 }
                }
                try frame.map.withUnsafeBufferPointer { buffer in
                    let surface = DepthSurface(width:mapWidth,height:mapHeight,stride:mapWidth,pixels:buffer)
                    result = try scan.frame(faces,rgb:rgb,surface:control == "missing" ? nil : surface,
                                            now:Int64(now)) { input in
                        let vector = try engine.extract(input)
                        if firstUsable == nil { firstUsable = now }
                        samples += 1
                        return vector
                    }
                }
            }
        }
        finish = tick()
        inference += finish-now
        if let issue = scan.issue { issues[issue,default:0] += 1 }
        if result != nil { break }
    }
    var row: [String:Any] = [
        "frames":delivered, "samples":samples, "control":control, "issues":issues,
        "measured":measured, "below_rgb":smallRGB, "below_depth":smallDepth,
        "work_ms":inference, "elapsed_ms":finish-start,
        "outcome":result.map { String(describing:$0.reason) } ?? "incomplete"
    ]
    #if MVPASS_SMALL_SEQUENCE
    row["width_total"] = widthSum
    row["width_max"] = maxWidth
    row["depth_span_total"] = spanSum
    #endif
    if let firstFace { row["first_detected_ms"] = firstFace-start }
    if let firstUsable {
        row["first_usable_ms"] = firstUsable-start
        if result != nil { row["decision_ms"] = finish-firstUsable }
    }
    if ["flat","missing","tilt","spike","cylinder"].contains(control) && samples != 0 {
        throw Retry("evidence")
    }
    if let index = result?.index, index != 31 || control != "target" {
        throw Retry("unexpected match in control")
    }
    return row
}

func measureSequences(_ batch: String, progress: (Int) -> Void = { _ in }) throws -> [String:Any] {
    guard ["smoke","even","odd"].contains(batch) else { throw Retry("batch") }
    let (photo,source) = try fixture()
    // An invalid source would build a misplaced synthetic surface. Never
    // count that failure as a real measurement, even on the simulator.
    guard source.noseOffset != nil, source.marks.allSatisfy({ $0.x.isFinite && $0.y.isFinite }),
          TrialAlignment().distance(source,width:photo.width) == nil else { throw Retry("reference") }
    let engine = try Embedder()
    let example = try reference(photo,source,engine:engine)
    #if BEFORE
    let count = 3
    #else
    let count = 5
    #endif
    // Duplicate one reference only to measure the cost of the correct gallery
    // shape. There are no independent identities or distinct poses here.
    let basis = try (0..<32).map { index in
        Array(repeating:try Vector((0..<dim).map { $0 == index ? Float(1) : Float(0) }),count:count)
    }
    var rows: [[String:Any]] = []
    func attempt(_ control: String, width: Int, index: Int, flip: Bool) throws -> [String:Any] {
        #if os(iOS)
        try Task.checkCancellation()
        #endif
        return try autoreleasepool {
            var gallery = basis
            if control != "absent" { gallery[31] = Array(repeating:example,count:count) }
            if control == "tie" { gallery[30] = gallery[31] }
            let frames = try [-6.0,-3,0,3,6,3,0,-3].map {
                try render(photo,source,size:width,position:index,mirrored:flip,shift:$0,control:control)
            }
            var row = try playback(frames,gallery:gallery,engine:engine,control:control)
            row["px"] = width
            row["mirror"] = flip
            row["position"] = index
            return row
        }
    }
    for i in 0..<2 { _ = try attempt("target",width:160,index:2+i,flip:i==1) }
    let begin = ProcessInfo.processInfo.thermalState.rawValue
    let positions = batch == "smoke" ? [0] : Array(stride(from:batch == "even" ? 0 : 1,to:30,by:2))
    #if MVPASS_SMALL_SEQUENCE
    // Rendering at 93 px does not force Vision to measure exactly 93 px.
    let sizes = [160,132,108,93,92,90,88]
    #if os(iOS)
    let kind = "ios-synthetic-small-sequence-v1"
    #else
    let kind = "mac-synthetic-small-sequence-v1"
    #endif
    #elseif MVPASS_FHD_SEQUENCE
    let sizes = [160,132,108,92]
    let kind = "mac-synthetic-fhd-sequence-v1"
    #else
    let sizes = [160,108,92]
    #if os(iOS)
    let kind = "ios-synthetic-sequence-v1"
    #else
    let kind = "mac-synthetic-sequence-v1"
    #endif
    #endif
    for i in positions {
        for size in sizes {
            for flip in [false,true] {
                rows.append(try attempt("target",width:size,index:i,flip:flip))
                progress(rows.count)
            }
        }
    }
    var controls = [(160, ["absent","tie","flat","missing"])]
    #if MVPASS_SMALL_SEQUENCE
    controls.append((93, ["absent","tie","flat","missing","tilt","spike","cylinder"]))
    #endif
    for (width,cases) in controls {
        for control in cases {
            for flip in [false,true] {
                rows.append(try attempt(control,width:width,index:0,flip:flip))
                progress(rows.count)
            }
        }
    }
    return ["variant":variant, "kind":kind, "batch":batch, "rows":rows,
            "resolution":[SyntheticFrame.width,SyntheticFrame.height,mapWidth,mapHeight],
            "thermal":[begin,ProcessInfo.processInfo.thermalState.rawValue]]
}
#endif
