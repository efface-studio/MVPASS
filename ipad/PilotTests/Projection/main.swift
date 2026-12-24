// Project a moving five-landmark model and sample a lower resolution depth
// surface independently. No member, camera, saved image or inference engine.
import Foundation

private let width = 360, depthWidth = 120
private let texture: [UInt8] = {
    var seed: UInt32 = 17
    var bytes = [UInt8](repeating:128,count:width*width*4)
    for i in stride(from:1,to:bytes.count,by:4) {
        seed = seed &* 1664525 &+ 1013904223
        bytes[i] = seed >> 31 == 0 ? 220 : 36
    }
    return bytes
}()
private let fixed = try Vector([1]+Array(repeating:0,count:dim-1))

private struct Setup {
    let initialYaw, initialPitch, tip, lips: Double
}

private func projectSweep(eyeSpan: Double, horizontal: Double, vertical: Double,
                          phase: Double, rate: Double, reverse: Bool, hasPitch: Bool,
                          rotation: Double? = nil, holes: Bool = false,
                          setup: Setup? = nil, begin: Double? = nil, yawBias: Double = 0,
                          observe: ((Int64, RotationGuide) -> Void)? = nil) throws -> (complete: Bool, guide: RotationGuide) {
    var run = CircularEnrollment()
    let distance = rotation == nil ? 0.67 : 60/eyeSpan
    let start = begin ?? (rotation == nil ? 0.6 : 0.8)
    let seconds = rotation ?? 3.9
    let focal = eyeSpan*distance/0.063
    let tip = setup?.tip ?? 0.023, lips = setup?.lips ?? 0.005
    let noiseScale = setup != nil ? 0.0015 : (rotation == nil ? 0.0006 : 0.001)
    let dropoutInterval = setup == nil ? 15 : 13
    let duration = begin == nil ? start+seconds : 5.0
    for i in 0...Int(duration*rate) {
        let t = Double(i)/rate
        let angle = phase + (reverse ? 1.0 : -1.0)*2 * .pi*(t-start)/seconds
        let ramp = begin == nil ? 0.10 : 0.13
        let sweep = min(1,max(0,(t-(start-ramp))/ramp))
        let yaw = (setup?.initialYaw ?? 0)+horizontal*sweep*cos(angle)+0.8*sin(Double(i))
        let pitch = (setup?.initialPitch ?? 0)+vertical*sweep*sin(angle)+0.5*sin(Double(i)*0.93)
        let ya = yaw * .pi/180, pa = pitch * .pi/180
        let roll = setup.map { $0.initialPitch/55+0.045*cos(t*5) } ?? 0
        let cr = cos(roll), sr = sin(roll)
        let cx = 179+13*cos(2.5*t), cy = 165+14*sin(3.3*t)

        // Rotate first in 3D, then apply perspective. Neither the projected
        // nose displacement nor cheek gradients are supplied to the detector.
        func project(_ x: Double, _ y: Double, _ z: Double) -> Point {
            let u = x*cos(ya)-z*sin(ya), w = x*sin(ya)+z*cos(ya)
            let v = y*cos(pa)-w*sin(pa), depth = distance+w*cos(pa)+y*sin(pa)
            let j = (t+37*x+97*y)*45
            let jitter = setup == nil ? 0.0 : 0.30
            return Point(x:cx+focal*(u*cr-v*sr)/depth+jitter*sin(j),
                         y:cy+focal*(u*sr+v*cr)/depth+jitter*cos(j*1.33))
        }
        let marks = [
            project(-0.0315,-0.033,0),project(0.0315,-0.033,0),
            project(0,0,-tip),project(-0.025,0.036,-lips),project(0.025,0.036,-lips)
        ]
        let face = Face(center:Point(x:cx,y:cy),width:eyeSpan*2.4,yaw:yaw+yawBias,marks:marks,
                        height:eyeSpan*2.8,pitch:hasPitch ? pitch : nil)
        var samples = [Float](repeating:0,count:depthWidth*depthWidth)
        for row in 0..<depthWidth {
            let py = Double(row*3), dy = py-marks[2].y
            for col in 0..<depthWidth {
                let px = Double(col*3), dx = px-marks[2].x
                let u = (px-cx)*cr+(py-cy)*sr, v = (py-cy)*cr-(px-cx)*sr
                let plane = distance/(1-(u*tan(ya)+v*tan(pa))/focal)
                let ridge = (setup?.tip ?? 0.024)*exp(-(dx*dx+dy*dy*0.66)/(0.097*eyeSpan*eyeSpan))
                let noise = noiseScale*cos(Double(row*11+col*17+i))
                let depth = plane-ridge+noise
                let dropout = holes && (col*37+row*71+i*13)%23 == 0
                samples[row*depthWidth+col] = dropout ? .nan : (rotation == nil ? Float(depth) : Float(Float16(depth)))
            }
        }
        let now = Int64((t*1000).rounded())
        try samples.withUnsafeBufferPointer { pixels in
            let map = DepthSurface(width:depthWidth,height:depthWidth,stride:depthWidth,pixels:pixels)
            try texture.withUnsafeBufferPointer { bytes in
                let rgb = RgbFrame(width:width,height:width,stride:width*4,pixels:bytes)
                try run.frame([face],rgb:rgb,surface:i%dropoutInterval == 7 ? nil : map,now:now) { _ in fixed }
            }
        }
        observe?(now,run.guide)
        if run.status.step == .registered {
            precondition(run.samples.count == 5 && run.guide.percent == 100)
            return (true,run.guide)
        }
    }
    return (false,run.guide)
}

