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

private func completes(eyeSpan: Double, horizontal: Double, vertical: Double,
                       phase: Double, rate: Double, reverse: Bool, hasPitch: Bool) throws -> Bool {
    var run = CircularEnrollment()
    let distance = 0.67
    let focal = eyeSpan*distance/0.063
    for i in 0...Int(4.5*rate) {
        let t = Double(i)/rate
        let angle = phase + (reverse ? 1.0 : -1.0)*2 * .pi*(t-0.6)/3.9
        let sweep = min(1,max(0,(t-0.5)/0.1))
        let yaw = horizontal*sweep*cos(angle)+0.8*sin(Double(i))
        let pitch = vertical*sweep*sin(angle)+0.5*sin(Double(i)*0.93)
        let ya = yaw * .pi/180, pa = pitch * .pi/180
        let cx = 179+13*cos(2.5*t), cy = 165+14*sin(3.3*t)

        // Rotate first in 3D, then apply perspective. Neither the projected
        // nose displacement nor cheek gradients are supplied to the detector.
        func project(_ x: Double, _ y: Double, _ z: Double) -> Point {
            let u = x*cos(ya)-z*sin(ya), w = x*sin(ya)+z*cos(ya)
            let v = y*cos(pa)-w*sin(pa), depth = distance+w*cos(pa)+y*sin(pa)
            return Point(x:cx+focal*u/depth,y:cy+focal*v/depth)
        }
        let marks = [
            project(-0.0315,-0.033,0),project(0.0315,-0.033,0),
            project(0,0,-0.023),project(-0.025,0.036,-0.005),project(0.025,0.036,-0.005)
        ]
        let face = Face(center:Point(x:cx,y:cy),width:eyeSpan*2.4,yaw:yaw,marks:marks,
                        height:eyeSpan*2.8,pitch:hasPitch ? pitch : nil)
        var samples = [Float](repeating:0,count:depthWidth*depthWidth)
        for row in 0..<depthWidth {
            let py = Double(row*3), dy = py-marks[2].y
            for col in 0..<depthWidth {
                let px = Double(col*3), dx = px-marks[2].x
                let plane = distance/(1-((px-cx)*tan(ya)+(py-cy)*tan(pa))/focal)
                let ridge = 0.024*exp(-(dx*dx+dy*dy*0.66)/(0.097*eyeSpan*eyeSpan))
                let noise = 0.0006*cos(Double(row*11+col*17+i))
                samples[row*depthWidth+col] = Float(plane-ridge+noise)
            }
        }
        let now = Int64((t*1000).rounded())
        try samples.withUnsafeBufferPointer { pixels in
            let map = DepthSurface(width:depthWidth,height:depthWidth,stride:depthWidth,pixels:pixels)
            try texture.withUnsafeBufferPointer { bytes in
                let rgb = RgbFrame(width:width,height:width,stride:width*4,pixels:bytes)
                try run.frame([face],rgb:rgb,surface:i%15 == 7 ? nil : map,now:now) { _ in fixed }
            }
        }
        if run.status.step == .registered {
            precondition(run.samples.count == 5 && run.guide.percent == 100)
            return true
        }
    }
    return false
}

var passed = 0
for yaw in [21.0,30.0] {
    for pitch in [9.0,14.0] {
        var count = 0
        for span in [54.0,76.0,102.0] {
            for (phase,rate) in [(0.0,30.0),(1.2,24.0)] {
                for reverse in [true,false] {
                    for hasPitch in [true,false] {
                        if try completes(eyeSpan:span,horizontal:yaw,vertical:pitch,
                                         phase:phase,rate:rate,reverse:reverse,hasPitch:hasPitch) {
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
