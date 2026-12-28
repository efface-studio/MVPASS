// Mathematical depth controls only. Neither a real camera nor an identity test.
// Input is a padded native crop. RGB provides deterministic texture; the
// embedding closure always returns the same vector so any depth error is visible.
import Foundation

struct Noise {
    var state: UInt64 = 0xC10993
    mutating func next() -> Double {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return Double(state >> 32)/Double(UInt32.max) - 0.5
    }
}
var noise = Noise()
var attemptID: UInt64 = 0
// Use the second path for evaluation only. Change the starting phase, the
// motion direction, the subpixel lattice and the shape of the oval together.
let alternate = CommandLine.arguments.contains("--alternate")
let seed: UInt64 = alternate ? 0xB2354D : 0xC10993
let sensor = 80, row = 89, width = 240
var colors = [UInt8](repeating:128,count:width*width*4)
for i in stride(from:0,to:colors.count,by:4) {
    colors[i+1] = noise.next() > 0 ? 228 : 28
    colors[i+3] = 255
}
let vector = try Vector([1] + Array(repeating:0,count:dim-1))
let views = Array(repeating:vector,count:5)
let standard = TrialAlignment().points
let eyeDistance = hypot(standard[1].x-standard[0].x,standard[1].y-standard[0].y)
enum Surface: String, CaseIterable {
    case plane, cylinder, spike, frozen, missing, oval
}

struct Counts: Encodable {
    var attempts = 0, frames = 0, ready = 0, extracted = 0, completed = 0
}

func attempt(_ shape: Surface, span: Double, angle: Double, range: Double, slope: Double,
             contrast: Double, noiseLevel: Double, roll: Double, offset: Double, lift: Double,
             speed: Double? = nil, counts: inout Counts) throws {
    // Prior decisions can stop at different frames. Do not let their
    // consumption of the RNG change the next pair of inputs.
    attemptID += 1
    noise.state = seed &+ attemptID &* 6364136223846793005
    var scan = AttendanceScan(gallery:[views])
    counts.attempts += 1
    let phase = noise.next()
    let cosA = cos(angle), sinA = sin(angle)
    let dx = cos(roll), dy = sin(roll)
    var cells = [Float](repeating:.nan,count:sensor*row)
    let rows = speed == nil ? 29...51 : 18...62
    let columns = speed == nil ? 24...56 : 15...65
    for tick in 0..<(speed == nil ? 12 : 20) {
        let step = speed.map { Double(tick-8)*$0 } ?? Double(tick <= 5 ? tick-3 : 7-tick)
        let u = alternate ? -0.78*step : step
        let v = alternate ? 0.47*step : 0
        let x = 40 + u + phase, y = 40.0 + v - phase/2
        var marks = standard.map { point -> Point in
            let a = (point.x-standard[2].x)*span/eyeDistance
            let b = (point.y-standard[2].y)*span/eyeDistance
            return Point(x:3*(x+a*dx-b*dy),y:3*(y+a*dy+b*dx))
        }
        let cx = x + (offset*dx-lift*dy)*span, cy = y + (offset*dy+lift*dx)*span
        marks[2] = Point(x:3*cx,y:3*cy)
        let face = Face(center:Point(x:x*3,y:y*3-13),width:93,yaw:offset*160,
                        marks:marks,height:112,pitch:lift*200)

        for j in rows {
            for i in columns {
                let a = Double(i)-cx+(shape == .frozen ? u : 0)
                let b = Double(j)-cy+(shape == .frozen ? v : 0)
                let across = a*cosA+b*sinA, along = b*cosA-a*sinA
                let relief: Double
                switch shape {
                case .plane: relief = 0
                case .spike: relief = a*a+b*b < 2.25 ? contrast : 0
                case .cylinder: relief = contrast*exp(-across*across/(0.15*span*span))
                case .frozen, .missing, .oval:
                    let ratio = alternate ? 1.16 : 0.8
                    relief = contrast*exp(-(across*across+ratio*along*along)/(0.15*span*span))
                }
                let jitter = noiseLevel*(noise.next()+noise.next()+noise.next())
                let value = 1/(1/range+slope*(a-0.3*b))-relief+jitter
                cells[j*row+i] = shape == .missing && b > -0.5 && b < 1.5 ? .nan : Float(Float16(value))
            }
        }
        let decision: LocalMatch? = try colors.withUnsafeBufferPointer { bytes in
            let rgb = RgbFrame(width:width,height:width,stride:width*4,pixels:bytes)
            return try cells.withUnsafeBufferPointer { buffer in
                let depth = DepthSurface(width:sensor,height:sensor,stride:row,pixels:buffer)
                if span < 10 {
                    precondition(depth.evidence(face,videoWidth:width,videoHeight:width) == .tooSmall)
                }
                return try scan.frame([face],rgb:rgb,surface:depth,now:Int64(tick*100)) { _ in
                    counts.extracted += 1
                    return vector
                }
            }
        }
        counts.frames += 1
        if scan.depthCheck == .relief { counts.ready += 1 }
        if decision != nil {
            counts.completed += 1
            break
        }
    }
}

