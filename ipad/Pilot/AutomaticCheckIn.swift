import AVFoundation
import SwiftUI

/// One foreground visit at a time. The operator opts in for this app session,
/// never by a remote display change or a persisted user preference.
struct AutomaticCheckIn: View {
    @ObservedObject var kiosk: Kiosk
    let permit: PilotPermit
    @Environment(\.visitor) private var t
    @Environment(\.scenePhase) private var phase
    @State private var camera: PilotCamera?
    @State private var generation = UUID()
    @State private var active = false
    @State private var prompt = "자동 출석 준비 중"
    @State private var canRetry = false

    private var allowed: Bool {
        active && phase == .active && kiosk.step == .home && !kiosk.editing && !UIScreen.main.isCaptured
            && kiosk.helpOverlay == nil && kiosk.automaticPermit == permit && permit.valid
            && kiosk.screen.online && kiosk.screen.services.pilot == permit
            && AVCaptureDevice.authorizationStatus(for:.video) == .authorized
    }

    var body: some View {
        HStack(spacing:12) {
            Label(t(prompt),systemImage:"faceid").font(.headline)
            if canRetry {
                Spacer(minLength:0)
                Button(t("다시하기")) {
                    guard allowed, canRetry else { return }
                    canRetry = false
                    generation = UUID()
                    camera?.cancel()
                    camera = nil
                    kiosk.choose(.face)
                }.font(.headline).frame(minHeight:48)
                    .accessibilityIdentifier("trial.automatic.retry")
            }
        }
            .frame(maxWidth:.infinity,alignment:.leading)
            .accessibilityIdentifier("pilot.automatic.status")
            .onAppear { active = true; prepare() }
            .onDisappear {
                active = false
                kiosk.needsClearCamera = true
                generation = UUID()
                camera?.cancel()
                camera = nil
            }
    }

    private func prepare() {
        guard allowed else { return }
        let current = UUID()
        generation = current
        kiosk.pilot(permit,admin:false,operation:{ try $0.gallery() }) { response in
            guard allowed, current == generation else { return }
            guard case let .success(gallery) = response, !gallery.refs.isEmpty,
                  (0...10).contains(epoch()-gallery.checked) else {
                kiosk.automaticAttendance(false)
                return
            }
            let monitor = PilotCamera(camera:permit.camera)
            camera = monitor
            let clearing = kiosk.needsClearCamera
            prompt = clearing ? "카메라 앞을 잠시 비워 주세요" : "자동 출석 중 · 카메라를 바라봐 주세요"
            let rearm: () -> Void = {
                guard allowed, current == generation else { return }
                canRetry = false
                kiosk.needsClearCamera = false
                prompt = "자동 출석 중 · 카메라를 바라봐 주세요"
            }
            monitor.motionPrompt = { instruction in
                guard allowed, current == generation, !kiosk.needsClearCamera else { return }
                prompt = instruction
            }
            monitor.start(templates:gallery.templates,deadline:gallery.deadline(permit),automatic:true,
                          afterDeparture:clearing ? rearm : nil, didOpen:{
                if allowed, current == generation { kiosk.pilotCameraCheck(.ready,permit:permit) }
            }) { result in
                guard allowed, current == generation else { return }
                camera = nil
                switch result {
                case .success(.matched(let index)):
                    kiosk.needsClearCamera = true
                    prompt = "출석을 기록하고 있습니다"
                    kiosk.pilot(permit,admin:false,operation:{ try $0.attend(index,gallery:gallery) }) { reply in
                        guard allowed, current == generation else { return }
                        guard case let .success(check) = reply else {
                            FaceSound.recordFailed.play()
                            kiosk.automaticAttendance(false)
                            return
                        }
                        (check.repeated ? FaceSound.attended : .confirmed).play()
                        kiosk.choose(.done(check.repeated ? "오늘 이미 출석했습니다" : "출석 완료",
                                          check.greeting,Int64(check.moment.timeIntervalSince1970)))
                    }
                case .failure(let error) where ["camera","depth","permission"].contains((error as? Retry)?.reason ?? ""):
                    FaceSound.unavailable.play()
                    kiosk.pilotCameraCheck(.failed,permit:permit)
                    kiosk.automaticAttendance(false)
                case .failure(let error) where (error as? Retry)?.reason == "timeout":
                    // Refresh membership and get new short-lived tickets.
                    prepare()
                case .failure(let error) where ["ambiguous","unknown","presentation"].contains((error as? Retry)?.reason ?? ""):
                    FaceSound.retry.play()
                    kiosk.needsClearCamera = true
                    canRetry = true
                    prompt = (error as? Retry)?.reason == "presentation"
                        ? "실제 얼굴인지 확인하지 못했어요. 밝은 곳에서 카메라를 직접 바라봐 주세요."
                        : "얼굴 인증을 마치지 못했어요"
                    DispatchQueue.main.asyncAfter(deadline:.now()+3) {
                        if allowed, current == generation { prepare() }
                    }
                default: kiosk.automaticAttendance(false)
                }
            }
        }
    }
}
