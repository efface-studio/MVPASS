import Foundation

// Exercise the real registration gates without a camera, photos or member
// records. Only the detector output, depth field, texture and model are synthetic.
let sideLength = 160
let texture: [UInt8] = {
    var seed: UInt32 = 17
    var pixels = [UInt8](repeating:128,count:sideLength*sideLength*4)
    for i in stride(from:1,to:pixels.count,by:4) {
        seed = seed &* 1664525 &+ 1013904223
        pixels[i] = seed >> 31 == 0 ? 220 : 36
    }
    return pixels
}()
let dark = [UInt8](repeating:0,count:texture.count)
let blurred = [UInt8](repeating:128,count:texture.count)
enum Fault { case none, noFace, crowd, noDepth, flat, dark, blur, otherPerson, noMarks }

struct Exercise {
    var scan = CircularEnrollment()
    var baseline = TrialFlow()
    var time: Int64 = 0
    var calls = 0

    mutating func show(_ x: Double = 0, _ y: Double = 0, after ms: Int64 = 80,
                       fault: Fault = .none, compare: Bool = false, shift: Double = 0,
                       yaw: Double? = nil, noseLift: Double = 4.1, pitchScale: Double? = 12,
                       pitchBias: Double = 0, tilt: Double = 0, lateral: Double = 0,
                       verticalShift: Double = 0, sample: Vector? = nil) throws {
        time += ms
        let width = sideLength
        var marks = TrialAlignment().points.map { Point(x:$0.x+24+shift, y:$0.y+24+verticalShift) }
        marks[2] = Point(x:marks[2].x-7.7*x, y:marks[2].y+noseLift*y)
        let nose = marks[2]
        let face = Face(center:Point(x:80+shift,y:80+verticalShift),width:90,
                        yaw:yaw ?? -30*x,marks:fault == .noMarks ? [] : marks,height:98,
                        pitch:pitchScale.map { $0*y+pitchBias })
        let faces = Array(repeating:face,count:fault == .noFace ? 0 : fault == .crowd ? 2 : 1)
        let image = fault == .dark ? dark : fault == .blur ? blurred : texture
        var depths = [Float](repeating:0.55,count:width*width)
        if tilt != 0 || lateral != 0 {
            for v in 28..<135 {
                for u in 18..<142 {
                    let noise = 0.0003*sin(Double(17*v+u)+Double(time))
                    depths[v*width+u] += Float((Double(v)-92)*tilt/40 + (Double(u)-80-shift)*lateral/35+noise)
                }
            }
        }
        if fault != .flat {
            for v in max(0,Int(nose.y)-28)...min(width-1,Int(nose.y)+28) {
                for u in max(0,Int(nose.x)-28)...min(width-1,Int(nose.x)+28) {
                    let dx = Double(u)-nose.x, dy = Double(v)-nose.y
                    depths[v*width+u] -= Float(0.035*exp(-(dx*dx+dy*dy)/120.0))
                }
            }
        }
        func model(_ input: [Float]) throws -> Vector {
            precondition(input.count == pixelCount)
            if let sample { return sample }
            var v = [Float](repeating:0,count:dim)
            v[fault == .otherPerson ? 3 : 0] = 1
            v[1] = Float(x)*0.2
            v[2] = Float(y)*0.2
            return try Vector(v)
        }
        try depths.withUnsafeBufferPointer { z in
            let depth = fault == .noDepth ? nil : DepthSurface(width:width,height:width,stride:width,pixels:z)
            try image.withUnsafeBufferPointer { pixels in
                let rgb = RgbFrame(width:width,height:width,stride:width*4,pixels:pixels)
                try scan.frame(faces,rgb:rgb,surface:depth,now:time) { input in
                    calls += 1
                    return try model(input)
                }
                if compare { try baseline.frame(faces,rgb:rgb,surface:depth,now:time,extract:model) }
            }
        }
    }

    mutating func start(compare: Bool = false, shift: Double = 0) throws {
        for n in 0..<11 {
            try show(sin(Double(n))*0.04,cos(Double(n))*0.03,compare:compare,shift:shift)
        }
        if compare { precondition(baseline.samples.count == 1) }
        precondition(scan.guide.ready && scan.guide.percent == 20 && scan.samples.isEmpty)
    }

