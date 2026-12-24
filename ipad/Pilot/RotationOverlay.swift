import SwiftUI

/// The ring is feedback, never an alignment gate. Keep the entire camera
/// preview visible, including for a face near the edge of the image.
struct RotationOverlay: View {
    let guide: RotationGuide
    @Environment(\.accessibilityReduceMotion) private var reduced
    private let turns: [HeadTurn] = [.right, .down, .left, .up]

    var body: some View {
        GeometryReader { bounds in
            let diameter = min(bounds.size.width,bounds.size.height)
            let radius = diameter * 0.414
            let thickness = max(6,diameter * 0.033)
            let margin = min(diameter/2,radius+max(19,thickness*1.6))
            let center = CGPoint(
                x:max(margin,min(bounds.size.width-margin,bounds.size.width*guide.center.x)),
                y:max(margin,min(bounds.size.height-margin,bounds.size.height*guide.center.y))
            )
            ZStack {
                Canvas { context, _ in
                    for (i, turn) in turns.enumerated() {
                        let collected = guide.counts[turn,default:0]
                        // Fill outwards from the center of each sector.
                        // Six ticks represent one accepted sample.
                        for tick in 0..<18 {
                            let filled = abs(2*tick - 17) < 6*collected
                            let a = (Double(i)*90 + (Double(tick)-8.5)*4.8) * .pi / 180
                            let dx = CGFloat(cos(a)), dy = CGFloat(sin(a))
                            func point(_ offset: CGFloat) -> CGPoint {
                                CGPoint(x:center.x + dx*(radius+offset),y:center.y + dy*(radius+offset))
                            }
                            var stroke = Path()
                            stroke.move(to:point(0))
                            stroke.addLine(to:point(thickness * (filled ? 1.2 : 0.82)))
                            let weight = max(2,diameter*0.011)
                            context.stroke(stroke,with:.color(.black.opacity(0.34)),
                                           style:StrokeStyle(lineWidth:weight+2,lineCap:.round))
                            context.stroke(stroke,with:.color(filled ? .mint : .white.opacity(0.86)),
                                           style:StrokeStyle(lineWidth:weight,lineCap:.round))
                        }
                    }
                }
                if let angle = guide.marker {
                    let distance = radius - thickness
                    let position = CGPoint(x:center.x+distance*CGFloat(cos(angle)),
                                           y:center.y+distance*CGFloat(sin(angle)))
                    Circle().fill(.white)
                        .overlay { Circle().strokeBorder(Palette.blue,lineWidth:3) }
                        .frame(width:17,height:17)
                        .position(position)
                        .animation(reduced ? nil : .linear(duration:0.075),value:position)
                }
                if let cue = guide.cue, let index = turns.firstIndex(of:cue) {
                    let a = Double(index) * .pi / 2
                    Image(systemName:"arrow." + cue.rawValue)
                        .font(.system(size:18,weight:.bold)).foregroundStyle(.white)
                        .frame(width:34,height:34)
                        .background(Palette.blue,in:Circle())
                        .overlay { Circle().strokeBorder(.white,lineWidth:1.5) }
                        .position(x:center.x+radius*CGFloat(cos(a)),y:center.y+radius*CGFloat(sin(a)))
                }
            }
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }
}
