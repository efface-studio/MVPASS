import Foundation

enum RangeTest: String, CaseIterable {
    case rgb = "reference", frames, controls, stream
    var title: String {
        switch self {
        case .rgb: return "기존 검출 경로"
        case .frames: return "원본 화소 재검출"
        case .controls: return "조명·흔들림·가림 대조"
        case .stream: return "60Hz 입력 모의 시험"
        }
    }
    var count: Int {
        switch self {
        case .rgb, .frames: return 720
        case .controls: return 1_080
        case .stream: return 420
        }
    }
    var filename: String { "range-" + rawValue }
    var url: URL { FileManager.default.temporaryDirectory.appendingPathComponent(filename + ".json") }
}

// The native callback only has access to measurement rows for the bundled
// sample. There is no in-app camera, member list, sign-in or network client.
final class RangeOutput {
    private let test: RangeTest
    private let progress: (Int) -> Void
    private var count = -1
    private var usable = 0
    private var failure: Error?
    private(set) var csv = ""

    init(_ test: RangeTest, progress: @escaping (Int) -> Void) throws {
        self.test = test
        self.progress = progress
        guard let folder = Bundle.main.resourceURL else { throw Retry("model") }
        if test == .rgb {
            let seed = try Data(contentsOf:folder.appendingPathComponent("sample.bgra"))
            try AppleReference.measure(seed:seed,trials:60) { try self.line($0) }
        } else {
            let stage: Int32 = test == .frames ? 0 : test == .controls ? 1 : 2
            let context = Unmanaged.passUnretained(self).toOpaque()
            let ok = folder.path.withCString { path in
                measureRange(path,stage,{ opaque,text in
                    guard let opaque, let text else { return false }
                    let writer = Unmanaged<RangeOutput>.fromOpaque(opaque).takeUnretainedValue()
                    do { try writer.line(String(cString:text)); return true }
                    catch { writer.failure = error; return false }
                },context)
            }
            if let failure { throw failure }
            if !ok { try Task.checkCancellation(); throw Retry("incomplete") }
        }
        guard count == test.count else { throw Retry("incomplete") }
    }

    private func line(_ line: String) throws {
        try Task.checkCancellation()
        let state = ProcessInfo.processInfo.thermalState
        guard state != .serious && state != .critical else { throw Retry("heat") }
        count += 1
        let fields = line.split(separator:",",omittingEmptySubsequences:false)
        let columns = test == .rgb ? 7 : test == .stream ? 14 : 18
        guard count <= test.count, fields.count == columns else { throw Retry("incomplete") }
        if count > 0 {
            if test == .stream {
                if fields[9] == "1" {
                    guard fields[2] == "0" else { throw Retry("unexpected match in control") }
                    usable += 1
                }
            } else if fields[5] == "usable" {
                if test == .controls, let scene = Int(fields[7]), (3...8).contains(scene) {
                    throw Retry("evidence")
                }
                usable += 1
            }
            if test == .stream || count % 6 == 0 { progress(count) }
        }
        csv += line+"\n"
    }

    var summary: String {
        if test == .stream { return "비교 후보 \(usable) / 300회 · 대조 120회" }
        return "특징 추출 \(usable) / \(count)장"
    }
}