    mutating func arc(degrees: Double, duration: Int64, interval: Int64, reverse: Bool,
                      drop: Bool = false, shift: Double = 0, compare: Bool = false) throws {
        var prior = scan.guide.percent
        for i in 0...Int(duration/interval) {
            let angle = degrees * .pi/180 + (reverse ? -1 : 1) * 2 * .pi * Double(i) * Double(interval)/Double(duration)
            // Include minor pose noise and brief gaps in the camera stream.
            let x = cos(angle)+0.025*sin(13*angle), y = sin(angle)+0.02*cos(7*angle)
            try show(x,y,after:interval,fault:drop && i%11 == 7 ? .noDepth : .none,
                     compare:compare,shift:shift)
            precondition(scan.guide.percent >= prior && scan.guide.percent <= 100)
            prior = scan.guide.percent
        }
    }

    func verify(frontAmplitude: (Double,Double) = (0.04,0.03)) {
        precondition(scan.status.step == .registered && scan.guide.percent == 100)
        precondition(scan.samples.count == 5 && LocalMatch.consistent(scan.samples))
        precondition(calls == 15)
        let axes = scan.samples.map { vector -> (Float,Float) in
            let bytes = Data(base64Encoded:vector.encoded)!
            return bytes.withUnsafeBytes {
                ($0.loadUnaligned(fromByteOffset:4,as:Float.self),$0.loadUnaligned(fromByteOffset:8,as:Float.self))
            }
        }
        // The mock model encodes each supplied amplitude at 0.2 before
        // normalization. The selected real sample must lie inside that range.
        precondition(abs(axes[0].0) <= Float(frontAmplitude.0)*0.2 &&
                     abs(axes[0].1) <= Float(frontAmplitude.1)*0.2)
        precondition(axes[1].0 < -0.10 && axes[2].0 > 0.10)
        precondition(axes[3].1 < -0.10 && axes[4].1 > 0.10)
    }
}

var passed = 0, total = 0, baselinePassed = 0
for reverse in [false,true] {
    for angle in stride(from:0, to:360, by:45) {
        for interval: Int64 in [67,83,100,125] {
            var run = Exercise()
            try run.start(compare:true,shift:12)
            try run.arc(degrees:Double(angle),duration:4200,interval:interval,reverse:reverse,
                        drop:true,shift:12,compare:true)
            total += 1
            if run.baseline.status.step == .registered { baselinePassed += 1 }
            if run.scan.status.step == .registered {
                run.verify()
                passed += 1
            } else {
                print("missing",reverse,angle,interval,run.scan.guide.counts)
            }
        }
    }
}
print("4.2초 합성 회전 \(total)회, 기존 \(baselinePassed)회 · 연속 등록 \(passed)회 완료")
precondition(passed == total && baselinePassed == 0)

var partial = Exercise()
try partial.start()
for i in 0..<3 {
    try partial.show(0,1,after:170)
    try partial.show(-1,0,after:170)
    try partial.show(0,-1,after:170)
    if i < 2 { try partial.show(1,0,after:170) }
}
precondition(partial.scan.guide.cue == .right && partial.scan.guide.missing == [.right])
let held = partial.scan.guide.percent
for fault: Fault in [.noFace,.noDepth,.blur,.dark,.noMarks,.flat] {
    try partial.show(1,0,after:110,fault:fault)
    precondition(partial.scan.guide.percent == held && partial.scan.samples.isEmpty)
}
try partial.show(-0.7,0,yaw:-31)
try partial.show(0,0)
precondition(partial.scan.guide.percent == held)
try partial.show(1,0)
partial.verify()
try partial.show(fault:.crowd)
partial.verify()
print("같은 방향으로 돌아오기·잘못된 yaw 거부·놓친 구간만 채우기·등록 후 재처리 방지 통과")

