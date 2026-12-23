import SwiftUI
import UniformTypeIdentifiers

@main
struct BenchApp: App {
    var body: some Scene { WindowGroup { BenchView() } }
}

// The same workload on two different devices is not a paired comparison.
// Export the hardware class and OS version only, never a serial or device ID.
private func runtime() throws -> [String:String] {
    #if targetEnvironment(simulator)
    let platform = "ios-simulator", model = "simulator"
    #else
    var info = utsname()
    guard uname(&info) == 0 else { throw Retry("hardware") }
    let platform = "ios-device"
    let model = withUnsafeBytes(of:&info.machine) { bytes in
        String(decoding:bytes.prefix { $0 != 0 },as:UTF8.self)
    }
    guard model.hasPrefix("iPhone") || model.hasPrefix("iPad") else { throw Retry("hardware") }
    #endif
    let os = ProcessInfo.processInfo.operatingSystemVersion
    return ["platform":platform,"model":model,"os":"\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"]
}

private struct FixtureFile: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    let data: Data
    let summary: String

    init(_ test: FixtureTest, progress: @escaping (Int) -> Void) throws {
        #if MVPASS_RANGE_BENCH
        let result = try RangeOutput(test,progress:progress)
        summary = result.summary
        data = try JSONSerialization.data(withJSONObject:[
            "runtime": try runtime(), "test": test.rawValue,
            "scope": "range-172-demo-only", "csv": result.csv
        ],options:[.sortedKeys])
        #else
        var report = test == .rgb ? try measure(progress:progress)
            : try measureSequences(test.rawValue,progress:progress)
        try Task.checkCancellation()
        report["runtime"] = try runtime()
        guard let rows = report["rows"] as? [[String:Any]], rows.count == test.count else {
            throw Retry("incomplete")
        }
        if test == .rgb {
            let n = rows.filter { $0["stage"] as? String == "usable" }.count
            summary = "특징 추출 \(n) / \(rows.count)장"
        } else {
            let targets = rows.filter { $0["control"] as? String == "target" }
            let matches = targets.filter { $0["outcome"] as? String == "match" }
            let times = matches.compactMap { $0["decision_ms"] as? Double }.sorted()
            guard targets.count == FixtureTest.targets, matches.count == times.count else { throw Retry("incomplete") }
            if times.isEmpty {
                summary = "일치 0 / \(targets.count)회 · 판정 시간 없음"
            } else {
                let p95 = times[(95*times.count+99)/100-1]
                summary = "일치 \(times.count) / \(targets.count)회 · P95 \(Int(p95.rounded()))ms"
            }
        }
        data = try JSONSerialization.data(withJSONObject:report,options:[.sortedKeys])
        #endif
    }

    init(configuration: ReadConfiguration) throws { throw CocoaError(.fileReadUnsupportedScheme) }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents:data)
    }
}

#if MVPASS_RANGE_BENCH
private typealias FixtureTest = RangeTest
#else
private enum FixtureTest: String, CaseIterable {
    case rgb, even, odd

    var title: String {
        switch self {
        case .rgb: return "단일 프레임"
        case .even: return "연속 판정 1차"
        case .odd: return "연속 판정 2차"
        }
    }
    #if MVPASS_SMALL_SEQUENCE
    static let targets = 210, controls = 22
    #else
    static let targets = 90, controls = 8
    #endif
    var count: Int { self == .rgb ? 420 : Self.targets + Self.controls }
    var filename: String { self == .rgb ? variant : "\(variant)-\(rawValue)" }
    var url: URL { FileManager.default.temporaryDirectory.appendingPathComponent(filename + ".json") }
}

#endif

@MainActor
private final class FixtureSession: ObservableObject {
    @Published private(set) var files: [FixtureTest:FixtureFile] = [:]
    @Published private(set) var current: FixtureTest?
    @Published private(set) var progress = 0
    @Published var message = ""
    private var task: Task<FixtureFile,Error>?

    func start(_ test: FixtureTest) {
        guard current == nil, task == nil else { return }
        // Invalidate only this trial's temporary result. An interrupted repeat
        // must not silently return a previous attempt over devicectl.
        if FileManager.default.fileExists(atPath:test.url.path) {
            do { try FileManager.default.removeItem(at:test.url) }
            catch { message = "이전 임시 결과를 정리하지 못했습니다."; return }
        }
        files[test] = nil
        message = ""
        progress = 0
        current = test
        UIApplication.shared.isIdleTimerDisabled = true
        let worker = Task.detached(priority:.userInitiated) {
            try FixtureFile(test) { n in
                Task { @MainActor in
                    if self.current == test { self.progress = n }
                }
            }
        }
        task = worker
        Task {
            defer {
                UIApplication.shared.isIdleTimerDisabled = false
                current = nil
                task = nil
            }
            do {
                let file = try await worker.value
                guard !worker.isCancelled else { throw CancellationError() }
                try file.data.write(to:test.url,options:[.atomic,.completeFileProtection])
                files[test] = file
                message = "\(test.title) 측정을 마쳤습니다."
            } catch {
                if worker.isCancelled {
                    message = "측정을 중단했습니다. 이번 결과는 저장하지 않았습니다."
                } else if let problem = error as? Retry {
                    switch problem.reason {
                    case "fixture":
                        message = "시험용 이미지를 읽을 수 없습니다. 측정 앱 구성을 확인해 주세요."
                    case "fixture-count":
                        message = "기준 이미지에서 얼굴 한 명을 확인할 수 없어 측정을 시작하지 못했습니다."
                    case "simulator-points":
                        message = "시뮬레이터에서 같은 사진의 얼굴 특징점이 일정하지 않습니다. 실제 기기로 측정해 주세요. 결과는 저장하지 않았습니다."
                    case "reference":
                        message = "기준 얼굴을 정렬할 수 없어 연속 시험을 시작하지 못했습니다. 결과는 저장하지 않았습니다."
                    case "model", "search":
                        message = "얼굴 비교 모듈을 확인하지 못해 측정을 중단했습니다."
                    case "unexpected match in control", "incomplete", "evidence":
                        message = "대조 시험 또는 결과 검증을 통과하지 못해 측정을 중단했습니다."
                    case "heat":
                        message = "기기 온도가 높아 측정을 멈췄습니다. 식은 뒤 다시 시작하세요."
                    case "hardware":
                        message = "이 기기의 모델을 확인할 수 없습니다."
                    default:
                        message = "예시 얼굴의 특징점을 맞출 수 없어 측정을 중단했습니다. 이번 결과는 저장하지 않았습니다."
                    }
                } else {
                    message = "측정 결과를 저장하지 못했습니다. 다시 시도해 주세요."
                }
            }
        }
    }

