import SwiftUI
import UIKit

@main
struct ReplayApp: App {
    @Environment(\.scenePhase) private var phase
    @State private var running = false
    @State private var interrupted = false
    @State private var completed = 0
    @State private var total = 1
    @State private var status = "측정 준비"
    @State private var started = false
    @State private var reverse = false

    var body: some Scene {
        WindowGroup {
            VStack(alignment: .leading, spacing: 24) {
                Text("MovePass").font(.headline).foregroundColor(.blue)
                Text("합성 얼굴 비교").font(.largeTitle.bold())
                Text("같은 3D 얼굴 자료를 두 방식으로 처리합니다. 카메라와 회원 명단을 사용하지 않으며 출석 기록을 남기지 않습니다.")
                    .foregroundColor(.secondary)
                ProgressView(value: Double(completed), total: Double(total))
                Text(status).font(.headline).accessibilityAddTraits(.updatesFrequently)
                if running {
                    Text("\(completed) / \(total)장").monospacedDigit()
                    Text("시간을 비교할 수 있게 끝날 때까지 이 화면을 유지해 주세요.")
                        .font(.subheadline).foregroundColor(.secondary)
                } else {
                    Toggle("개선 후보 먼저 측정", isOn: $reverse)
                    Button("측정 시작", action: begin)
                        .buttonStyle(.borderedProminent).controlSize(.large)
                }
            }
            .frame(maxWidth: 470, alignment: .leading)
            .padding(28)
            .onChange(of: phase) { value in
                if running && value != .active { interrupted = true }
            }
            .onAppear {
                guard !started else { return }
                started = true
                let args = ProcessInfo.processInfo.arguments
                reverse = args.contains("--candidate-first")
                if args.contains("--run-replay") { begin() }
            }
        }
    }

    @MainActor private func begin() {
        guard !running, let inputs = Bundle.main.url(forResource: "Inputs", withExtension: nil),
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        else {
            status = "시험 자료를 확인해 주세요."
            return
        }
        guard FPReplayDisableTelemetry() else {
            status = "진단 정보 전송을 끄지 못해 측정을 시작하지 않았어요."
            return
        }
        running = true
        interrupted = false
        completed = 0
        total = 1
        status = "자료를 확인하고 있어요"
        let first = reverse
        let target = docs.appendingPathComponent("run-" + UUID().uuidString)
        let idle = UIApplication.shared.isIdleTimerDisabled
        UIApplication.shared.isIdleTimerDisabled = true
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try ReplayLog.run(
                    source: inputs, destination: target, candidateFirst: first,
                    publish: { staging, destination in
                        try DispatchQueue.main.sync {
                            guard !interrupted, UIApplication.shared.applicationState == .active
                            else { throw CancellationError() }
                            try FileManager.default.moveItem(at: staging, to: destination)
                        }
                    }
                ) {
                    name, n, limit in
                    DispatchQueue.main.async {
                        status = name == "before" ? "기존 방식 측정 중" : "개선 후보 측정 중"
                        completed = n
                        total = limit
                    }
                }
                DispatchQueue.main.async {
                    status = "비교가 끝났어요. 결과는 기기 안에 저장했어요."
                    reverse.toggle()
                }
            } catch is CancellationError {
                DispatchQueue.main.async {
                    status = "측정 중 화면을 벗어나 결과를 제외했어요. 다시 측정해 주세요."
                }
            } catch {
                DispatchQueue.main.async { status = "측정을 마치지 못했어요. 입력 자료와 저장 공간을 확인해 주세요." }
            }
            DispatchQueue.main.async {
                running = false
                UIApplication.shared.isIdleTimerDisabled = idle
            }
        }
    }
}