// The first two spans need actual translation. For larger spans there is
// no such requirement, so test stationary and curved targets separately.
if CommandLine.arguments.contains("--gentle") {
    for span in [9.1,9.6,10.1,11.5,13.8] {
        for speed in [0.0,0.35,0.8,1.2] {
            for shape in [Surface.oval,.plane,.frozen,.cylinder,.missing,.spike] {
                var counts = Counts()
                for range in [1.0,1.5,2.0] {
                    for index in 0..<24 {
                        let angle = Double(index%12)*Double.pi/12
                        try attempt(shape,span:span,angle:angle,range:range,slope:[-0.001,0,0.001][index%3],
                                    contrast:[0.016,0.024,0.030][index/2%3],noiseLevel:[0.001,0.003][index%2],
                                    roll:Double(index%5-2)*0.07,offset:[-0.12,0,0.12][index/4%3],
                                    lift:[-0.03,0.03][index%2],speed:speed,counts:&counts)
                    }
                }
                print(span,speed,shape.rawValue,counts.attempts,counts.completed,counts.ready,counts.extracted)
                if span < 10 && (shape != .oval || speed == 0) { precondition(counts.ready == 0) }
                if shape == .plane || shape == .spike { precondition(counts.completed == 0) }
                #if !ENROLLMENT_BASELINE
                if shape == .cylinder { precondition(counts.completed == 0) }
                if !alternate && span < 10 && speed > 0 && shape == .oval {
                    precondition(counts.completed == counts.attempts)
                }
                #endif
            }
        }
    }
    exit(0)
}

var report = [String:Counts]()
for shape in Surface.allCases {
    for span in (alternate ? [8.7,9.1,9.6] : [8.8,9.3,9.8]) {
        for noiseLevel in [0.0,0.001,0.002,0.004,0.008] {
            var counts = Counts()
            for range in (alternate ? [0.63,0.92,1.37,1.85] : [0.5,1.0,1.5,2.0]) {
                for index in 0..<60 {
                    let angle = (Double(index%12)+(alternate ? 0.5 : 0))*Double.pi/12
                    let offset = [-0.18,0,0.18][(index/4)%3]
                    let lift = [-0.05,0,0.05][(index/3)%3]
                    try attempt(shape,span:span,angle:angle,range:range,
                                slope:[-0.0025,0,0.0025][index/7%3],
                                contrast:[0.012,0.020,0.030][index/5%3],noiseLevel:noiseLevel,
                                roll:Double(index%5-2)*0.10,offset:offset,lift:lift,counts:&counts)
                }
            }
            let key = "\(shape.rawValue)/\(span)/\(Int(noiseLevel*1000))"
            report[key] = counts
        }
    }
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
FileHandle.standardOutput.write(try encoder.encode(report))
if report.contains(where:{ !$0.key.hasPrefix("oval/") && $0.value.ready > 0 }) { exit(1) }