    func stop() {
        task?.cancel()
        UIApplication.shared.isIdleTimerDisabled = false
    }
}

private struct BenchView: View {
    @Environment(\.scenePhase) private var phase
    @StateObject private var session = FixtureSession()
    @State private var started = false
    @State private var exporting = false
    @State private var selection = FixtureTest.rgb

    private func firstRun() {
        guard !started else { return }
        started = true
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("--fixture-manual") { return }
        let test = FixtureTest.allCases.first { arguments.contains("--fixture-\($0.rawValue)") }
        #if MVPASS_RANGE_BENCH
        if let test { session.start(test) }
        #else
        session.start(test ?? .rgb)
        #endif
    }

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:18) {
                #if MVPASS_RANGE_BENCH
                Text("MovePass   /   RGB").font(.headline).foregroundStyle(.secondary)
                #else
                Text("MovePass   /   \(variant == "before" ? "변경 전" : "변경 후")")
                    .font(.headline).foregroundStyle(.secondary)
                #endif
                Text("기기 성능 측정").font(.largeTitle.bold())
                #if targetEnvironment(simulator)
                Text("시뮬레이터 · 동작 확인용").font(.headline).foregroundStyle(.orange)
                #endif
                #if MVPASS_RANGE_BENCH
                Text("카메라를 켜지 않고 예시 사진 한 장으로 검출과 특징 추출 성능을 측정합니다. 측정 중에는 앱을 열어 두세요.")
                #else
                Text("카메라를 켜지 않고 예시 사진 한 장과 모의 깊이값으로 측정합니다. 실제 사람의 인증 결과와 구분해 주세요.")
                #endif
                if let test = session.current {
                    Text("\(test.title)   \(session.progress) / \(test.count)")
                        .font(.headline).monospacedDigit()
                        .accessibilityIdentifier("bench.progress")
                    ProgressView(value:Double(session.progress),total:Double(test.count))
                        .progressViewStyle(.linear)
                    Button("측정 중단",role:.cancel) { session.stop() }
                        .accessibilityIdentifier("bench.stop")
                } else if !session.message.isEmpty {
                    Text(session.message).font(.headline).foregroundStyle(.blue)
                        .accessibilityIdentifier("bench.status")
                }
                ForEach(FixtureTest.allCases.filter { $0 != session.current },id:\.self) { test in
                    Divider()
                    Text(test.title).font(.title3.bold())
                    if let file = session.files[test] {
                        Text(file.summary).monospacedDigit()
                        Button("결과 내보내기") { selection = test; exporting = true }
                            .buttonStyle(.borderedProminent)
                            .accessibilityLabel(test.title + " 결과 내보내기")
                            .accessibilityIdentifier("bench.export." + test.rawValue)
                    }
                    Button(session.files[test] == nil ? "측정 시작" : "다시 측정") { session.start(test) }
                        .accessibilityLabel(test.title + (session.files[test] == nil ? " 측정 시작" : " 다시 측정"))
                        .accessibilityIdentifier("bench.start." + test.rawValue)
                }
                .disabled(session.current != nil)
                #if MVPASS_RANGE_BENCH
                Text("60Hz는 모의 영상 공급 속도입니다. 후보가 있어도 실제 출석이나 출입 승인은 이루어지지 않습니다.")
                #else
                Text("연속 판정은 1차와 2차에 서로 다른 위치를 씁니다. 각 \(FixtureTest.targets)회와 대조 시험 \(FixtureTest.controls)회로 구성됩니다. P95는 첫 유효 프레임부터 일치한 경우만 집계합니다.")
                #endif
                Text("기기 모델과 OS 버전이 결과에 포함됩니다. 앱 종료나 버전 교체 전에 완료된 결과를 각각 파일로 저장하세요.")
                    .foregroundStyle(.secondary)
            }
            .controlSize(.large)
            .buttonStyle(.bordered)
            .frame(maxWidth:540,alignment:.leading)
            .padding(24)
            .frame(maxWidth:.infinity)
        }
        .task(id:phase) {
            if phase == .active { firstRun() } else if session.current != nil { session.stop() }
        }
        .onDisappear { if session.current != nil { session.stop() } }
        .fileExporter(isPresented:$exporting,document:session.files[selection],contentType:.json,
                      // The file picker stages a copy in tmp and may remove it
                      // on completion. Keep the devicectl result name distinct.
                      defaultFilename:"fixture-" + selection.filename) { result in
            switch result {
            case .success: session.message = "결과를 저장했습니다."
            case .failure(let error):
                if (error as? CocoaError)?.code != .userCancelled { session.message = "내보내지 못했습니다. 다시 시도해 주세요." }
            }
        }
    }
}