for fault: Fault in [.flat,.noDepth,.dark,.blur,.noMarks,.crowd,.noFace] {
    var run = Exercise()
    for _ in 0..<12 { try run.show(fault:fault) }
    precondition(run.calls == 0 && run.scan.guide.percent == 0)
}
var stopped = Exercise()
try stopped.start()
for _ in 0..<15 { try stopped.show(1,0,after:0) }
precondition(stopped.scan.guide.percent == 20)
try stopped.show(1,0)
try stopped.show(1,0,after:35)
try stopped.show(1,0,after:40)
precondition(stopped.scan.guide.counts[.right] == 1)
try stopped.show(fault:.crowd)
precondition(stopped.scan.guide.percent == 0 && stopped.scan.samples.isEmpty)
print("가림·저조도·단색·평면·누락 센서·다중 얼굴·같은 프레임과 너무 빠른 연속 표본 차단 통과")

var identity = Exercise()
try identity.start()
for _ in 0..<3 { try identity.show(-1,0,after:180) }
precondition(identity.scan.guide.percent == 40)
for _ in 0..<4 { try identity.show(1,0,after:180,fault:.otherPerson) }
precondition(identity.scan.guide.percent == 40 && identity.scan.samples.isEmpty)
try identity.show(after:1500,fault:.noFace)
for _ in 0..<4 { try identity.show(0,0,after:180,fault:.otherPerson) }
precondition(identity.scan.guide.percent == 40)
try identity.show(1,0,after:180)
precondition(identity.scan.guide.percent == 40)
try identity.show()
try identity.arc(degrees:45,duration:4000,interval:100,reverse:false)
precondition(identity.scan.status.step == .registered && identity.scan.samples.count == 5)
print("촬영 도중 다른 인물의 자료 혼합 차단·원래 회원 복귀와 이어찍기 통과")

// A hurried pass may skip sectors. Retrying just those sectors, in an
// arbitrary order, must finish without another frontal or full-circle pass.
var fastPasses = 0
for angle in stride(from:0,to:360,by:45) {
    for reverse in [true,false] {
        var run = Exercise()
        try run.start()
        try run.arc(degrees:Double(angle),duration:1600,interval:100,reverse:reverse,drop:true)
        let missing = run.scan.guide.missing
        precondition(!missing.isEmpty && run.scan.samples.isEmpty)
        let poses: [HeadTurn:(Double,Double)] = [.left:(-1,0),.right:(1,0),.up:(0,-1),.down:(0,1)]
        for side in missing.reversed() {
            let (x,y) = poses[side]!
            for radius in [0.96,1.02,0.89] {
                try run.show(x*radius,y*radius,after:175)
            }
        }
        run.verify()
        fastPasses += 1
    }
}
print("빠른 1.6초 회전 뒤 부족한 방향만 움직여 보완 \(fastPasses)회 통과")

var axis = Exercise()
try axis.start()
try axis.show(1,0)
precondition(abs(axis.scan.guide.marker ?? 9) < 0.1)
try axis.show(-1,0,after:170)
precondition(abs(abs(axis.scan.guide.marker ?? 0)-Double.pi)<0.1)
try axis.show(0,-1,after:170)
precondition(abs((axis.scan.guide.marker ?? 0)+Double.pi/2)<0.1)
try axis.show(0,1,after:170)
precondition(abs((axis.scan.guide.marker ?? 0)-Double.pi/2)<0.1)
try axis.show(0,0,after:100)
precondition(axis.scan.guide.marker == nil)
for _ in 0..<4 { try axis.show(0,0,after:175,yaw:30) }
precondition(axis.scan.guide.counts.values.allSatisfy { $0 == 1 })
print("거울 미리보기의 좌우·상하 표시와 정면 소거, 각도값만 있는 잘못된 회전 거부 통과")

// A flat front-facing colour crop can have a biased angle estimate. The
// paired, live depth surface and the raw eye/nose/lip geometry are independent.
var frontalPasses = 0
for bias in [-18.0,-15.0,15.0,18.0] {
    for shift in [-25.0,0.0,26.0] {
        var attempt = Exercise()
        for i in 0..<11 {
            try attempt.show(0.03*sin(Double(i)),0.05*cos(Double(i)),shift:shift,
                             yaw:0,pitchBias:bias)
        }
        if attempt.scan.guide.ready { frontalPasses += 1 }
    }
}
print("정면 각도 오차와 화면 위치 변경",frontalPasses,"/ 12")

