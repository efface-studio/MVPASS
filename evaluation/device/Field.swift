import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

func epoch() -> Int64 { Int64(Date().timeIntervalSince1970) }
func uptime() -> Int64 { Int64(ProcessInfo.processInfo.systemUptime*1000) }
#if BEFORE || MVPASS_SMALL_BASELINE
private let variant = "before"
#else
private let variant = "after"
#endif

@main
struct FieldApp: App {
    var body: some Scene { WindowGroup { FieldView() } }
}

private struct Export: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    let data: Data
    init(_ report: FieldReport) throws { data = try JSONEncoder().encode(report) }
    init(configuration: ReadConfiguration) throws { throw CocoaError(.fileReadUnsupportedScheme) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents:data)
    }
}

private struct Attempt: Identifiable {
    let id = UUID()
    let enrollment: Bool
    let condition: FieldCondition
    let camera = PilotCamera()
}

private struct FieldView: View {
    @Environment(\.scenePhase) private var phase
    @State private var study = FieldReport(variant:variant)
    @State private var gallery: [[Vector]] = []
    @State private var options = FieldCondition()
    @State private var participantAgrees = false
    @State private var active: Attempt?
    @State private var message = ""
    @State private var exporting = false
    @State private var file: Export?
    @State private var asking = false
    @State private var recorded = UIScreen.main.isCaptured
    @State private var reset = false

    private var allowed: Bool { phase == .active && !recorded && participantAgrees && !asking }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    #if MVPASS_SMALL_SEQUENCE
                    Text(variant == "before" ? "변경 전 · 5방향 · 93px" : "변경 후 · 5방향 · 93px").font(.headline)
                    #else
                    Text(variant == "before" ? "변경 전 · 3방향" : "변경 후 · 5방향").font(.headline)
                    #endif
                    Text("출석 기록과 연결되지 않는 시험입니다. 촬영 영상은 저장하지 않습니다. 특징값은 이 화면이 열린 동안만 기기 메모리에서 사용합니다.")
                    Toggle("참여자가 시험과 특징값 처리에 동의했습니다",isOn:$participantAgrees)
                } header: { Text("기기 내 시험") }
                Section {
                    Button("시험 참여자 등록 (\(gallery.count)/32)") { begin(true) }
                        .disabled(!allowed || gallery.count >= 32 || !study.rows.isEmpty)
                    if !message.isEmpty { Text(message).font(.callout) }
                } footer: {
                    Text("비교할 분을 먼저 모두 등록하세요. 첫 시험 후에는 명단이 고정됩니다. 화면이 꺼지거나 앱을 닫으면 명단을 비웁니다.")
                }
                if !gallery.isEmpty {
                    setup
                    Section {
                        Button("3초 뒤 1회 측정") { begin(false) }
                            .disabled(!allowed)
                            .font(.headline).frame(minHeight:44)
                        if let last = study.rows.last {
                            LabeledContent("직전 결과",value: last.result == "correct" ? "본인 일치" :
                                            last.result == "wrong" ? "오인증" : "거부")
                            LabeledContent("인증 가능 프레임부터",value:last.decisionMS.map { "\($0) ms" }
                                           ?? (last.firstUsableMS == nil ? "미도달" : "판정 미완료"))
                            LabeledContent("관측 거리",value:last.observedCM.map { "\($0) cm" } ?? "미측정")
                            LabeledContent("관측한 최대 얼굴 폭",value:last.capture.maxFacePixels.map {
                                String(format:"%.1f px",$0)
                            } ?? "미측정")
                            if let peak = last.capture.decisionMaxFacePixels {
                                LabeledContent("판정에 쓴 3장의 최대 폭",value:String(format:"%.1f px",peak))
                            }
                        }
                    } footer: {
                        Text("여러 명 조건 외에는 한 명씩 측정하세요. 검출 실패와 시간 초과도 시험 횟수에 포함됩니다.")
                    }
                }
                Section {
                    Button("결과 내보내기 · \(study.rows.count)회") {
                        do { file = try Export(study); exporting = true }
                        catch { message = "결과 파일을 만들 수 없습니다." }
                    }.disabled(study.rows.isEmpty)
                    Button("시험 초기화",role:.destructive) { reset = true }
                } footer: { Text("이름 없이 시험 번호, 조건, 결과, 시간과 구간별 점수 건수만 내보냅니다. 외부 공유에 주의하세요.") }
            }
            .navigationTitle("얼굴 인증 시험")
            .navigationBarTitleDisplayMode(.inline)
        }
        .privacySensitive()
        .confirmationDialog("이 기기의 현재 시험 자료를 지울까요?",isPresented:$reset) {
            Button("초기화",role:.destructive) { clear() }
        }
        .fileExporter(isPresented:$exporting,document:file,contentType:.json,defaultFilename:"movepass-\(variant)") { _ in file = nil }
        .fullScreenCover(item:$active) { attempt in
            FieldCapture(camera:attempt.camera,enrollment:attempt.enrollment,
                         start:{ start(attempt) },cancel:{ abort() }).interactiveDismissDisabled()
        }
        .onChange(of:phase) { next in
            if next == .background || (next == .inactive && !asking && !exporting) {
                endSession()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for:UIScreen.capturedDidChangeNotification)) { _ in
            recorded = UIScreen.main.isCaptured
            if recorded { endSession() }
        }
    }

    private var setup: some View {
        Section("시험 조건") {
            Picker("대상",selection:$options.truth) {
                Text("등록자").tag("known")
                Text("미등록자").tag("unknown")
                Text("인쇄 사진").tag("print")
                Text("화면 사진").tag("display")
                Text("재생 영상").tag("replay")
                Text("여러 명").tag("multiple")
            }
            .onChange(of:options.truth) { _ in options.subject = 1; participantAgrees = false }
            if options.truth == "known" {
                Picker("실제 참여자",selection:$options.subject) {
                    ForEach(1...max(1,gallery.count),id:\.self) { i in Text("참여자 \(i)").tag(i) }
                }.onChange(of:options.subject) { _ in participantAgrees = false }
            }
            Picker("거리",selection:$options.distance) {
                ForEach([50,100,150,200],id:\.self) { Text("\($0) cm").tag($0) }
            }
            Picker("방향",selection:$options.pose) {
                Text("정면").tag("front")
                Text("왼쪽").tag("left")
                Text("오른쪽").tag("right")
                Text("위").tag("up")
                Text("아래").tag("down")
                Text("걸어서 접근").tag("walk")
            }
            Picker("환경",selection:$options.light) {
                Text("실내").tag("normal")
                Text("밝은 조명").tag("bright")
                Text("실외").tag("outdoor")
                Text("어두운 조명").tag("dark")
                Text("역광").tag("backlit")
                Text("그림자").tag("shadow")
                Text("안경").tag("glasses")
                Text("표정 변화").tag("expression")
            }
        }
    }

    private func endSession() {
        abort()
        participantAgrees = false
        gallery.removeAll()
        options = FieldCondition()
        // Retain only anonymous results for export. A new roster can never
        // add trials to this series after the app loses focus.
        message = study.rows.isEmpty ? "" : "명단을 비웠습니다. 결과를 내보낸 후 초기화하세요."
    }

    private func clear() {
        study = FieldReport(variant:variant)
        file = nil
        endSession()
    }

    private func abort() {
        active?.camera.cancel()
        active = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func begin(_ enrollment: Bool) {
        guard allowed, active == nil else { return }
        let camera = AVCaptureDevice.authorizationStatus(for:.video)
        guard camera == .authorized else {
            if camera == .notDetermined {
                asking = true
                AVCaptureDevice.requestAccess(for:.video) { ok in
                    DispatchQueue.main.async {
                        asking = false
                        message = ok ? "카메라를 허용했습니다. 다시 눌러 시작하세요." : "촬영 권한이 없습니다."
                    }
                }
            } else { message = "설정에서 카메라를 허용해 주세요." }
            return
        }
        message = ""
        UIApplication.shared.isIdleTimerDisabled = true
        active = Attempt(enrollment:enrollment,condition:options)
    }

    private func start(_ attempt: Attempt) {
        guard allowed, active?.id == attempt.id else { abort(); return }
        let id = attempt.id, condition = attempt.condition, enrollment = attempt.enrollment
        let finish: (Result<PilotCapture, Error>) -> Void = { [weak camera = attempt.camera] answer in
            guard allowed, active?.id == id else { return }
            defer { abort() }
            if enrollment {
                defer { participantAgrees = false }
                guard case let .success(.enrollment(templates)) = answer,
                      LocalMatch.consistent(templates) else {
                    if case .failure(let error) = answer, (error as? Retry)?.reason == "similar" {
                        message = "다른 참여자의 얼굴과 구분하기 어려워 등록을 중단했습니다."
                    } else { message = "촬영을 마치지 못했습니다. 다시 시도해 주세요." }
                    return
                }
                guard !gallery.contains(where: { existing in
                    templates.contains { probe in existing.contains { probe.similarity($0) >= LocalMatch.reference } }
                }) else { message = "다른 참여자의 얼굴과 구분하기 어려워 등록을 중단했습니다."; return }
                gallery.append(templates)
                options.subject = gallery.count
                message = "시험 참여자 \(gallery.count) 등록 완료"
            } else {
                guard let reading = camera?.measurement else { message = "카메라를 확인해 주세요."; return }
                var winner: Int?, failure: String?
                switch answer {
                case .success(.matched(let index)): winner = index
                case .failure(let error): failure = (error as? Retry)?.reason ?? "camera"
                case .success(.enrollment): return
                }
                study.append(condition,gallery:gallery.count,reading:reading,winner:winner,failure:failure)
            }
        }
        #if BEFORE || MVPASS_SMALL_BASELINE
        attempt.camera.start(templates:enrollment ? nil : gallery,completion:finish)
        #else
        attempt.camera.start(templates:enrollment ? nil : gallery,
                             existing:enrollment ? gallery : [],completion:finish)
        #endif
    }
}