// Add a detector bias to the reported yaw only. The actual head rotation,
// the projected landmarks, depth and the clock are unchanged.
if CommandLine.arguments.contains("--biased-sweep") {
    for bias in [-22.5,22.5] {
        var ready = 0, complete = 0, wrong = 0, total = 0
        for span in [45.0,60,84,105] {
            for sign in [-1.0,1.0] {
                let setup = Setup(initialYaw:3*sign,initialPitch:5*sign,tip:0.022,lips:0.005)
                for (yaw,pitch) in [(16.0,8.0),(22,11)] {
                    for phase in [0.0,1.15,2.65,5.31] {
                        for reverse in [false,true] {
                            var frontTime: Int64?
                            let result = try projectSweep(eyeSpan:span,horizontal:yaw,vertical:pitch,
                                phase:phase,rate:20,reverse:reverse,hasPitch:sign > 0,rotation:2.8,
                                holes:true,setup:setup,begin:0.48,yawBias:bias) { time,guide in
                                    if guide.ready && frontTime == nil { frontTime = time }
                                }
                            if let frontTime, frontTime <= 350 { ready += 1 }
                            if result.complete { complete += 1 }
                            total += 1
                        }
                    }
                }
                // A real profile with a misleadingly neutral detector angle
                // cannot be the reference view, even after repeated frames.
                let turned = Setup(initialYaw:sign*27,initialPitch:0,tip:0.022,lips:0.005)
                let side = try projectSweep(eyeSpan:span,horizontal:0,vertical:0,phase:0,rate:20,
                    reverse:false,hasPitch:true,rotation:0.4,setup:turned,yawBias:-sign*27)
                if side.guide.front != 0 { wrong += 1 }
            }
        }
        print(bias,"정면",ready,"회전 완료",complete,"/",total,"측면을 정면으로 수집",wrong)
        precondition(wrong == 0)
        #if !FRONTAL_BASELINE
        precondition(total == 128 && ready == total && complete == total)
        #endif
    }
    exit(0)
}

// A visitor starts moving almost immediately. Allow any rotation direction
// and keep moving for five seconds from the first simulated camera frame.
if CommandLine.arguments.contains("--five-seconds") {
    for span in [45.0,60,84,105] {
        for (yaw,pitch) in [(12.0,6.0),(16,8),(22,11),(29,15)] {
            for (rate,start) in [(12.0,0.32),(20,0.48),(30,0.28)] {
                for length in [2.0,2.8,3.6] {
                    for direction in [-1.0,1.0] {
                        for (i,phase) in [0.0,1.15,2.65,5.31].enumerated() {
                            let bias = i < 2 ? -5.0 : 5.0
                            let setup = Setup(initialYaw:i%2 == 0 ? -3 : 3,initialPitch:bias,
                                              tip:i%2 == 0 ? 0.019 : 0.025,lips:0.005)
                            var completed: Int64 = 0, ready: Int64 = 0
                            let sample = try projectSweep(eyeSpan:span,horizontal:yaw,vertical:pitch,
                                phase:phase,rate:rate,reverse:direction > 0,hasPitch:i<2,rotation:length,
                                holes:true,setup:setup,begin:start) { time,guide in
                                    if guide.ready && ready == 0 { ready = time }
                                    if guide.percent == 100 { completed = time }
                                }
                            let counts = RotationGuide.turns.map { String(sample.guide.counts[$0] ?? 0) }.joined()
                            print(Int(span),Int(yaw),Int(rate),length,Int(direction),i,ready,completed,counts)
                            #if !ENROLLMENT_BASELINE
                            precondition(ready > 0 && ready <= 500)
                            if yaw >= 16 { precondition(sample.complete && (1...5000).contains(completed)) }
                            #endif
                        }
                    }
                }
            }
        }
    }
    exit(0)
}