// Vary the projected nose displacement separately from the angle estimate.
// A negative vertical slope represents the lower cheeks approaching the camera.
let arcs: [(String,Double,Double?,Double)] = [
    ("작은 움직임",1.95,6,0.014),
    ("각도 누락",1.8,nil,0.014),
    ("각도 부호 충돌",2.1,-12,0.014),
    ("비스듬한 회전",2.5,11,0.014)
]
var topSamples = 0, arcPasses = 0
for (label,lift,scale,tilt) in arcs {
    var top = 0, completed = 0
    for angle in stride(from:0,to:360,by:45) {
        for direction in [-1.0,1.0] {
            var run = Exercise()
            try run.start()
            for i in 0...54 {
                let a = Double(angle) * .pi/180 + direction*2 * .pi * Double(i)/54
                let x = cos(a) + 0.08*sin(2*a) + 0.02*cos(7*a)
                let y = sin(a) + 0.02*sin(9*a)
                try run.show(x,y,after:i % 2 == 0 ? 67 : 83,fault:i%13 == 5 ? .noDepth : .none,
                             noseLift:lift,pitchScale:scale,tilt:y*tilt,lateral:-0.022*x)
            }
            if run.scan.guide.counts[.up] == 3 { top += 1 }
            if run.scan.status.step == .registered { run.verify(); completed += 1 }
        }
    }
    print(label,"위쪽",top,"/ 16 · 전체",completed,"/ 16")
    topSamples += top
    arcPasses += completed
}
precondition(frontalPasses == 12 && topSamples == 64 && arcPasses == 64)

var moving = Exercise()
for i in 0..<18 {
    let t = Double(i)
    try moving.show(0.10*sin(t*0.5),0.12*cos(t*0.4),after:34,
                    fault:i == 6 ? .blur : .none,shift:25+6*cos(t*0.27),
                    yaw:13*sin(t*0.2),verticalShift:-33+5*sin(t*0.23))
    if i == 0 { precondition(moving.scan.guide.percent > 0) }
}
precondition(moving.scan.guide.ready && moving.calls == 3)
for i in 0...112 {
    let t = Double(i), a = t*2*Double.pi/112
    try moving.show(cos(a),sin(a),after:34,fault:i%17 == 3 ? .noDepth : .none,
                    shift:19+9*sin(t*0.15),verticalShift:-29+7*sin(t*0.11))
}
moving.verify(frontAmplitude:(0.10,0.12))
print("원 바깥에서 첫 프레임 반영 · 외곽이 잘린 채 움직이는 얼굴의 연속 회전 통과")

for fault: Fault in [.none,.flat,.noDepth,.noMarks,.otherPerson] {
    var check = Exercise()
    try check.start()
    for _ in 0..<8 {
        // A slope alone must never fill an arc. A tilted plane, missing
        // depth, missing landmarks or an unrelated vector cannot either.
        try check.show(0,fault == .none ? 0 : -1,after:170,fault:fault,noseLift:1.8,
                       pitchScale:5,tilt:-0.014)
    }
    precondition(check.scan.guide.percent == 20 && check.scan.samples.isEmpty)
}
var cropped = Exercise()
for _ in 0..<8 { try cropped.show(verticalShift:46) }
precondition(cropped.calls == 0 && cropped.scan.guide.percent == 0)
// A close-up may clip the top of the head. The eyes, mouth and cheeks
// must stay visible, with at least 80% of the aligned pixels actually read.
var forehead = Exercise()
for _ in 0..<5 { try forehead.show(after:170,verticalShift:-44) }
precondition(forehead.scan.guide.ready && forehead.calls == 3)
for shift in [-49.0,-63,-84,46] {
    var clipped = Exercise()
    for _ in 0..<5 { try clipped.show(after:170,verticalShift:shift) }
    precondition(clipped.calls == 0 && clipped.scan.guide.percent == 0)
}
var sideStart = Exercise()
for _ in 0..<8 { try sideStart.show(1,0,after:170,tilt:0.011,lateral:0.022) }
precondition(sideStart.calls == 0 && sideStart.scan.guide.percent == 0 && sideStart.scan.status.interrupted)
print("깊이 기울기 단독·경사 평면·입술 잘림·측면 시작·다른 인물의 기울기 거부 통과")

