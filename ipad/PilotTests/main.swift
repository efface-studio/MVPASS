import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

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
                       verticalShift: Double = 0, sample: Vector? = nil,
                       lipShift: Double = 0) throws {
        time += ms
        let width = sideLength
        var marks = TrialAlignment().points.map { Point(x:$0.x+24+shift, y:$0.y+24+verticalShift) }
        marks[2] = Point(x:marks[2].x-7.7*x, y:marks[2].y+noseLift*y)
        for index in 3...4 {
            marks[index] = Point(x:marks[index].x+lipShift,y:marks[index].y)
        }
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

    func verify(frontAmplitude: (Double,Double) = (0.04,0.03), rechecks: Int = 0) {
        precondition(scan.status.step == .registered && scan.guide.percent == 100)
        precondition(scan.samples.count == 5 && LocalMatch.consistent(scan.samples))
        precondition(calls == 15 + rechecks)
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

private func progressChecks() {
    var guide = RotationGuide()
    for (index, expected) in [0,33,67,100].enumerated() {
        guide.front = index
        precondition(guide.frontPercent == expected && guide.ready == (index == 3))
    }
    guide.counts[.left] = TrialTake.requiredSamples
    precondition(guide.frontPercent == 100)
    guide.front = 0
    precondition(guide.frontPercent == 0 && !guide.ready)
}
progressChecks()

// The detector's angle can be biased independently of the five measured
// landmarks. A frontal face must make progress without filling a side sector.
private func frontalChecks() throws {
    var passed = 0, reports = 0, missing = 0
    for sign in [-1.0,1.0] {
        for position in [-23.0,0,23] {
            for pitch in [-10.0,0,10] {
                for bias in [18.0,22.5,28.0] {
                    var trial = Exercise()
                    for n in 0..<10 {
                        let t = Double(n)
                        try trial.show(sin(t)*0.09,cos(t)*0.07,shift:position+cos(t),
                                       yaw:sign*bias,pitchBias:pitch,tilt:pitch*0.0007,lateral:sign*0.004)
                    }
                    if trial.scan.guide.ready { passed += 1 }
                    if trial.scan.status.instruction.contains("양쪽 눈") { reports += 1 }
                    precondition(trial.scan.guide.counts.isEmpty && trial.scan.samples.isEmpty)
                }
                // The nose and lip center both shift in the same direction
                // relative to the eye line. Check their common facial axis.
                var shifted = Exercise()
                for _ in 0..<8 {
                    try shifted.show(-sign*0.55,shift:position,yaw:sign*4,pitchBias:pitch,
                                     lateral:sign*0.002,lipShift:sign*4)
                }
                if !shifted.scan.guide.ready { missing += 1 }
                if shifted.scan.status.instruction.contains("양쪽 눈") { reports += 1 }
            }
        }
    }
    print("정면 좌우 각도 편차",passed,"/ 54 · 얼굴 중심선 편차",18-missing,"/ 18 · 눈 안내",reports)
    #if !FRONTAL_BASELINE
    precondition(passed == 54 && missing == 0 && reports == 0)
    #endif
    for sign in [-1.0,1.0] {
        for fault: Fault in [.noMarks,.noDepth,.crowd,.flat,.dark,.blur] {
            var invalid = Exercise()
            for _ in 0..<8 { try invalid.show(fault:fault,yaw:sign*22.5) }
            precondition(!invalid.scan.guide.ready && invalid.calls == 0)
        }
        for (movement,angle,slope) in [(0.9,23.0,0.020),(0.06,23,0.026),(0.95,0,0.023),
                                        (0.57,23,0.008),(0.57,2,0.002),(0.0,45,0.001)] {
            var side = Exercise()
            for _ in 0..<9 {
                try side.show(-sign*movement,yaw:sign*angle,lateral:sign*slope)
            }
            precondition(!side.scan.guide.ready && side.calls == 0)
            #if !FRONTAL_BASELINE
            precondition(!side.scan.status.instruction.contains("눈"))
            #endif
        }
    }
}

if CommandLine.arguments.contains("--frontal") {
    try frontalChecks()
    exit(0)
}

// Repeat identical detector and embedding sequences against multiple gallery sizes.
// Angles here are positions in a synthetic vector space, not measured biometric scores.
private func gallerySweep() throws {
    func view(_ radians: Double, axis: Int = 1) throws -> Vector {
        var data = [Float](repeating:0,count:dim)
        data[0] = Float(cos(radians))
        data[axis] = Float(sin(radians))
        return try Vector(data)
    }
    let clean = try view(-0.19), edge = try view(0), other = try view(.pi/2)
    let match = try view(acos(0.382)), close = try view(acos(0.395)), high = try view(acos(0.48))
    let poses = [(0.0,0.0),(-1,0),(1,0),(0,-1),(0,1)]
    var results: [String:[String:Int]] = [:]
    for size in [1,2,8,32] {
        for views in [3,5] {
            let extras = try (0..<(size-1)).map { index in
                Array(repeating:try view(.pi/2,axis:index+2),count:views)
            }
            for scenario in ["clean","one","twoViews","twoFrames","twoAngles","strongSingle","persistent","duplicate","tie"] {
                for slot in poses.indices {
                    var existing = Array(repeating:other,count:views)
                    existing[0] = scenario == "strongSingle" ? high : match
                    if scenario == "twoViews" { existing[1] = close }
                    if scenario == "duplicate" || scenario == "tie" { existing = Array(repeating:clean,count:views) }
                    let roster = scenario == "tie" ? Array(extras.prefix(30)) + [existing,existing] : extras + [existing]
                    var run = Exercise()
                    run.scan = CircularEnrollment(gallery:roster)
                    var outcome = "pending"
                    do {
                        for (index,pose) in poses.enumerated() {
                            for i in 0..<8 {
                                let conflict: Bool
                                switch scenario {
                                case "one","twoViews","strongSingle": conflict = index == slot && i == 1
                                case "twoFrames": conflict = index == slot && (i == 1 || i == 2)
                                case "twoAngles": conflict = (index == slot || index == (slot+1)%5) && i == 1
                                case "persistent": conflict = index == slot
                                default: conflict = false
                                }
                                try run.show(pose.0,pose.1,after:205,sample:conflict ? edge : clean)
                            }
                        }
                        if !run.scan.samples.isEmpty {
                            precondition(run.scan.samples.count == 5 && LocalMatch.consistent(run.scan.samples))
                            precondition(!LocalMatch.overlaps(run.scan.samples,gallery:roster))
                            outcome = "saved"
                        }
                    } catch let stop as Retry {
                        precondition(run.scan.samples.isEmpty)
                        outcome = stop.reason
                    }
                    results[scenario,default:[:]][outcome,default:0] += 1
                }
            }
        }
    }
    for name in results.keys.sorted() {
        print(name,results[name]!)
        #if !ENROLLMENT_BASELINE
        let expected = name == "duplicate" ? "enrolled" :
            (name == "tie" || name == "persistent" ? "pending" : "saved")
        precondition(results[name] == [expected:40])
        #endif
    }
}
#if ENROLLMENT_BASELINE
try gallerySweep()
#else
// Each tile is a separately measured face. The smallest face, away from
// the image centre, is closest. Changing detector order must not change it.
#if !RANGE_BASELINE
private func depthOrderChecks() {
    // A padded 640×480 depth plane paired with a larger RGB frame. Vary
    // both the number of observations and the nearest person's position.
    let w = 640, h = 480, stride = w+16
    let bytes = [UInt8](repeating:0,count:3*w*3*h*4)
    var field = [Float](repeating:.nan,count:stride*h)
    var trials = 0
    bytes.withUnsafeBufferPointer { pixels in
        let rgb = RgbFrame(width:3*w,height:3*h,stride:3*w*4,pixels:pixels)
        for count in 2...32 {
            let faces = (0..<count).map { i in
                let center = Point(x:Double(3*(40+(i%8)*80)),y:Double(3*(60+(i/8)*120)))
                return Face(center:center,width:Double(95+i%5*8),yaw:0,marks:[])
            }
            for front in faces.indices {
                for (i,face) in faces.enumerated() {
                    let origin = Int(face.center.x/3)+Int(face.center.y/3)*stride
                    for v in -7...7 {
                        for u in -7...7 {
                            field[origin+v*stride+u] = i == front ? 0.46 : 0.80+Float(i)*0.02
                        }
                    }
                    field[origin] = i == front ? .nan : 0.10
                }
                field.withUnsafeBufferPointer { depth in
                    let surface = DepthSurface(width:w,height:h,stride:stride,pixels:depth,absolute:true)
                    for order in [faces,Array(faces.reversed())] {
                        let picked = ForegroundFace(order,rgb:rgb,surface:surface)
                        precondition(picked?.face.center.x == faces[front].center.x)
                        precondition(picked?.face.center.y == faces[front].center.y)
                        trials += 1
                    }
                }
            }
        }
    }
    print("2~32명 위치 교대·깊이 이상값·역순 검출 \(trials)회 통과")
}

private func foregroundChecks() throws {
    let side = sideLength, count = 5, w = side*count
    var bytes: [UInt8] = []
    for row in 0..<side {
        let start = row*side*4
        for _ in 0..<count { bytes.append(contentsOf:texture[start..<(start+side*4)]) }
    }
    let original = try Vector([1]+Array(repeating:0,count:dim-1))
    let other = try Vector([0,1]+Array(repeating:0,count:dim-2))
    var scan = AttendanceScan(gallery:[[original,original,original],[other,other,other]])
    var enrollment = CircularEnrollment()
    var now: Int64 = 0, calls = 0
    func step(_ depths: [Float], closest: Int?, flat: Int? = nil, absolute: Bool = true,
              x: Double = 0, y: Double = 0, id: Vector? = nil) throws -> LocalMatch? {
        now += 180
        var map = [Float](repeating:.nan,count:w*side)
        var faces: [Face] = []
        for (i,z) in depths.enumerated() {
            let start = i*side
            var marks = TrialAlignment().points.map { Point(x:$0.x+Double(start)+24,y:$0.y+24) }
            marks[2] = Point(x:marks[2].x-7.7*x,y:marks[2].y+4.1*y)
            faces.append(Face(center:Point(x:Double(start+80),y:80),width:i == 4 ? 90:105,
                              yaw:-30*x,marks:marks,height:100,pitch:12*y))
            for v in 0..<side {
                for u in start..<(start+side) {
                    let dx = Double(u)-marks[2].x, dy = Double(v)-marks[2].y
                    let rise = flat == i ? 0.0 : 0.035*exp(-(dx*dx+dy*dy)/120)
                    map[v*w+u] = z-Float(rise)
                }
            }
        }
        let shift = Int(now/180) % max(1,faces.count)
        let ordered = Array(faces[shift...])+Array(faces[..<shift])
        return try bytes.withUnsafeBufferPointer { pixels in
            try map.withUnsafeBufferPointer { field in
                let rgb = RgbFrame(width:w,height:side,stride:w*4,pixels:pixels)
                let depth = DepthSurface(width:w,height:side,stride:w,pixels:field,absolute:absolute)
                let selected = ForegroundFace(ordered,rgb:rgb,surface:depth)
                precondition(selected?.face.center.x == closest.map { faces[$0].center.x })
                try enrollment.frame(ordered,rgb:rgb,surface:depth,now:now) { _ in
                    calls += 1
                    return id ?? original
                }
                let match = try scan.frame(ordered,rgb:rgb,surface:depth,now:now) { _ in
                    calls += 1
                    return id ?? original
                }
                precondition(scan.boxes.count == ordered.count)
                for (face,box) in zip(ordered,scan.boxes) {
                    precondition(box.rect.midX == face.center.x && box.rect.midY == 80)
                    precondition(box.rect.width == face.width && box.rect.height == 100)
                    if let match, face.center.x == selected?.face.center.x {
                        precondition(box.state == (match.reason == .match ? .verified : .rejected))
                    } else { precondition(box.state == .detected) }
                }
                return match
            }
        }
    }
    let group: [Float] = [0.90,0.82,0.66,1.10,0.42]
    for _ in 0..<5 {
        _ = try step([0.50,0.52,0.86],closest:nil)
        _ = try step([0.61,0.61],closest:nil)
        _ = try step([0.61,.nan,0.40],closest:nil)
        _ = try step(group,closest:nil,absolute:false)
        // A flat photo in front must block, never fall through to a live face.
        _ = try step(group,closest:4,flat:4)
    }
    precondition(calls == 0 && enrollment.guide.percent == 0 && scan.status.percent == 0)
    for _ in 0..<2 { _ = try step(group,closest:4) }
    precondition(scan.boxes.allSatisfy { $0.state == .detected })
    let swapped: [Float] = [0.30,0.82,0.66,1.10,0.42]
    let changed = try step(swapped,closest:0,id:other)
    precondition(scan.boxes.count == 5 && scan.boxes.allSatisfy { $0.state == .detected })
    precondition(changed == nil && scan.status.percent == 0 && !enrollment.guide.ready)
    enrollment.restart()
    for _ in 0..<2 { _ = try step(group,closest:4) }
    let identified = try step(group,closest:4)
    precondition(identified?.index == 0 && enrollment.guide.ready)
    precondition(scan.boxes.filter { $0.state == .verified }.map(\.rect) == [CGRect(x:4*side+35,y:30,width:90,height:100)])
    precondition(scan.boxes.filter { $0.state == .detected }.count == 4)
    for _ in 0..<3 { _ = try step(group,closest:4,x:1) }
    let progress = enrollment.guide.percent
    precondition(progress == 40)
    for _ in 0..<3 { _ = try step(swapped,closest:0,id:other) }
    precondition(enrollment.guide.percent == progress && enrollment.samples.isEmpty)
    for _ in 0..<2 { _ = try step(group,closest:4) }
    for (x,y) in [(-1.0,0.0),(0,-1),(0,1)] {
        for _ in 0..<3 { _ = try step(group,closest:4,x:x,y:y) }
    }
    precondition(enrollment.samples.count == 5)
    precondition(enrollment.samples.allSatisfy { $0.similarity(original) > 0.99 })
    _ = try step([],closest:nil)
    precondition(scan.boxes.isEmpty)
    let stranger = try Vector([0,0,1]+Array(repeating:0,count:dim-3))
    for _ in 0..<2 { _ = try step(group,closest:4,id:stranger) }
    let unknown = try step(group,closest:4,id:stranger)
    precondition(unknown?.reason == .unknown)
    precondition(scan.boxes.filter { $0.state == .rejected }.map(\.rect) == [CGRect(x:4*side+35,y:30,width:90,height:100)])
    precondition(scan.boxes.filter { $0.state == .detected }.count == 4)
    scan.reset("다시 시작")
    precondition(scan.boxes.isEmpty)
    print("여러 사람의 거리순 선택·동거리 보류·앞사람 변경과 뒤쪽 대리 인증 차단 통과")
}
depthOrderChecks()
try foregroundChecks()
for size in [CGSize(width:1080,height:1920), CGSize(width:1920,height:1080)] {
    let bounds = CGRect(origin:.zero,size:size)
    let preview = CGRect(x:12,y:34,width:size.width/3,height:size.height/3)
    for width: Double in [93,132,240,420] {
        let face = Face(center:Point(x:360,y:480),width:width,yaw:0,marks:[],height:width*1.2)
        let box = FaceBox(face,within:bounds,state:.detected)!
        let mirrored = box.mirrored(from:size,into:preview)
        precondition(abs(mirrored.midX-(preview.maxX-120)) < 0.001)
        precondition(abs(mirrored.midY-(preview.minY+160)) < 0.001)
        let outline = FaceBox.outline(mirrored,in:preview)!
        precondition(abs(outline.width-width*1.07/3) < 0.001)
        precondition(abs(outline.height-width*1.27/3) < 0.001)
    }
}
print("얼굴별 회색 표시·앞사람 단독 초록/빨강 표시·가로세로 크기와 좌우 반전 검증 통과")
private func overlayProjectionChecks() {
    let views = [CGRect(x:0,y:0,width:390,height:550),
                 CGRect(x:0,y:0,width:900,height:360),
                 CGRect(x:0,y:0,width:644,height:483),
                 CGRect(x:0,y:0,width:735,height:414),
                 CGRect(x:0,y:0,width:940,height:529),
                 CGRect(x:12,y:34,width:320,height:320)]
    for size in [CGSize(width:1080,height:1920), CGSize(width:1920,height:1080),
                 CGSize(width:1280,height:720), CGSize(width:2592,height:1944)] {
        let image = CGRect(origin:.zero,size:size)
        for width: Double in [93,132,240,420] {
            let face = Face(center:Point(x:size.width*0.4,y:size.height*0.55),
                            width:width,yaw:0,marks:[],height:width*1.2)
            for view in views {
                let scale = min(view.width/size.width,view.height/size.height)
                var initial: CGRect?
                for state: FaceBox.State in [.detected,.verified,.rejected] {
                    let box = FaceBox(face,within:image,state:state)!
                    let frame = FaceOverlay(size:size,boxes:[box])
                    let rect = frame.outline(at:0,in:view)!
                    precondition(abs(rect.midX - (view.midX+size.width*0.1*scale)) < 0.001)
                    precondition(abs(rect.midY - (view.midY+size.height*0.05*scale)) < 0.001)
                    precondition(abs(rect.width - width*scale*1.07) < 0.001)
                    precondition(abs(rect.height - width*scale*1.27) < 0.001)
                    if let initial { precondition(initial == rect) }
                    initial = rect
                    precondition(frame.outline(at:0,in:.zero) == nil)
                }
            }
        }
        let partial = Face(center:Point(x:330,y:0),width:160,yaw:0,marks:[],height:190)
        let valid = Face(center:Point(x:600,y:500),width:120,yaw:0,marks:[],height:145)
        let boxes = FaceBox.detections([partial,valid],in:image,subject:0,state:.verified)
        let frame = FaceOverlay(size:size,boxes:boxes)
        precondition(frame.outline(at:0,in:views[0]) == nil)
        precondition(frame.outline(at:1,in:views[0]) != nil && boxes[1].state == .detected)
        precondition(FaceOverlay(size:.zero,boxes:boxes).outline(at:1,in:views[0]) == nil)
    }
}
overlayProjectionChecks()
print("화면 전환, 종횡비 유지, 검출·인증 결과 일치, 가장자리 잘림 검증 통과")
private func liveFeedbackChecks() {
    let size = CGSize(width:1080,height:1920)
    let bounds = CGRect(origin:.zero,size:size)
    func visitor(_ x: Double, _ width: Double = 140) -> Face {
        Face(center:Point(x:x,y:480),width:width,yaw:0,marks:[],height:width*1.2)
    }
    let other = visitor(820,90)
    for result: FaceBox.State in [.verified,.rejected] {
        let boxes = FaceBox.detections([visitor(300),other],in:bounds,subject:0,state:result)
        var feedback = FaceFeedback(size:size,boxes:boxes)!
        precondition(feedback.verified == (result == .verified))
        precondition(FaceFeedback(size:size,boxes:[boxes[0],boxes[0]]) == nil)
        precondition(FaceFeedback(size:size,boxes:[boxes[1]]) == nil)
        for frame in 1...12 {
            let x = 300 + Double(frame)*10, width = 140 + Double(frame)*2
            let person = visitor(x,width)
            feedback.follow(frame.isMultiple(of:2) ? [person,other] : [other,person])
            let colored = feedback.boxes.filter { $0.state == result }
            precondition(colored.count == 1 && colored[0].rect.midX == x && colored[0].rect.width == width)
            precondition(feedback.boxes.filter { $0.state == .detected }.count == 1)
        }
        feedback.follow([visitor(410),visitor(430)])
        precondition(feedback.boxes.allSatisfy { $0.state == .detected })
        feedback.follow([visitor(420)])
        precondition(feedback.boxes[0].state == .detected)
        for lost in [[],[other],[visitor(300,75)]] {
            var track = FaceFeedback(size:size,boxes:boxes)!
            track.follow(lost)
            precondition(track.boxes.allSatisfy { $0.state == .detected })
            track.follow([visitor(300)])
            precondition(track.boxes[0].state == .detected)
        }
    }
}
liveFeedbackChecks()
print("결과 표시 중 이동·크기 변경·교차·추적 손실과 재등장 검증 통과")
// Exercise the capture scheduler separately from Vision and camera latency.
private func probeSchedule(hz: Int64, adaptive: Bool) -> [Int64] {
    var frames: [Int64] = [0]
    var last: Int64 = 0
    for tick in 1...hz {
        let now = tick*1000/hz
        let since = now-frames.last!
        let due = adaptive
            ? AttendanceScan.shouldProcess(elapsed:now-last,sinceProbe:since,collectingDepth:false)
            : now-last >= 90
        guard due else { continue }
        last = now
        if since >= 180 { frames.append(now) }
        if frames.count == 3 { break }
    }
    return frames
}
for hz: Int64 in [15,24,30,60] {
    let before = probeSchedule(hz:hz,adaptive:false)
    let after = probeSchedule(hz:hz,adaptive:true)
    precondition(after.count == 3 && after[1] >= 180 && after[2]-after[1] >= 180)
    precondition(after[2] <= before[2])
    if hz == 15 { precondition(after == [0,200,400]) }
    print("표본 수집",hz,"Hz",before,after)
}
precondition(!AttendanceScan.shouldProcess(elapsed:64,sinceProbe:nil,collectingDepth:true))
precondition(AttendanceScan.shouldProcess(elapsed:65,sinceProbe:nil,collectingDepth:true))
precondition(!AttendanceScan.shouldProcess(elapsed:65,sinceProbe:179,collectingDepth:true))
#endif
if CommandLine.arguments.contains("--conflicts") {
    try gallerySweep()
    exit(0)
}

var passed = 0, total = 0, baselinePassed = 0
try frontalChecks()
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
#if RANGE_BASELINE
try stopped.show(fault:.crowd)
precondition(stopped.scan.guide.percent == 0 && stopped.scan.samples.isEmpty)
#else
// A second face must not cancel an established enrollment, nor can either
// visitor simply continue filling the ring from a side view.
let heldCalls = stopped.calls
for _ in 0..<5 { try stopped.show(fault:.crowd) }
precondition(stopped.calls == heldCalls && stopped.scan.status.interrupted)
precondition(stopped.scan.guide.counts[.right] == 1 && stopped.scan.samples.isEmpty)
for _ in 0..<4 { try stopped.show(after:180,fault:.otherPerson) }
try stopped.show(after:180)
try stopped.show(after:180,fault:.otherPerson)
try stopped.show(after:180)
try stopped.show(1,0,after:180)
precondition(stopped.scan.guide.counts[.right] == 1 && stopped.scan.samples.isEmpty)
try stopped.show(after:180,fault:.crowd)
try stopped.show(after:180)
try stopped.show(after:590)
try stopped.show(after:80)
precondition(stopped.scan.status.interrupted)
try stopped.show(after:100)
precondition(!stopped.scan.status.interrupted && stopped.scan.guide.counts[.right] == 1)
for _ in 0..<2 { try stopped.show(1,0,after:180) }
precondition(stopped.scan.guide.counts[.right] == 3)
stopped.scan.cameraRotated()
try stopped.show(-1,0,after:180)
try stopped.show(after:180,fault:.otherPerson)
precondition(stopped.scan.guide.percent == 40 && stopped.scan.samples.isEmpty)
try stopped.show(after:180)
let rechecks = stopped.calls - 6
precondition(rechecks >= 8)
try stopped.arc(degrees:45,duration:4000,interval:100,reverse:false)
stopped.verify(rechecks:rechecks)
for rotate in [false,true] {
    var starting = Exercise()
    try starting.show(after:180)
    try starting.show(after:180)
    precondition(starting.scan.guide.front == 2)
    if rotate { starting.scan.cameraRotated() } else { try starting.show(fault:.crowd) }
    precondition(starting.scan.guide.front == 0 && starting.scan.samples.isEmpty)
}
print("여러 얼굴 감지 직후 수집 중단·원래 회원 재확인·기기 회전 후 이어찍기 통과")
#endif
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
private func fastPasses(duration: Int64) throws -> Int {
    var recovered = 0
    for angle in stride(from:0,to:360,by:45) {
        for reverse in [true,false] {
            var run = Exercise()
            try run.start()
            try run.arc(degrees:Double(angle),duration:duration,interval:100,reverse:reverse,drop:true)
            let missing = run.scan.guide.missing
            if !missing.isEmpty {
                precondition(run.scan.samples.isEmpty)
                recovered += 1
            }
            let poses: [HeadTurn:(Double,Double)] = [.left:(-1,0),.right:(1,0),.up:(0,-1),.down:(0,1)]
            for side in missing.reversed() {
                let (x,y) = poses[side]!
                for radius in [0.96,1.02,0.89] {
                    try run.show(x*radius,y*radius,after:175)
                }
            }
            run.verify()
        }
    }
    return recovered
}
// A 1.6 s sweep can now finish directly. At 0.9 s, fewer than the
// required twelve side exposures fit, so every run must exercise recovery.
let rushed = try fastPasses(duration:900)
precondition(rushed == 16)
print("0.9초 회전 후 보완",rushed,"회 · 1.6초 회전 후 보완",try fastPasses(duration:1600),"회")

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

var early = Exercise()
try early.show(after:100)
try early.show(after:79)
precondition(early.scan.guide.front == 1)
try early.show(after:1)
try early.show(after:115)
precondition(early.scan.guide.front == 2)
try early.show(after:1)
precondition(early.scan.guide.ready && early.calls == 3)
var ordinary = TrialTake()
_ = try ordinary.consider([],quality:1,time:100,anchor:nil) { _ in
    try Vector([1]+Array(repeating:0,count:dim-1))
}
precondition(!ordinary.canSample(at:259) && ordinary.canSample(at:260))

// A conflicted frame must never be part of a take. Count distinct observations,
// not the number of stored angles that look similar to a single camera frame.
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
    // A single observation must never vote twice, even if it resembles many views.
    let duplicate = [[near,near,near]]
    func blocked(_ gate: inout EnrollmentComparison, _ v: Vector, _ time: Int64,
                 _ roster: [[Vector]], _ direction: HeadTurn? = nil) throws {
        let accepted = try gate.accepts(v,at:time,turn:direction,in:roster)
        precondition(!accepted)
    }
    func detects(_ gate: inout EnrollmentComparison, at time: Int64) throws {
        do {
            _ = try gate.accepts(near,at:time,turn:nil,in:duplicate)
            preconditionFailure("A corroborated duplicate was not detected")
        } catch let error as Retry { precondition(error.reason == "enrolled") }
    }
    var gate = EnrollmentComparison()
    try blocked(&gate,near,0,duplicate)
    try blocked(&gate,near,179,duplicate)
    try blocked(&gate,near,180,duplicate)
    try blocked(&gate,near,181,duplicate)
    try detects(&gate,at:360)
    for roster in [gallery,[[known,known,other]],[[try feature(0.50,0.866),other,other]],
                   [[known,known,known]],duplicate+duplicate] {
        var uncertain = EnrollmentComparison()
        for i in 0..<8 { try blocked(&uncertain,near,Int64(i)*180,roster) }
    }
    var side = EnrollmentComparison()
    for i in 0..<4 { try blocked(&side,near,Int64(i)*180,duplicate,.up) }
    for i in [720,900,1500,1690] { try blocked(&side,near,Int64(i),duplicate) }
    try detects(&side,at:1870)
    var persistent = EnrollmentComparison()
    for i in 0...10 { try blocked(&persistent,near,Int64(i)*200,gallery) }
    precondition(persistent.needsHelp(at:2000))
    let resumed = try persistent.accepts(clear,at:2200,turn:nil,in:gallery)
    precondition(resumed && !persistent.needsHelp(at:2200))
    var malformed = EnrollmentComparison()
    do {
        _ = try malformed.accepts(clear,at:0,turn:nil,in:[[near]])
        preconditionFailure("Malformed gallery was used")
    } catch let issue as Retry { precondition(issue.reason == "store") }
    // A fresh attempt and a multi-face reset must retain the existing gallery.
    var attempt = Exercise()
    attempt.scan = CircularEnrollment(gallery:duplicate)
    try attempt.show(fault:.crowd)
    for _ in 0..<2 { try attempt.show(after:200) }
    attempt.scan.restart()
    precondition(attempt.scan.guide.percent == 0 && attempt.scan.samples.isEmpty)
    for _ in 0..<2 { try attempt.show(after:200) }
    do {
        try attempt.show(after:200)
        preconditionFailure("A real duplicate was not stopped")
    } catch let error as Retry {
        precondition(error.reason == "enrolled" && attempt.scan.samples.isEmpty)
        precondition(attempt.scan.subjectIndex == 0)
    }
    var restarted = Exercise()
    try restarted.start()
    try restarted.show(1,0,after:200)
    precondition(restarted.scan.guide.percent > 20)
    restarted.scan.restart()
    precondition(restarted.scan.guide.percent == 0 && !restarted.scan.guide.ready)
    try restarted.start()
    precondition(restarted.scan.guide.percent == 20)

    // If the original visitor steps away, a previously registered member
    // stepping into the preview cannot take over or trigger a duplicate.
    var interrupted = Exercise()
    interrupted.scan = CircularEnrollment(gallery:[[other,other,other]])
    try interrupted.start()
    try interrupted.show(after:1250,fault:.noFace)
    for _ in 0..<5 { try interrupted.show(after:200,sample:other) }
    precondition(interrupted.scan.guide.percent == 20 && interrupted.scan.samples.isEmpty)
    try interrupted.show(after:200,sample:near)
    precondition(interrupted.scan.guide.ready && !interrupted.scan.status.interrupted)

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
print("촬영 재시작·회원 교체 방지·일시적 충돌 복구·중복 및 불확실한 얼굴의 저장 차단 통과")
#endif
