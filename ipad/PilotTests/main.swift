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
                       yaw: Double? = nil) throws {
        time += ms
        let width = sideLength
        var marks = TrialAlignment().points.map { Point(x:$0.x+24+shift, y:$0.y+24) }
        marks[2] = Point(x:marks[2].x-7.7*x, y:marks[2].y+4.1*y)
        let nose = marks[2]
        let face = Face(center:Point(x:80+shift,y:80),width:90,
                        yaw:yaw ?? -30*x,marks:fault == .noMarks ? [] : marks,height:98,pitch:12*y)
        let faces = Array(repeating:face,count:fault == .noFace ? 0 : fault == .crowd ? 2 : 1)
        let image = fault == .dark ? dark : fault == .blur ? blurred : texture
        var depths = [Float](repeating:0.55,count:width*width)
        if fault != .flat {
            for v in (Int(nose.y)-28)...(Int(nose.y)+28) {
                for u in (Int(nose.x)-28)...(Int(nose.x)+28) {
                    let dx = Double(u)-nose.x, dy = Double(v)-nose.y
                    depths[v*width+u] -= Float(0.035*exp(-(dx*dx+dy*dy)/120.0))
                }
            }
        }
        func model(_ input: [Float]) throws -> Vector {
            precondition(input.count == pixelCount)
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
        precondition(abs(scan.guide.center.x - (0.5 - shift/Double(sideLength))) < 0.00001)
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

    func verify() {
        precondition(scan.status.step == .registered && scan.guide.percent == 100)
        precondition(scan.samples.count == 5 && LocalMatch.consistent(scan.samples))
        precondition(calls == 15)
        let axes = scan.samples.map { vector -> (Float,Float) in
            let bytes = Data(base64Encoded:vector.encoded)!
            return bytes.withUnsafeBytes {
                ($0.loadUnaligned(fromByteOffset:4,as:Float.self),$0.loadUnaligned(fromByteOffset:8,as:Float.self))
            }
        }
        precondition(abs(axes[0].0)<0.02 && abs(axes[0].1)<0.02)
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
