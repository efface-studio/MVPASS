import AVFoundation
import SwiftUI

/// Transparent outlines over the live camera layer, including during feedback.
final class FaceReticle: UIView {
    private var overlay: FaceOverlay?
    private var outlines: [CAShapeLayer] = []

    override init(frame: CGRect) {
        super.init(frame:frame)
        isUserInteractionEnabled = false
        isOpaque = false
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) { nil }

    func display(_ overlay: FaceOverlay?, on preview: AVCaptureVideoPreviewLayer) {
        self.overlay = overlay
        place(on:preview)
    }

    func place(on preview: AVCaptureVideoPreviewLayer) {
        CATransaction.begin()
        // Detection order can change at every frame. Never tween between people.
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        frame = preview.bounds
        let count = overlay?.boxes.count ?? 0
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
            guard let overlay, index < count,
                  let box = overlay.outline(at:index,in:bounds) else { continue }
            let state = overlay.boxes[index].state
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
    #if MVPASS_FACE_CHECK
    static let background = Color(red:0.045,green:0.055,blue:0.075)
    private let scheme = ColorScheme.dark
    private let ink = Color.white
    private let control = Color.white.opacity(0.09)
    private let progressInk = RotationOverlay.accepted
    private let verifiedInk = Color.green
    #else
    static let background = Color.white
    private let scheme = ColorScheme.light
    private let ink = Palette.ink
    private let control = Palette.paper
    private let progressInk = Palette.green
    private let verifiedInk = Palette.green
    #endif
    private var guide: RotationGuide { camera.guide }
    private var scanning: Bool { camera.live && camera.captureSize != nil }
    @State private var displayedFront = 0
    @State private var showDirections = false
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
            let wide = space.size.width > space.size.height && (space.size.width >= 740 || space.size.height < 420)
            let side = min(space.size.width * 0.43, min(380,max(284,space.size.width * 0.32)))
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
                    let information = VStack(spacing:spacing) {
                        instructions(compact:compact)
                        #if MVPASS_FACE_CHECK
                        if camera.diagnostics {
                            CaptureReadout(camera:camera,enrolling:enrolling)
                        } else if enrolling && scanning && camera.feedback == nil {
                            progress
                        }
                        #else
                        if scanning && camera.feedback == nil {
                            if enrolling {
                                progress
                            } else if let motion = camera.motionProgress {
                                HStack(spacing:12) {
                                    Text(text(motion.prompting ? "동작 확인" : "정면 확인 중"))
                                        .lineLimit(1).minimumScaleFactor(0.7)
                                    ProgressView(value:Double(motion.percent),total:100)
                                        .tint(progressInk).frame(maxWidth:240)
                                        .accessibilityHidden(true)
                                    Text("\(motion.percent)%").monospacedDigit()
                                }
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(ink.opacity(0.85))
                                .accessibilityElement(children:.combine)
                                .accessibilityIdentifier("trial.motion")
                            }
                        }
                        #endif
                    }
                    .padding(.horizontal,wide ? 0:18)
                    .padding(.vertical,compact ? 8:18)
                    ViewThatFits(in:.vertical) {
                        information.fixedSize(horizontal:false,vertical:true)
                        ScrollView { information }
                    }
                    .frame(width:wide ? side:nil)
                    .frame(minHeight:wide ? 0 : compact ? 96 : 152)
                    .layoutPriority(1)
                }
                if let stop, camera.feedback == nil {
                    Button(action:stop) {
                        Label("촬영 중단",systemImage:"stop.fill")
                            .font(.body.weight(.medium)).foregroundStyle(ink.opacity(0.9))
                            .padding(.horizontal,22).frame(minHeight:46)
                            .background(control,in:Capsule())
                    }.buttonStyle(.plain).padding(.bottom,compact ? 6:14)
                }
            }
            .padding(.horizontal,wide ? 14:0)
            .frame(width:space.size.width,height:space.size.height)
        }
        .background(Self.background.ignoresSafeArea())
        .foregroundStyle(ink)
        .preferredColorScheme(scheme)
        .privacySensitive()
        .onDisappear { if camera.feedback != nil { camera.cancel() } }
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
                    .background(control,in:Circle())
            }.accessibilityLabel(exitTitle)
            Spacer(minLength:0)
            VStack(spacing:2) {
                Text(title).font(.headline).lineLimit(2).minimumScaleFactor(0.75)
                    .multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
                #if MVPASS_FACE_TRIAL && !MVPASS_FACE_CHECK
                if enrolling && camera.usesMotion, let size = camera.captureSize {
                    Text(verbatim:"RGB · \(Int(size.width)) × \(Int(size.height))")
                        .font(.caption.monospacedDigit()).foregroundStyle(ink.opacity(0.76))
                        .lineLimit(1).minimumScaleFactor(0.7).accessibilityIdentifier("trial.rgb.size")
                }
                #endif
            }
            Spacer(minLength:0)
            if enrolling && camera.feedback == nil {
                Button { camera.restartEnrollment() } label: {
                    Image(systemName:"arrow.counterclockwise").frame(width:46,height:46)
                        .background(control,in:Circle())
                }.accessibilityLabel(text("다시하기")).accessibilityIdentifier("trial.restart")
            } else {
                Color.clear.frame(width:46,height:46).accessibilityHidden(true)
            }
        }
        .font(.system(size:18,weight:.semibold)).buttonStyle(.plain)
        .padding(.horizontal,16).padding(.vertical,6)
    }

    private var faceOverlay: FaceOverlay? {
        if let feedback = camera.feedback {
            return FaceOverlay(size:feedback.size,boxes:feedback.boxes)
        }
        return enrolling ? nil : camera.targets
    }

    private func preview(wide: Bool) -> some View {
        let aspect = camera.captureSize.map { $0.width / $0.height } ?? (wide ? 4.0/3 : 3.0/4)
        return ZStack {
            if camera.live || camera.feedback != nil {
                Feed(session:camera.session,fullFrame:true,overlay:faceOverlay)
                    .accessibilityHidden(true)
                if enrolling && scanning { RotationOverlay(guide:guide) }
            } else {
                ink.opacity(0.045)
                Image(systemName:"viewfinder").font(.system(size:46,weight:.light))
                    .foregroundStyle(ink.opacity(0.35)).accessibilityHidden(true)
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
                        .foregroundStyle(feedback.verified ? verifiedInk : Color.red)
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
                if camera.motionProgress?.resuming == true {
                    hint("촬영한 방향은 유지돼요. 안내에 따라 다시 확인해 주세요.")
                } else if camera.motionProgress?.prompting == true {
                    hint("화면의 안내에 따라 본인 확인 동작을 해 주세요.")
                } else if camera.motionProgress != nil && !guide.ready {
                    hint("눈과 코, 입이 보이게 해 주세요")
                } else if rotating && guide.cue == nil {
                    hint("흰 선이 남은 방향으로 가볍게 움직여 주세요")
                } else if enrolling && !guide.ready {
                    hint("정면 확인이 끝나면 고개를 돌릴 때를 알려드려요")
                } else if !enrolling && camera.targets == nil && camera.status.instruction == "카메라를 바라봐 주세요" {
                    hint("카메라와 가장 가까운 한 분을 확인해요")
                }
            }
            #endif
        }
    }

    private func hint(_ message: String) -> some View {
        Text(text(message)).foregroundStyle(ink.opacity(0.7))
            .font(.subheadline).multilineTextAlignment(.center)
    }

    private var frontTarget: Int {
        #if !MVPASS_FACE_CHECK
        if let motion = camera.motionProgress { return motion.percent }
        #endif
        return guide.frontPercent
    }

    private var progressLabel: String {
        #if !MVPASS_FACE_CHECK
        if camera.motionProgress?.prompting == true { return text("동작 확인") }
        #endif
        return text(displayedFront == 100 ? "정면 확인 완료" : "정면 확인 중")
    }

    @ViewBuilder private var progress: some View {
        Group {
            if rotating && showDirections {
                directions
            } else {
                HStack(spacing:12) {
                    Text(progressLabel)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    ProgressView(value:Double(displayedFront),total:100)
                        .tint(progressInk)
                        .accessibilityHidden(true)
                    Text("\(displayedFront)%")
                        .monospacedDigit()
                        .foregroundStyle(progressInk)
                        .accessibilityIdentifier("trial.front.percent")
                }
                .font(.subheadline.weight(.semibold))
                .accessibilityElement(children:.combine)
            }
        }
        .frame(maxWidth:420,minHeight:26)
        .task(id:frontTarget) {
            // Interpolate accepted frames only. Never advance on a timer while waiting for a frame.
            let target = frontTarget
            if target < displayedFront || target == 0 {
                displayedFront = target
                showDirections = false
            }
            while displayedFront < target {
                do { try await Task.sleep(nanoseconds:7_000_000) }
                catch { return }
                guard !Task.isCancelled else { return }
                displayedFront += 1
            }
            guard target == 100 else { return }
            try? await Task.sleep(nanoseconds:220_000_000)
            if !Task.isCancelled { showDirections = true }
        }
    }

    private var directions: some View {
        HStack(spacing:0) {
            ForEach(RotationGuide.turns,id:\.self) { direction in
                let done = !guide.missing.contains(direction)
                let key = [HeadTurn.left:"왼쪽",.right:"오른쪽",.up:"위",.down:"아래"][direction] ?? direction.rawValue
                HStack(spacing:5) {
                    Image(systemName:done ? "checkmark.circle.fill":"arrow."+direction.rawValue)
                        .accessibilityHidden(true)
                    Text(text(key)).lineLimit(1).minimumScaleFactor(0.7)
                }
                .foregroundStyle(done ? progressInk : ink.opacity(guide.cue == direction ? 1:0.68))
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth:.infinity,minHeight:26)
                .accessibilityElement(children:.combine)
                .accessibilityValue("\(guide.counts[direction,default:0])/\(TrialTake.requiredSamples)")
            }
        }
    }
}
