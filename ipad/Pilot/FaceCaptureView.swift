import AVFoundation
import SwiftUI

/// The preview layer accounts for its actual aspect fit, mirroring and rotation.
/// Only the already selected subject's bounds reach this layer.
final class FaceReticle: UIView {
    private var target: CGRect?
    private var lastBounds = CGRect.zero

    func display(_ target: CGRect?, on preview: AVCaptureVideoPreviewLayer) {
        self.target = target
        place(on:preview)
    }

    func place(on preview: AVCaptureVideoPreviewLayer) {
        guard let target, !target.isEmpty, !preview.bounds.isEmpty else {
            layer.removeAllAnimations()
            isHidden = true
            return
        }
        let raw = preview.layerRectConverted(fromMetadataOutputRect:target)
        guard !raw.isEmpty, !raw.isInfinite else { isHidden = true; return }
        let margin = max(4,min(raw.width,raw.height)*0.08)
        let box = raw.insetBy(dx:-margin,dy:-margin).intersection(preview.bounds.insetBy(dx:4,dy:4))
        guard !box.isNull, box.width > 12, box.height > 12 else { isHidden = true; return }
        move(to:box,within:preview.bounds)
    }

    func move(to box: CGRect, within bounds: CGRect) {
        let animate = !isHidden && !frame.isEmpty && lastBounds == bounds &&
            !UIAccessibility.isReduceMotionEnabled && frame.intersects(box)
        lastBounds = bounds
        isHidden = false
        guard !frame.equalTo(box) else { return }
        if animate {
            UIView.animate(withDuration:0.09,delay:0,options:[.beginFromCurrentState,.curveEaseOut,.allowUserInteraction]) {
                self.frame = box
            }
        } else {
            layer.removeAllAnimations()
            frame = box
        }
    }

    override init(frame: CGRect) {
        super.init(frame:frame)
        isHidden = true
        isUserInteractionEnabled = false
        isOpaque = false
        contentMode = .redraw
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowRadius = 2
        layer.shadowOffset = .zero
        layer.shadowOpacity = 0.55
    }

    required init?(coder: NSCoder) { nil }

    override func draw(_ rect: CGRect) {
        let inset = bounds.insetBy(dx:2,dy:2)
        let side = min(inset.width,inset.height)
        let r = min(19,side*0.12)
        let inner = UIBezierPath(roundedRect:inset,cornerRadius:r)
        UIColor.white.withAlphaComponent(0.6).setStroke()
        inner.lineWidth = 1
        inner.stroke()
        let length = min(44,side*0.24)
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        ctx.saveGState()
        for x in [bounds.minX,bounds.maxX-length] {
            for y in [bounds.minY,bounds.maxY-length] {
                ctx.addRect(CGRect(x:x,y:y,width:length,height:length))
            }
        }
        ctx.clip()
        UIColor.white.setStroke()
        inner.lineWidth = min(3.6,max(2,side*0.019))
        inner.stroke()
        ctx.restoreGState()
    }
}

struct FaceCaptureView: View {
    @ObservedObject var camera: PilotCamera
    let enrolling: Bool
    let title: String
    let exitTitle: String
    let close: () -> Void
    var stop: (() -> Void)?
    var text: (String) -> String = { $0 }
    @ScaledMetric(relativeTo:.title2) private var headline: CGFloat = 26
    static let background = Color(red:0.045,green:0.055,blue:0.075)
    private var guide: RotationGuide { camera.guide }
    private var scanning: Bool { camera.live && camera.captureSize != nil }
    private var rotating: Bool { enrolling && guide.ready }
    private var instruction: String {
        guard scanning else { return text("카메라 준비 중") }
        if camera.status.instruction == "코끝으로 원을 그려 주세요" {
            return text("고개를 천천히 돌려 주세요")
        }
        if camera.status.instruction == "화면을 보며 턱을 살짝 들어 주세요" {
            return text("턱을 살짝 들어 주세요")
        }
        return text(camera.status.instruction)
    }

    var body: some View {
        GeometryReader { space in
            let wide = space.size.width > space.size.height*1.12
            #if MVPASS_FACE_CHECK
            let compact = space.size.height < 770
            let spacing: CGFloat = compact ? 8:16
            #else
            let compact = space.size.height < 610
            let spacing: CGFloat = compact ? 12:20
            #endif
            let layout = wide ? AnyLayout(HStackLayout(spacing:18)) : AnyLayout(VStackLayout(spacing:0))
            VStack(spacing:0) {
                toolbar
                layout {
                    preview(wide:wide)
                        .frame(maxWidth:.infinity,maxHeight:.infinity)
                    VStack(spacing:spacing) {
                        instructions(compact:compact)
                        #if MVPASS_FACE_CHECK
                        CaptureReadout(camera:camera,enrolling:enrolling)
                        #else
                        if enrolling && scanning { progress }
                        #endif
                    }
                    .padding(.horizontal,wide ? 0:18)
                    .padding(.vertical,compact ? 8:18)
                    .frame(width:wide ? space.size.width*0.43:nil)
                    .frame(minHeight:wide ? 0 : compact ? 96 : 152)
                    .layoutPriority(1)
                }
                if let stop {
                    Button(action:stop) {
                        Label("촬영 중단",systemImage:"stop.fill")
                            .font(.body.weight(.medium)).foregroundStyle(.white.opacity(0.9))
                            .padding(.horizontal,22).frame(minHeight:46)
                            .background(Color.white.opacity(0.09),in:Capsule())
                    }.buttonStyle(.plain).padding(.bottom,compact ? 6:14)
                }
            }
            .padding(.horizontal,wide ? 14:0)
            .frame(width:space.size.width,height:space.size.height)
        }
        .background(Self.background.ignoresSafeArea())
        .foregroundStyle(.white)
        .preferredColorScheme(.dark)
        .privacySensitive()
        .onChange(of:instruction) { message in
            if UIAccessibility.isVoiceOverRunning {
                UIAccessibility.post(notification:.announcement,argument:message)
            }
        }
    }