var mobilePasses = 0
for amplitude in [0.7,1.0] {
    for ms in [33,67,100] {
        for start in 0..<8 {
            for direction in [-1.0,1.0] {
                var run = Exercise()
                try run.start()
                for i in 0...3400/ms {
                    let a = Double(start) * .pi/4 + direction*2 * .pi * Double(i*ms)/3400
                    let x = amplitude*cos(a) + 0.035*cos(7*a), y = sin(a) + 0.03*sin(9*a)
                    try run.show(x,y,after:Int64(ms),fault:i%13 == 5 ? .noDepth : .none,
                                 shift:9*cos(a*2),noseLift:1.8,pitchScale:7,
                                 tilt:y*0.014,lateral:-0.026*x)
                }
                run.verify()
                mobilePasses += 1
            }
        }
    }
}
print("3.4초의 작은 원과 좌우 흔들림, 간헐적 누락",mobilePasses,"회 통과")
for sign in [-1.0,1.0] {
    var sideways = Exercise()
    try sideways.start()
    for _ in 0..<6 {
        try sideways.show(0,0,after:180,lateral:0.025*sign)
        try sideways.show(sign*0.65,0,after:180,lateral:0.025*sign)
    }
    precondition(sideways.scan.guide.percent == 20)
}
print("코가 움직이지 않거나 코와 볼의 좌우 방향이 다르면 추가 수집 거부 통과")

var sweep = Exercise()
try sweep.start()
try sweep.show(0.74,after:170,lateral:-0.021)
try sweep.show(1,after:133,lateral:-0.027)
precondition(sweep.scan.guide.counts[.right] == 2)
var heldStill = sweep
try heldStill.show(1,after:67,lateral:-0.027)
precondition(heldStill.scan.guide.counts[.right] == 2)
try sweep.show(0.74,after:65,lateral:-0.021)
precondition(sweep.scan.guide.counts[.right] == 2)
try sweep.show(0.74,after:2,lateral:-0.021)
precondition(sweep.scan.guide.counts[.right] == 3)
print("15Hz 회전에서 세 번째 관측 시간과 움직임 검증 통과")

