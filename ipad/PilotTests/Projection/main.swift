// Project a moving five-landmark model and sample a lower resolution depth
// surface independently. No member, camera, saved image or inference engine.
import Foundation

private let portrait = CommandLine.arguments.contains("--portrait")
private let width = portrait ? 1440 : 360, height = portrait ? 1920 : 360
private let depthWidth = width/3, depthHeight = height/3
private let texture: [UInt8] = {
    var seed: UInt32 = 17
    var bytes = [UInt8](repeating:128,count:width*height*4)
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

// Keep the projected RGB landmarks independent from the IR return. The
// hottest point of the real surface need not be exactly on the landmark.
private struct Sensor {
    let range: Double
    let shift: Double
    let noise: Double
    let holes: Int
    var planar = false
    var glasses = false
    var omit: HeadTurn? = nil
    var coarseAngles = false
    var roll: Double? = nil
}

private func projectSweep(eyeSpan: Double, horizontal: Double, vertical: Double,
                          phase: Double, rate: Double, reverse: Bool, hasPitch: Bool,
                          rotation: Double? = nil, holes: Bool = false,
                          setup: Setup? = nil, begin: Double? = nil, yawBias: Double = 0, sensor: Sensor? = nil,
                          inspect: ((TrialStatus) -> Void)? = nil,
                          observe: ((Int64, RotationGuide) -> Void)? = nil) throws -> (complete: Bool, guide: RotationGuide) {
    var run = CircularEnrollment()
    let distance = sensor?.range ?? (rotation == nil ? 0.67 : 60/eyeSpan)
    let start = begin ?? (rotation == nil ? 0.6 : 0.8)
    let seconds = rotation ?? 3.9
    let focal = eyeSpan*distance/0.063
    let tip = setup?.tip ?? 0.023, lips = setup?.lips ?? 0.005
    let noiseScale = sensor?.noise ?? (setup != nil ? 0.0015 : (rotation == nil ? 0.0006 : 0.001))
    let dropoutInterval = setup == nil ? 15 : 13
    let duration = begin == nil ? start+seconds : 5.0
    for i in 0...Int(duration*rate) {
        let t = Double(i)/rate
        let angle = phase + (reverse ? 1.0 : -1.0)*2 * .pi*(t-start)/seconds
        let ramp = begin == nil ? 0.10 : 0.13
        let sweep = min(1,max(0,(t-(start-ramp))/ramp))
        var horizontalMove = sweep*cos(angle), verticalMove = sweep*sin(angle)
        if let omitted = sensor?.omit {
            // Leave one direction out of the first circle. Return briefly
            // to the centre, then visit only the missing direction once.
            let returning = t >= start+seconds
            let movement = sin(.pi*min(1,max(0,(t-start-seconds-0.25)/1.1)))
            if returning { horizontalMove = 0; verticalMove = 0 }
            switch omitted {
            case .left: horizontalMove = returning ? movement : min(0,horizontalMove)
            case .right: horizontalMove = returning ? -movement : max(0,horizontalMove)
            case .up: verticalMove = returning ? -movement : max(0,verticalMove)
            case .down: verticalMove = returning ? movement : min(0,verticalMove)
            }
        }
        let yaw = (setup?.initialYaw ?? 0)+horizontal*horizontalMove+0.8*sin(Double(i))
        let pitch = (setup?.initialPitch ?? 0)+vertical*verticalMove+0.5*sin(Double(i)*0.93)
        let ya = yaw * .pi/180, pa = pitch * .pi/180
        let roll = sensor?.roll.map { $0 + 0.02*cos(t*5) }
            ?? setup.map { $0.initialPitch/55+0.045*cos(t*5) } ?? 0
        let cr = cos(roll), sr = sin(roll)
        let cx = (portrait ? 940.0 : 179)+13*cos(2.5*t)
        let cy = (portrait ? 740.0 : 165)+14*sin(3.3*t)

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
        let reportedYaw = sensor?.coarseAngles == true ? (yaw/22.5).rounded()*22.5 : yaw
        let face = Face(center:Point(x:cx,y:cy),width:eyeSpan*2.4,yaw:reportedYaw+yawBias,marks:marks,
                        height:eyeSpan*2.8,pitch:hasPitch ? pitch : nil)
        var samples = [Float](repeating:.nan,count:depthWidth*depthHeight)
        let displacement = (sensor?.shift ?? 0)*eyeSpan
        // Leave the unobserved background empty on a full portrait buffer.
        let radius = portrait ? Int(eyeSpan*0.6)+4 : depthWidth
        let midX = Int(cx/3), midY = Int(cy/3)
        for row in max(0,midY-radius)..<min(depthHeight,midY+radius) {
            let py = Double(row*3), dy = py-marks[2].y+displacement
            for col in max(0,midX-radius)..<min(depthWidth,midX+radius) {
                let px = Double(col*3), dx = px-marks[2].x+0.35*displacement
                let u = (px-cx)*cr+(py-cy)*sr, v = (py-cy)*cr-(px-cx)*sr
                let plane = distance/(1-(u*tan(ya)+v*tan(pa))/focal)
                let ridge = (setup?.tip ?? 0.024)*exp(-(dx*dx+dy*dy*0.66)/(0.097*eyeSpan*eyeSpan))
                let noise = noiseScale*cos(Double(row*11+col*17+i))
                let depth = plane-(sensor?.planar == true ? 0 : ridge)+noise
                let lens = sensor?.glasses == true && abs(v/eyeSpan+0.49) < 0.22 && abs(u/eyeSpan) > 0.22
                let dropout = lens || (holes && (col*37+row*71+i*13)%23 < (sensor?.holes ?? 1))
                samples[row*depthWidth+col] = dropout ? .nan : (rotation == nil ? Float(depth) : Float(Float16(depth)))
            }
        }
        let now = Int64((t*1000).rounded())
        try samples.withUnsafeBufferPointer { pixels in
            let map = DepthSurface(width:depthWidth,height:depthHeight,stride:depthWidth,pixels:pixels)
            try texture.withUnsafeBufferPointer { bytes in
                let rgb = RgbFrame(width:width,height:height,stride:width*4,pixels:bytes)
                try run.frame([face],rgb:rgb,surface:i%dropoutInterval == 7 ? nil : map,now:now) { _ in fixed }
            }
        }
        inspect?(run.status)
        observe?(now,run.guide)
        if run.status.step == .registered {
            precondition(run.samples.count == 5 && run.guide.percent == 100)
            return (true,run.guide)
        }
    }
    return (false,run.guide)
}

// Keep the pixel count, face placement and optical tilt fixed across the
// paired baseline and candidate. No camera frames or member data are used.
private enum SurfaceKind: CaseIterable { case plane, tilted, spike, rolled, sparse, face }

private func checkSurfaces() {
    for shape in SurfaceKind.allCases {
        var total = 0, prior = 0, additions = 0, newDepth = 0
        for span in [11.0,13.5,14,18,26,40,66,80] {
            let range = min(1.2,26/span)
            let eye = span*3
            let a = Point(x:180-0.5*eye,y:180-0.45*eye)
            let b = Point(x:180+0.5*eye,y:a.y)
            let nose = Point(x:180,y:180)
            let marks = [a,b,nose,Point(x:180-0.4*eye,y:180+0.55*eye),
                         Point(x:180+0.4*eye,y:180+0.55*eye)]
            let face = Face(center:nose,width:eye*2.4,yaw:0,marks:marks)
            for angle in [0.0,0.43,0.79,1.17,1.57] {
                for holes in [0,3,5] {
                    for noise in [0.0005,0.003,0.006] {
                        var map = [Float](repeating:.nan,count:depthWidth*depthWidth)
                        for row in 0..<depthWidth {
                            for col in 0..<depthWidth {
                                let x = Double(col-60)/span, y = Double(row-60)/span
                                let u = x*cos(angle)+y*sin(angle)
                                if (col*37+row*71)%23 < holes { continue }
                                if holes > 0 && abs(x) > 0.22 && y < -0.27 { continue }
                                if shape == .sparse && (col+row)%3 != 0 { continue }
                                let plane = shape == .plane ? range : range/(1-0.034*u/range)
                                let rise: Double
                                switch shape {
                                case .plane,.tilted: rise = 0
                                case .spike: rise = col == 60 && row == 60 ? 0.025 : 0
                                case .rolled: rise = 0.023*exp(-pow(u,2)/0.10)
                                case .sparse,.face: rise = 0.022*exp(-(x*x+0.66*pow(y+0.14,2))/0.10)
                                }
                                let z = plane-rise+noise*cos(Double(row*11+col*17))
                                map[row*depthWidth+col] = Float(Float16(z))
                            }
                        }
                        map.withUnsafeBufferPointer { pixels in
                            texture.withUnsafeBufferPointer { bytes in
                                let surface = DepthSurface(width:depthWidth,height:depthWidth,stride:depthWidth,pixels:pixels)
                                let rgb = RgbFrame(width:width,height:width,stride:width*4,pixels:bytes)
                                let old = surface.evidence(face,videoWidth:width,videoHeight:width)
                                #if RANGE_BASELINE
                                let updated = old
                                #else
                                let updated = surface.captureEvidence(face,rgb:rgb,sideView:false)
                                #endif
                                total += 1
                                if old == .relief || old == .subtle { prior += 1 }
                                if updated == .relief || updated == .subtle {
                                    newDepth += 1
                                    if old != updated { additions += 1 }
                                }
                            }
                        }
                    }
                }
            }
        }
        print(shape,total,prior,newDepth,additions)
        #if !RANGE_BASELINE
        precondition(total > 0 && (shape == .face ? newDepth >= prior : newDepth == 0))
        #endif
    }
}

if CommandLine.arguments.contains("--mount") {
    for pitch in [-22.0,-15,0,15,22] {
        for roll in [0.0,24,43] {
            var ready = 0, complete = 0, total = 0
            for sign in [-1.0,1.0] {
                for phase in [0.0,1.55,3.13,4.6] {
                    for lenses in [false,true] {
                        let setup = Setup(initialYaw:sign*2,initialPitch:pitch,tip:0.021,lips:0.005)
                        let sensor = Sensor(range:0.8,shift:0.15,noise:0.002,holes:2,glasses:lenses,
                                            coarseAngles:true,roll:sign*roll * .pi/180)
                        let result = try projectSweep(eyeSpan:78,horizontal:14,vertical:7,phase:phase,
                            rate:20,reverse:sign < 0,hasPitch:sign > 0,rotation:2.8,holes:true,
                            setup:setup,begin:0.48,sensor:sensor)
                        if result.guide.ready { ready += 1 }
                        if result.complete { complete += 1 }
                        total += 1
                    }
                }
            }
            print(pitch,roll,ready,complete,total)
            #if !RANGE_BASELINE
            precondition(total == 16 && ready == total && complete == total)
            #endif
        }
    }
    exit(0)
}

if portrait {
    // Off axis, native 3:1 buffers. Measure both a continuous small circle
    // and a separate return for the upward sector, including IR lens holes.
    for range in [0.30,0.40,0.60,1.0] {
        var elapsed = [Int64](), premature = 0, total = 0, closer = 0, meter = 0
        for lenses in [false,true] {
            for omitted in [HeadTurn?.none,.up] {
                for sign in [-1.0,1.0] {
                    for phase in [0.0,1.6,3.2,4.8] {
                        let setup = Setup(initialYaw:sign*3,initialPitch:sign*3,tip:0.021,lips:0.005)
                        let sensor = Sensor(range:range,shift:0.14,noise:0.003,holes:3,glasses:lenses,
                                            omit:omitted,coarseAngles:true)
                        var early = false, moved = false, measured = false
                        _ = try projectSweep(eyeSpan:75/range,horizontal:12,vertical:6,
                            phase:phase,rate:20,reverse:sign < 0,hasPitch:sign > 0,
                            rotation:2.8,holes:true,setup:setup,begin:0.48,sensor:sensor,inspect:{ status in
                                if status.instruction.contains("가까이") { moved = true }
                            },observe:{ time, guide in
                                if let omitted, time <= 3530, guide.counts[omitted,default:0] > 0 { early = true }
                                if guide.percent == 100 { elapsed.append(time) }
                                #if !RANGE_BASELINE
                                if let cm = guide.distanceCM, abs(Double(cm)-range*100) <= 5 { measured = true }
                                #endif
                            })
                        if early { premature += 1 }
                        if moved { closer += 1 }
                        if measured { meter += 1 }
                        total += 1
                    }
                }
            }
        }
        print(range,total,elapsed.count,elapsed.max() ?? 0,premature,closer,meter)
        #if !RANGE_BASELINE
        precondition(total == 32 && elapsed.count == total && elapsed.allSatisfy { (1...5000).contains($0) })
        precondition(premature == 0 && closer == 0 && meter == total)
        #endif
    }
    exit(0)
}

if CommandLine.arguments.contains("--surfaces") {
    checkSurfaces()
    exit(0)
}

if CommandLine.arguments.contains("--revisit") {
    for lenses in [false,true] {
        for omitted in [HeadTurn?.none,.left,.right,.up,.down] {
            var ready = 0, complete = 0, early = 0, total = 0
            var missing = [HeadTurn:Int]()
            for eyeSpan in [42.0,55,66] {
                for phase in [0.0,1.6,3.2,4.8] {
                    for sign in [-1.0,1.0] {
                        let setup = Setup(initialYaw:sign*3,initialPitch:sign*3,tip:0.021,lips:0.005)
                        let map = Sensor(range:1,shift:0.10,noise:0.002,holes:2,
                                         glasses:lenses,omit:omitted,coarseAngles:true)
                        var wrong = false
                        let result = try projectSweep(eyeSpan:eyeSpan,horizontal:12,vertical:6,
                            phase:phase,rate:20,reverse:sign < 0,hasPitch:sign > 0,rotation:2.8,
                            holes:true,setup:setup,begin:0.48,sensor:map,observe:{ time, guide in
                                if let omitted, time <= 3530, guide.counts[omitted,default:0] > 0 { wrong = true }
                            })
                        if wrong { early += 1 }
                        if result.guide.ready { ready += 1 }
                        for turn in result.guide.missing { missing[turn,default:0] += 1 }
                        if result.complete { complete += 1 }
                        total += 1
                    }
                }
            }
            print(lenses,omitted?.rawValue ?? "circle",ready,complete,total,early,
                  RotationGuide.turns.map { missing[$0,default:0] })
            #if !RANGE_BASELINE
            precondition(total == 24 && complete == total && ready == total && early == 0)
            #endif
        }
    }
    exit(0)
}

if CommandLine.arguments.contains("--range") {
    for range in [0.6,0.8,1.0,1.2] {
        for (shift,noise,holes) in [(0.0,0.0015,1),(0.12,0.003,3),(0.16,0.004,5),(0.18,0.006,6)] {
            var front = 0, complete = 0, total = 0, closer = 0
            for atOneMetre in [42.0,55,66] {
                for phase in [0.0,1.6,3.2,4.8] {
                    for sign in [-1.0,1.0] {
                        let setup = Setup(initialYaw:3*sign,initialPitch:5*sign,tip:0.019,lips:0.005)
                        let map = Sensor(range:range,shift:shift,noise:noise,holes:holes)
                        var toldToMove = false
                        let result = try projectSweep(eyeSpan:atOneMetre/range,horizontal:19,vertical:10,
                            phase:phase,rate:20,reverse:sign < 0,hasPitch:sign > 0,rotation:2.8,
                            holes:true,setup:setup,begin:0.48,sensor:map,inspect:{ status in
                                if status.instruction.contains("가까이") { toldToMove = true }
                            })
                        if toldToMove { closer += 1 }
                        if result.guide.ready { front += 1 }
                        if result.complete { complete += 1 }
                        total += 1
                    }
                }
            }
            print(range,shift,front,complete,closer,total)
            #if !RANGE_BASELINE
            if range <= 1.0 { precondition(closer == 0) }
            if shift <= 0.12 || range <= 0.8 { precondition(total == 24 && complete == total) }
            #endif
        }
    }
    exit(0)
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
                                holes:true,setup:setup,begin:0.48,yawBias:bias,observe:{ time,guide in
                                    if guide.ready && frontTime == nil { frontTime = time }
                                })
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
                                holes:true,setup:setup,begin:start,observe:{ time,guide in
                                    if guide.ready && ready == 0 { ready = time }
                                    if guide.percent == 100 { completed = time }
                                })
                            let counts = RotationGuide.turns.map { String(sample.guide.counts[$0] ?? 0) }.joined()
                            print(Int(span),Int(yaw),Int(rate),length,Int(direction),i,ready,completed,counts)
                            #if !ENROLLMENT_BASELINE && !RANGE_BASELINE
                            precondition(ready > 0 && ready <= 500)
                            precondition(sample.complete && (1...5000).contains(completed))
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