private struct Coverage {
    private(set) var complete = 0
    private var front = 0
    private var turns = [Int](repeating:0,count:RotationGuide.turns.count)

    mutating func add(_ result: (complete: Bool,guide: RotationGuide)) {
        if result.complete { complete += 1 }
        if result.guide.ready { front += 1 }
        for (index,turn) in RotationGuide.turns.enumerated() where !result.guide.missing.contains(turn) {
            turns[index] += 1
        }
    }

    var row: String { ([complete,front]+turns).map(String.init).joined(separator:" ") }
}

// A tilted camera changes how the mouth projects relative to the two eyes.
// Vary camera pitch, landmark noise, roll, depth and facial proportions.
if CommandLine.arguments.contains("--tilted") {
    for span in [40.0,52,72,105] {
        var passed = 0
        for (yaw,pitch) in [(18.0,9.0),(24,13),(30,16)] {
            for (tip,lips) in [(0.016,0.001),(0.021,0.006),(0.026,0.008)] {
                for bias in [-6.0,6.0] {
                    var counts = Coverage()
                    for (phase,rate) in [(0.25,12.0),(1.7,20.0)] {
                        for start in [-3.0,4.0] {
                            let setup = Setup(initialYaw:start,initialPitch:bias,tip:tip,lips:lips)
                            for length in [2.4,3.6] {
                                for reverse in [true,false] {
                                    try counts.add(projectSweep(eyeSpan:span,horizontal:yaw,vertical:pitch,
                                        phase:phase,rate:rate,reverse:reverse,hasPitch:start>0,rotation:length,
                                        holes:true,setup:setup))
                                }
                            }
                        }
                    }
                    passed += counts.complete
                    print(Int(span),Int(yaw),Int(tip*1000),Int(bias),counts.row)
                }
            }
        }
        #if !ENROLLMENT_BASELINE
        precondition(passed >= (span == 40 ? 240 : 270))
        #endif
    }
    exit(0)
}

// One uninterrupted sweep per trial. Columns are eye span, yaw, seconds,
// holes, completions, then filled front/left/right/up/down sectors out of 8.
if CommandLine.arguments.contains("--motion") {
    for span in [76.0,54,45,41,38,34,31,29,28,27] {
        for (yaw,pitch) in [(16.0,8.0),(21,10),(28,14),(36,17)] {
            for seconds in [1.8,2.8,4.2] {
                for holes in [false,true] {
                    var counts = Coverage()
                    for (phase,rate) in [(0.0,30.0),(1.2,15.0)] {
                        for reverse in [true,false] {
                            for hasPitch in [true,false] {
                                try counts.add(projectSweep(eyeSpan:span,horizontal:yaw,vertical:pitch,
                                    phase:phase,rate:rate,reverse:reverse,hasPitch:hasPitch,rotation:seconds,holes:holes))
                            }
                        }
                    }
                    print(Int(span),Int(yaw),seconds,holes ? 1 : 0,counts.row)
                    #if !ENROLLMENT_BASELINE
                    if span >= 45 && seconds >= 2.8 { precondition(counts.complete == 8) }
                    #endif
                }
            }
        }
    }
    exit(0)
}

var passed = 0
for yaw in [21.0,30.0] {
    for pitch in [9.0,14.0] {
        var count = 0
        for span in [54.0,76.0,102.0] {
            for (phase,rate) in [(0.0,30.0),(1.2,24.0)] {
                for reverse in [true,false] {
                    for hasPitch in [true,false] {
                        if try projectSweep(eyeSpan:span,horizontal:yaw,vertical:pitch,
                                            phase:phase,rate:rate,reverse:reverse,hasPitch:hasPitch).complete {
                            count += 1
                        }
                    }
                }
            }
        }
        print("좌우",yaw,"도 · 상하",pitch,"도 · 완료",count,"/ 24")
        passed += count
    }
}
print("3D 투영 입력 완료",passed,"/ 96")
#if !ENROLLMENT_BASELINE
precondition(passed == 96)
#endif