// A single ambiguous representative must never be persisted. The other two
// observations are independent and distinguishable from the entire gallery.
private func conflictChecks() throws {
    func feature(_ x: Float, _ y: Float) throws -> Vector {
        try Vector([x,y]+Array(repeating:0,count:dim-2))
    }
    let clear = try feature(1,-0.16), near = try feature(1,0)
    let known = try feature(0.38,0.925), other = try feature(0,1)
    let gallery = [[known,other,other]]
    precondition(LocalMatch.overlaps([near],gallery:gallery))
    precondition(!LocalMatch.overlaps([clear],gallery:gallery))
    func makeTake(_ frames: [Vector]) throws -> TrialTake {
        var group = TrialTake()
        for (i,v) in frames.enumerated() {
            let ok = try group.consider([],quality:i == 1 ? 1 : 0.3,time:Int64(i*170),anchor:nil) { _ in v }
            precondition(ok)
        }
        return group
    }
    func mustStop(_ group: TrialTake, _ existing: [[Vector]], allowed: Bool = true) throws {
        var take = group
        do {
            _ = try take.remeasure(in:existing,allowed:allowed)
            preconditionFailure("Repeated or corroborated conflict reached storage")
        } catch let error as Retry { precondition(error.reason == "similar") }
    }
    let ambiguous = try makeTake([clear,near,clear])
    try mustStop(ambiguous,gallery,allowed:false)
    try mustStop(ambiguous,[[known,known,other]])
    try mustStop(ambiguous,[[try feature(0.45,0.89),other,other]])
    try mustStop(ambiguous,[[known]])
    try mustStop(makeTake([near,near,clear]),gallery)
    try mustStop(makeTake([near,clear,near]),gallery)
    var boundary = try makeTake([near,clear,clear])
    let dropped = try boundary.remeasure(in:gallery,allowed:true)
    precondition(dropped == 0 && boundary.count == 2 && boundary.verifying)
    var take = ambiguous
    let rejected = try take.remeasure(in:gallery,allowed:true)
    precondition(rejected == 1 && take.count == 2 && take.verifying && take.selected() == nil)
    precondition(!take.canSample(at:499))
    var repeated = take
    _ = try repeated.consider([],quality:0.01,time:530,anchor:nil) { _ in near }
    try mustStop(repeated,gallery,allowed:false)
    _ = try take.consider([],quality:0.3,time:530,anchor:nil) { _ in clear }
    let removed = try take.remeasure(in:gallery,allowed:false)
    precondition(removed == nil && !take.verifying && take.selected()!.similarity(clear) > 0.99)
    // A multi-face reset cannot discard the list of people already on the device.
    var attempt = Exercise()
    attempt.scan = CircularEnrollment(gallery:[[near,near,near]])
    try attempt.show(fault:.crowd)
    do {
        for _ in 0..<4 { try attempt.show(after:170) }
        preconditionFailure("A real duplicate was not stopped")
    } catch let error as Retry {
        precondition(error.reason == "similar" && attempt.scan.samples.isEmpty)
    }

    // All three pictures of one sector resemble the frontal anchor but
    // none of the other directions. Re-capture only that sector, once.
    var missing = Exercise()
    try missing.start()
    let weak = try feature(0.5,-0.866), strong = try feature(0.96,0.28)
    // A poor first observation must not trap a sector at 1/3 forever.
    // Later observations match the same frontal anchor but not that sample.
    var stuck = Exercise()
    try stuck.start()
    for (x,y) in [(-1.0,0.0),(0,1),(1,0)] {
        for _ in 0..<3 { try stuck.show(x,y,after:170,sample:strong) }
    }
    try stuck.show(0,-1,after:170,sample:weak)
    precondition(stuck.scan.guide.percent == 86 && stuck.scan.guide.missing == [.up])
    var switched = stuck
    for _ in 0..<2 { try switched.show(0,-1,after:170,fault:.otherPerson) }
    precondition(switched.scan.guide.percent == 86 && switched.scan.samples.isEmpty)
    let partial = try makeTake([weak])
    precondition(!partial.canRecollect(after:strong,anchor:near,in:[[weak,weak,weak]]))
    precondition(!partial.canRecollect(after:strong,anchor:near,in:[[strong,strong,strong]]))
    precondition(!partial.canRecollect(after:strong,anchor:other,in:[]))
    for _ in 0..<2 { try stuck.show(0,-1,after:170,sample:strong) }
    precondition(stuck.scan.samples.isEmpty && stuck.scan.status.interrupted)
    try stuck.show(after:170,fault:.otherPerson)
    precondition(stuck.scan.status.interrupted && stuck.scan.samples.isEmpty)
    try stuck.show(after:170)
    precondition(stuck.scan.guide.percent == 80 && stuck.scan.guide.cue == .up)
    var secondTry = stuck
    try secondTry.show(0,-1,after:170,sample:weak)
    for _ in 0..<2 { try secondTry.show(0,-1,after:170,sample:strong) }
    precondition(secondTry.scan.guide.percent == 86 && secondTry.scan.samples.isEmpty)
    for _ in 0..<3 { try stuck.show(0,-1,after:170,sample:strong) }
    precondition(stuck.scan.guide.percent == 100 && LocalMatch.consistent(stuck.scan.samples))

    for (x,y) in [(-1.0,0.0),(0,-1),(1,0),(0,1)] {
        for _ in 0..<3 { try missing.show(x,y,after:170,sample:y == -1 ? weak : strong) }
    }
    precondition(missing.scan.guide.cue == .up && missing.scan.guide.percent == 80)
    precondition(missing.scan.guide.missing == [.up] && missing.scan.samples.isEmpty)
    var stillWeak = missing
    do {
        for _ in 0..<3 { try stillWeak.show(0,-1,after:170,sample:weak) }
        preconditionFailure("Repeatedly unsupported sector reached storage")
    } catch let error as Retry {
        precondition(error.reason == "inconsistent" && stillWeak.scan.samples.isEmpty)
    }
    for _ in 0..<3 { try missing.show(0,-1,after:170,sample:strong) }
    precondition(missing.scan.guide.percent == 100 && missing.scan.samples.count == 5)
    precondition(LocalMatch.consistent(missing.scan.samples))
}
try conflictChecks()
print("한 표본만 경계에 있을 때 해당 방향 재촬영 · 반복 충돌과 다중 얼굴 이후 중복 저장 차단 통과")
