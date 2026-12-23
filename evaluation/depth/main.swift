// Repeatable geometry experiment. This is not a biometric or camera test.
// Optical assumptions below are explicit and not inferred from iPhone specs.
import Foundation

struct Noise {
    var state: UInt64 = 17013
    mutating func next() -> Double {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return Double(state >> 32) / Double(UInt32.max) - 0.5
    }
}
var noise = Noise()
let sidePixels = 104 // Crop at native depth resolution, never upsampled.
let focal = 640.0/(2*tan(74.0 * .pi/360))
let settings = TrialAlignment()

func sample(_ span: Double, offset: Double, roll: Double, range: Double,
            amplitude: Double, slope: Double, noiseLevel: Double, phase: Double) -> (Face,[Float]) {
    let x = 52 + phase, y = 52 - phase*0.45
    let k = span/35.2372
    var marks = settings.points.map { point -> Point in
        let a = (point.x-56.0252)*k, b = (point.y-71.7366)*k
        return Point(x:x+a*cos(roll)-b*sin(roll),y:y+a*sin(roll)+b*cos(roll))
    }
    let cx = x+offset*span*cos(roll), cy = y+offset*span*sin(roll)
    marks[2] = Point(x:cx,y:cy)
    let face = Face(center:Point(x:x,y:y),width:span*2.3,yaw:offset*150,marks:marks)
    var values = [Float](repeating:.nan,count:sidePixels*sidePixels)
    // Every sampled patch is inside this crop for all spans in this experiment.
    let radius = min(51,Int(span)+4)
    for row in (52-radius)...(52+radius) {
        for col in (52-radius)...(52+radius) {
            let u = Double(col)-cx, v = Double(row)-cy
            let plane = 1/(1/range + u*slope + v*slope*0.3)
            let curve = amplitude == 0 ? 0 : amplitude*exp(-(u*u+v*v)/(span*span*0.15))
            let signal = plane - curve + noiseLevel*(noise.next()+noise.next()+noise.next())
            values[row*sidePixels+col] = Float(Float16(signal))
        }
    }
    return (face,values)
}

func section(_ face: Face, _ depths: [Float], offAxis: Bool) -> DepthEvidence {
    depths.withUnsafeBufferPointer {
        DepthSurface(width:sidePixels,height:sidePixels,stride:sidePixels,pixels:$0)
            .evidence(face,videoWidth:sidePixels,videoHeight:sidePixels,sideView:offAxis)
    }
}

var planeFrames = 0, confirmedPlanes = 0, immediate = 0, weak = 0
for range in [0.45,0.65,0.90,1.1,1.25,1.5,2.0] {
    for samples in [10.2,11.6,12.7,13.8,14.25,17.0,21.0,26.0,35.0,48.0] {
        for offset in [-0.18,0.0,0.18] {
            for intensity in [0.0,0.001,0.002,0.004,0.008] {
                for slope in [-0.0025,0.0,0.0025] {
                    var track = DepthTrack()
                    for index in 0..<12 {
                        let (face,map) = sample(samples,offset:offset,roll:Double(index%3-1)*0.09,
                                                range:range,amplitude:0,slope:slope,noiseLevel:intensity,
                                                phase:Double(index%4)*0.23)
                        let evidence = section(face,map,offAxis:offset != 0)
                        if evidence == .relief { immediate += 1 }
                        if evidence == .subtle { weak += 1 }
                        if track.confirm(evidence,face:face,now:Int64(index*100)) == .relief { confirmedPlanes += 1 }
                        planeFrames += 1
                    }
                }
            }
        }
    }
}

var rows = [[String:Any]]()
var episode: UInt64 = 0
for range in [0.5,1.0,1.5,2.0] {
    for yaw in [-30.0,0,30.0] {
        let span = focal*0.063*cos(yaw * .pi/180)/range
        var passed = 0, attempts = 0
        for index in 0..<60 {
            // Each geometry starts with the same noise in both binaries,
            // regardless of how soon the preceding decision completed.
            episode += 1
            noise.state = 17013 &+ episode &* 6364136223846793005
            let amplitude = [0.012,0.020,0.030][index%3]
            let slope = (yaw/30)*0.001
            let noiseLevel = [0.0,0.001,0.002,0.004][index/3%4]
            var track = DepthTrack(), samples = 0
            var last = -2
            for tick in 0..<12 {
                let (face,map) = sample(span,offset:yaw/160,roll:Double(index%5-2)*0.04,
                                        range:range,amplitude:amplitude,slope:slope,noiseLevel:noiseLevel,
                                        phase:Double(index%7)/7+Double(tick%3)*0.1)
                let evidence = section(face,map,offAxis:yaw != 0)
                let result = track.confirm(evidence,face:face,now:Int64(tick*100))
                if [.flat,.format,.tooSmall].contains(result) || tick-last > 5 { samples = 0; last = tick-2 }
                if result == .relief && tick-last >= 2 { samples += 1; last = tick }
                if samples >= 3 { break }
            }
            if samples >= 3 { passed += 1 }
            attempts += 1
        }
        rows.append(["range":range,"yaw":yaw,"eyes_px":span,"passed":passed,"attempts":attempts])
    }
}
let report: [String:Any] = ["source":"simulated_depth_only","rows":rows,"plane_frames":planeFrames,
    "immediate":immediate,"weak":weak,"confirmed":confirmedPlanes]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:report,options:[.sortedKeys]))
