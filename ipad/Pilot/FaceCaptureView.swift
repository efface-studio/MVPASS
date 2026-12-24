import AVFoundation
import SwiftUI

/// Live detections are always gray. A frozen, matched frame alone can use green.
final class FaceReticle: UIImageView {
    private var targets: [CGRect] = []
    private var feedback: FaceFeedback?
    private var outlines: [CAShapeLayer] = []

    override init(frame: CGRect) {
        super.init(frame:frame)
        isUserInteractionEnabled = false
        contentMode = .scaleAspectFit
    }

    required init?(coder: NSCoder) { nil }

    func display(_ targets: [CGRect], feedback: FaceFeedback?, on preview: AVCaptureVideoPreviewLayer) {
        if self.feedback?.image !== feedback?.image {
            image = feedback.map { UIImage(cgImage:$0.image,scale:1,orientation:.upMirrored) }
        }
        self.targets = targets
        self.feedback = feedback
        place(on:preview)
    }

    func place(on preview: AVCaptureVideoPreviewLayer) {
        CATransaction.begin()
        // Detection order can change at every frame. Never tween between people.
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        frame = preview.bounds
        let count = feedback?.boxes.count ?? targets.count
        while outlines.count < count {
            let line = CAShapeLayer()
            line.fillColor = nil
            line.shadowColor = UIColor.black.cgColor
            line.shadowOpacity = 0.55
            line.shadowOffset = .zero
            line.shadowRadius = 1.5
            layer.addSublayer(line)
            outlines.append(line)
        }
        for (index,line) in outlines.enumerated() {
            line.isHidden = true
            guard index < count, !bounds.isEmpty else { continue }
            let rect: CGRect
            let state: FaceBox.State
            if let feedback {
                let size = CGSize(width:feedback.image.width,height:feedback.image.height)
                let box = feedback.boxes[index]
                rect = box.mirrored(from:size,into:AVMakeRect(aspectRatio:size,insideRect:bounds))
                state = box.state
            } else {
                rect = preview.layerRectConverted(fromMetadataOutputRect:targets[index])
                state = .detected
            }
            guard let box = FaceBox.outline(rect,in:bounds) else { continue }
            let radius = min(16,min(box.width,box.height)*0.12)
            line.frame = bounds
            line.path = UIBezierPath(roundedRect:box,cornerRadius:radius).cgPath
            switch state {
            case .detected: line.strokeColor = UIColor(white:0.72,alpha:0.96).cgColor
            case .verified: line.strokeColor = UIColor.systemGreen.cgColor
            case .rejected: line.strokeColor = UIColor.systemRed.cgColor
            }
            line.lineWidth = state == .detected ? 2 : 3.5
            line.zPosition = state == .detected ? 0 : 1
            line.isHidden = false
        }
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
        if let feedback = camera.feedback {
            if feedback.verified { return text("인증됨") }
            return text(enrolling ? "등록 중단" : "인증 실패")
        }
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
                if let stop, camera.feedback == nil {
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
            if enrolling && camera.feedback == nil {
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
            if camera.live || camera.feedback != nil {
                Feed(session:camera.session,fullFrame:true,targets:enrolling ? [] : camera.targets,
                     feedback:camera.feedback)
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
            HStack(spacing:8) {
                if let feedback = camera.feedback {
                    Image(systemName:feedback.verified ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .foregroundStyle(feedback.verified ? Color.green : Color.red)
                        .accessibilityHidden(true)
                }
                Text(instruction)
            }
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
                } else if !enrolling && camera.targets.isEmpty && camera.status.instruction == "카메라를 바라봐 주세요" {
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