private struct FieldCapture: View {
    @ObservedObject var camera: PilotCamera
    let enrollment: Bool
    let start, cancel: () -> Void
    @State private var seconds = 3
    var body: some View {
        VStack(spacing:18) {
            Text(enrollment ? "시험용 등록" : "실시간 측정").font(.title2.bold())
            if camera.live {
                Feed(session:camera.session,fullFrame:true)
                    .clipShape(RoundedRectangle(cornerRadius:18))
                    .frame(maxWidth:520,maxHeight:620)
                Text(camera.status.instruction).font(.title3.bold())
                if enrollment {
                    #if BEFORE || MVPASS_SMALL_BASELINE
                    Text("\(min(camera.status.progress+1,camera.status.steps.count)) / \(camera.status.steps.count)")
                    #else
                    Text(verbatim:"\(camera.status.percent)%").monospacedDigit()
                    #endif
                }
            } else {
                Spacer()
                Text(seconds > 0 ? "\(seconds)" : "카메라 준비 중").font(.largeTitle.bold())
                Spacer()
            }
            Button("취소",action:cancel).font(.headline).frame(minHeight:52)
        }
        .padding().multilineTextAlignment(.center)
        .task {
            if !enrollment {
                while seconds > 0 {
                    do { try await Task.sleep(nanoseconds:1_000_000_000) } catch { return }
                    seconds -= 1
                }
            }
            if !Task.isCancelled { start() }
        }
    }
}
