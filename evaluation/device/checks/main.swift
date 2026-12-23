import Foundation

// Never read a camera or an enrolled user in this executable.
let one = try Vector([1]+Array(repeating:0,count:dim-1))
let two = try Vector([0,1]+Array(repeating:0,count:dim-2))
let gallery = [Array(repeating:one,count:5),Array(repeating:two,count:3)]
var trace = FieldTrace()
trace.started = 1_000
var result = FieldReport(variant:"after")
let face = Face(center:Point(x:50,y:50),width:88,yaw:0,marks:TrialAlignment().points)
let pixels = [UInt8](repeating:100,count:112*112*4)
let map = [Float](repeating:1.5,count:112*112)
for i in 0...60 {
    let seconds = Double(i)/60
    trace.video(seconds,dropped:i == 30)
    if i != 30 { trace.video(seconds,dropped:false) }
    if i % 2 == 0 { trace.depth(seconds,dropped:i == 24) }
}
for step in 0...4 {
    let time: Int64 = 1100+Int64(step)*200
    pixels.withUnsafeBufferPointer { bytes in
        map.withUnsafeBufferPointer { floats in
            let view = Face(center:face.center,width:step == 1 ? 93.01 : 88,yaw:0,marks:face.marks)
            trace.observe(step == 0 ? [] : [view],
                          frame:RgbFrame(width:112,height:112,stride:448,pixels:bytes),
                          surface:DepthSurface(width:112,height:112,stride:112,pixels:floats),now:time)
        }
    }
    trace.checks(step == 1 ? .recovered : .primary,
                 depth:step == 0 ? nil : step == 1 ? .tooSmall : .relief)
    if step >= 2 { trace.add(one,at:time) }
}
let match = LocalMatch.identify([one,one,one],gallery:gallery)
trace.complete(match,scan:AttendanceScan(gallery:gallery),at:1950)
let reading = trace.end(at:2080)
precondition(reading.frames == 5 && reading.validFrames == 3)
precondition(reading.capture.checks?.recovered == 1 && reading.capture.checks?.depthSmall == 1)
precondition(reading.capture.checks?.depthReady == 3 && reading.capture.checks?.depthFlat == 0)
precondition(reading.capture.videoFPS == 59 && reading.capture.depthFPS == 29)
precondition(reading.capture.analysisFPS == 5 && reading.capture.facePixels == 88)
precondition(reading.capture.maxFacePixels == 93.1 && reading.capture.decisionMaxFacePixels == 88)
precondition(reading.capture.videoDrops == 1 && reading.capture.depthDrops == 1)
precondition(reading.capture.eyePixels == 35.2 && reading.capture.depthEyePixels == 35.2)
precondition(reading.observedCM == 150 && reading.decisionMS == 450 && reading.elapsedMS == 950)
precondition(reading.firstFaceMS == 300 && reading.scoreBins == [1000,0])
result.append(FieldCondition(distance:150),gallery:2,reading:reading,winner:match.index,failure:nil)
result.append(FieldCondition(distance:200,truth:"unknown"),gallery:2,reading:FieldReading(),winner:nil,failure:"camera")
precondition(result.rows[1].result == "reject" && result.rows[1].decisionMS == nil)
precondition(result.genuine == [1000:1] && result.impostor == [0:1])
var timeout = FieldTrace()
timeout.started = 1500
timeout.add(one,at:1750)
let incomplete = timeout.end(at:6500)
precondition(incomplete.firstUsableMS == 250 && incomplete.elapsedMS == 5000 && incomplete.decisionMS == nil)
precondition(incomplete.capture.maxFacePixels == nil && incomplete.capture.decisionMaxFacePixels == nil)
precondition(incomplete.capture.analysisFPS == nil && incomplete.capture.eyePixels == nil)
precondition(incomplete.capture.videoDrops == nil && incomplete.capture.depthDrops == nil)
let data = try JSONEncoder().encode(result)
let raw = String(decoding:data,as:UTF8.self)
precondition(!raw.contains(one.encoded) && !raw.contains("scoreBins") && !raw.contains("vectors"))
FileHandle.standardOutput.write(data)