    private var toolbar: some View {
        HStack(spacing:10) {
            Button(action:close) {
                Image(systemName:"xmark").frame(width:46,height:46)
                    .background(Color.white.opacity(0.09),in:Circle())
            }.accessibilityLabel(exitTitle)
            Spacer(minLength:0)
            Text(title).font(.headline).lineLimit(2).minimumScaleFactor(0.75)
                .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
            Spacer(minLength:0)
            if enrolling {
                Button { camera.restartEnrollment() } label: {
                    Image(systemName:"arrow.counterclockwise").frame(width:46,height:46)
                        .background(Color.white.opacity(0.09),in:Circle())
                }.accessibilityLabel(text("다시하기")).accessibilityIdentifier("trial.restart")
            } else {
                Color.clear.frame(width:46,height:46).accessibilityHidden(true)
            }
        }
        .font(.system(size:18,weight:.semibold)).buttonStyle(.plain)
        .padding(.horizontal,16).padding(.vertical,6)
    }

    private func preview(wide: Bool) -> some View {
        let aspect = camera.captureSize.map { $0.width / $0.height } ?? (wide ? 4.0/3 : 3.0/4)
        return ZStack {
            if camera.live {
                Feed(session:camera.session,fullFrame:true,target:enrolling ? nil : camera.target)
                    .accessibilityHidden(true)
                if enrolling && scanning { RotationOverlay(guide:guide) }
            } else {
                Color.white.opacity(0.045)
                Image(systemName:"viewfinder").font(.system(size:46,weight:.light))
                    .foregroundStyle(.white.opacity(0.35)).accessibilityHidden(true)
            }
        }
        .aspectRatio(aspect,contentMode:.fit)
        .clipShape(RoundedRectangle(cornerRadius:30,style:.continuous))
        .padding(.horizontal,wide ? 0:14)
        .padding(.vertical,6)
    }

    private func instructions(compact: Bool) -> some View {
        let size = min(compact ? 23:36,headline)
        return VStack(spacing:10) {
            Text(instruction)
                .font(.system(size:size,weight:.bold))
                .tracking(-size*0.035)
                .multilineTextAlignment(.center)
                .lineLimit(3).minimumScaleFactor(0.68)
                .accessibilityIdentifier("trial.instruction")
            #if !MVPASS_FACE_CHECK
            if !compact && scanning && !camera.status.interrupted {
                if rotating && guide.cue == nil {
                    hint("흰 선이 남은 방향으로 가볍게 움직여 주세요")
                } else if enrolling && !guide.ready {
                    hint("정면을 확인하면 바로 시작해요")
                } else if !enrolling && camera.target == nil && camera.status.instruction == "카메라를 바라봐 주세요" {
                    hint("카메라와 가장 가까운 한 분을 확인해요")
                }
            }
            #endif
        }
    }

    private func hint(_ message: String) -> some View {
        Text(text(message)).foregroundStyle(.white.opacity(0.7))
            .font(.subheadline).multilineTextAlignment(.center)
    }

    @ViewBuilder private var progress: some View {
        if rotating {
            HStack(spacing:0) {
                ForEach(RotationGuide.turns,id:\.self) { direction in
                    let done = !guide.missing.contains(direction)
                    let key = [HeadTurn.left:"왼쪽",.right:"오른쪽",.up:"위",.down:"아래"][direction] ?? direction.rawValue
                    HStack(spacing:5) {
                        Image(systemName:done ? "checkmark.circle.fill":"arrow."+direction.rawValue)
                            .accessibilityHidden(true)
                        Text(text(key)).lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .foregroundStyle(done ? RotationOverlay.accepted : .white.opacity(guide.cue == direction ? 1:0.68))
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth:.infinity,minHeight:26)
                    .accessibilityElement(children:.combine)
                    .accessibilityValue("\(guide.counts[direction,default:0])/\(TrialTake.requiredSamples)")
                }
            }.frame(maxWidth:420)
        } else {
            HStack(spacing:7) {
                ForEach(0..<TrialTake.requiredSamples,id:\.self) { i in
                    Capsule().fill(i < guide.front ? RotationOverlay.accepted : .white.opacity(0.24))
                        .frame(width:31,height:5)
                }
            }
            .frame(height:26).accessibilityElement(children:.ignore)
            .accessibilityLabel(text("정면 확인"))
            .accessibilityValue("\(guide.front)/\(TrialTake.requiredSamples)")
        }
    }
}
