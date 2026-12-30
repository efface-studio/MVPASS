import SwiftUI

/// One fixed guide. Only samples accepted by the enrollment flow fill its arcs.
struct RotationOverlay: View {
    let guide: RotationGuide
    @Environment(\.accessibilityReduceMotion) private var reduced
    static let accepted = Color(red:0.32,green:0.96,blue:0.76)
    #if MVPASS_FACE_CHECK
    private let outerShade = Color.black.opacity(0.55)
    #else
    private let outerShade = Color.white.opacity(0.25)
    #endif
    private let turns: [HeadTurn] = [.right,.down,.left,.up]

    var body: some View {
        GeometryReader { bounds in
            let diameter = min(bounds.size.width,bounds.size.height)*0.83
            let line = min(8,max(4,diameter*0.015))
            let center = CGPoint(x:bounds.size.width/2,y:bounds.size.height/2)
            let radius = diameter/2
            ZStack {
                // The full sensor image stays visible outside the guide, so an
                // off-centre face can still be seen, captured and corrected.
                Canvas { canvas,size in
                    var shade = Path(CGRect(origin:.zero,size:size))
                    shade.addEllipse(in:CGRect(x:center.x-radius,y:center.y-radius,width:diameter,height:diameter))
                    canvas.fill(shade,with:.color(outerShade),style:FillStyle(eoFill:true))
                }
                ForEach(turns, id:\.self) { turn in
                    let i = turns.firstIndex(of:turn) ?? 0
                    let angle = Double(i)*90
                    let count = guide.counts[turn,default:0]
                    let fraction = min(1,CGFloat(count)/CGFloat(TrialTake.requiredSamples))
                    let gap = guide.ready ? 0.008 : 0.0018
                    ZStack {
                        Circle().trim(from:gap,to:0.25-gap)
                            .stroke(.white.opacity(0.87),style:StrokeStyle(lineWidth:line*0.65,lineCap:.round))
                        if guide.ready {
                            Circle().trim(from:gap,to:gap+(0.25-2*gap)*fraction)
                                .stroke(Self.accepted,style:StrokeStyle(lineWidth:line,lineCap:.round))
                                .opacity(count > 0 ? 1:0)
                                .animation(reduced ? nil : .easeOut(duration:0.18),value:count)
                        }
                    }
                    .frame(width:diameter,height:diameter)
                    .rotationEffect(.degrees(angle-45))
                    .shadow(color:.black.opacity(0.36),radius:2,y:1)
                    if guide.cue == turn && guide.ready {
                        let a = angle * .pi/180
                        Image(systemName:"arrow."+turn.rawValue)
                            .font(.system(size:17,weight:.heavy))
                            .foregroundStyle(Color.black)
                            .frame(width:34,height:34).background(.white,in:Circle())
                            .shadow(color:.black.opacity(0.32),radius:5)
                            .position(x:center.x+radius*cos(a),y:center.y+radius*sin(a))
                    }
                }
            }
            .frame(width:bounds.size.width,height:bounds.size.height)
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }
}
