import SwiftUI

/// A camera-free idle illustration. No progress is implied until real frames arrive.
struct IdleFace: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @State private var began = Date()

    var body: some View {
        Group {
            if reduceMotion || phase != .active || ProcessInfo.processInfo.isLowPowerModeEnabled {
                FaceGlyph(elapsed: 0)
            } else {
                TimelineView(.animation(minimumInterval: 1.0/24)) { frame in
                    FaceGlyph(elapsed: frame.date.timeIntervalSince(began))
                }
            }
        }.aspectRatio(1,contentMode: .fit).accessibilityHidden(true)
    }
}

struct FaceGlyph: View {
    let elapsed: Double

    var body: some View {
        Canvas { ctx, size in
            let t = max(0,elapsed).truncatingRemainder(dividingBy: 7.8)
            let scale = min(size.width,size.height)/200
            ctx.translateBy(x: size.width/2,y: size.height/2)
            ctx.scaleBy(x: scale,y: scale)
            func ease(_ x: Double) -> Double {
                let v = min(1,max(0,x))
                return v*v*(3-2*v)
            }
            func pulse(_ start: Double,_ peak: Double,_ end: Double) -> Double {
                ease((t-start)/(peak-start)) - ease((t-peak)/(end-peak))
            }
            let yaw = 0.30*(pulse(0.6,1.6,2.65)-pulse(2.5,3.6,4.7))
            let nod = 0.13*pulse(4.85,5.26,5.75)
            let blink = max(pulse(2.26,2.36,2.49),pulse(5.16,5.26,5.39))
            let smile = pulse(4.52,5.70,7.12)
            let blue = Palette.blue
            let tint = Color(red: 0.32,green: 0.55,blue: 1)
            func project(_ x: Double, _ y: Double, _ z: Double) -> CGPoint {
                let a = x*cos(yaw)+z*sin(yaw), b = z*cos(yaw)-x*sin(yaw)
                let depth = b*cos(nod)-y*sin(nod)
                let k = 310/(360-depth)
                return CGPoint(x:a*k,y:(y*cos(nod)+b*sin(nod))*k)
            }
            var corners = Path()
            for sx in [-1.0,1.0] {
                for sy in [-1.0,1.0] {
                    corners.move(to: CGPoint(x: sx*43,y: sy*81))
                    corners.addLine(to: CGPoint(x:sx*56,y:sy*81))
                    corners.addCurve(to: CGPoint(x:sx*81,y:sy*56),
                                     control1: CGPoint(x:sx*73,y:sy*81),control2: CGPoint(x:sx*81,y:sy*73))
                    corners.addLine(to: CGPoint(x:sx*81,y:sy*43))
                }
            }
            ctx.stroke(corners,with:.color(blue),style: .init(lineWidth:6.4,lineCap:.round))
            // Perspective landmarks stay on the same curved surface as the features.
            for row in -7...7 {
                for column in -7...7 {
                    let u = Double(column)/8, v = Double(row)/8
                    let r = u*u+v*v
                    guard r <= 0.99, r > 0.42 else { continue }
                    let pt = project(66*u,74*v,62*sqrt(1-r))
                    let radius = 1.75-0.6*r
                    let dot = CGRect(x:pt.x-radius,y:pt.y-radius,width:2*radius,height:2*radius)
                    ctx.fill(Path(ellipseIn:dot), with:.color(tint.opacity(0.25+0.42*(1-r))))
                }
            }
            var eyes = Path()
            for sign in [-1.0,1.0] {
                let opening = (1-blink)*5.8
                eyes.move(to:project(26*sign - 2.2*blink,-15-opening,54))
                eyes.addLine(to:project(26*sign + 2.2*blink,-15+opening+0.01,54))
            }
            ctx.stroke(eyes,with:.color(blue),style:.init(lineWidth: 7.2-3.2*blink,lineCap:.round))
            var nose = Path()
            nose.move(to:project(1,-12,60))
            nose.addCurve(to:project(-4,9,67),control1:project(2,7,70),control2:project(5,9,70))
            ctx.stroke(nose,with:.color(blue),style:.init(lineWidth:4.7,lineCap:.round))
            var mouth = Path()
            let length = 20+4*smile
            mouth.move(to:project(-length,26-2*smile,49))
            mouth.addCurve(to:project(length,26-2*smile,49),
                           control1:project(-11,36+4*smile,54),control2:project(11,36+4*smile,54))
            ctx.stroke(mouth,with:.color(blue),style:.init(lineWidth:5.0,lineCap:.round))
        }
    }
}
