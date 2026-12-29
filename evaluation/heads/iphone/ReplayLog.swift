import Foundation

/// The CLI and the app call the same detector and ranker. Only the destination
/// of their synthetic evidence differs. No images or templates leave memory.
final class ReplayLog {
    @TaskLocal private static var current: ReplayLog?
    private var lines = Data()
    private var frames = 0
    private let update: (Int) -> Void

    private init(update: @escaping (Int) -> Void) {
        self.update = update
    }

    static func write(_ record: String) {
        guard let log = current else { preconditionFailure("missing replay context") }
        log.lines.append(contentsOf: record.utf8)
        log.lines.append(10)
        if record.hasPrefix("F\t") {
            log.frames += 1
            if log.frames.isMultiple(of: 10) { log.update(log.frames) }
        }
    }

    static func run(
        source: URL, destination: URL, candidateFirst: Bool,
        progress: @escaping (String, Int, Int) -> Void
    ) throws {
        let files = FileManager.default
        let inputs = try files.contentsOfDirectory(at: source, includingPropertiesForKeys: nil)
            .filter { !$0.lastPathComponent.hasPrefix(".") }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        let profiles = Set(["fast", "fhd", "five", "hd", "upright", "wide"].map { "core-" + $0 })
        guard !inputs.isEmpty, Set(inputs.map(\.lastPathComponent)).isSubset(of: profiles) else {
            throw Retry("profiles")
        }
        let paths = try inputs.map { folder -> String in
            let visits = try Exposure.schedule(folder)
            guard visits.count == 128, visits.prefix(8).allSatisfy({ $0.first?.task == "reference" }),
                visits.dropFirst(8).allSatisfy({ $0.first?.task == "probe" }),
                visits.allSatisfy({ "core-" + $0[0].camera == folder.lastPathComponent })
            else { throw Retry("schedule") }
            return folder.path
        }
        let count = inputs.count * 400
        let staging = destination.deletingLastPathComponent().appendingPathComponent(
            ".partial-" + UUID().uuidString)
        try files.createDirectory(at: staging, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: staging) }
        var times: [String: Double] = [:]
        for (i, name) in (candidateFirst ? ["after", "before"] : ["before", "after"]).enumerated() {
            let log = ReplayLog { progress(name, i * count + $0, count * 2) }
            log.update(0)
            let start = DispatchTime.now().uptimeNanoseconds
            try $current.withValue(log) {
                if name == "after" {
                    try CompareStudy.run(paths)
                } else {
                    try Compare.run(paths)
                }
            }
            times[name] = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000
            guard log.frames == count else { throw Retry("missing-frames") }
            try log.lines.write(to: staging.appendingPathComponent(name + ".tsv"), options: .atomic)
        }
        let meta: [String: Any] = [
            "os": ProcessInfo.processInfo.operatingSystemVersionString,
            "candidate_first": candidateFirst, "frames_per_pass": count,
            "elapsed_ms": times, "source": "synthetic-replay",
            "dataset": inputs.map(\.lastPathComponent),
            "inputs": Bundle.main.object(forInfoDictionaryKey: "ReplayInputs") as? [String: String] ?? [:],
            "build": Bundle.main.object(forInfoDictionaryKey: "ReplaySource") as? String ?? "local",
        ]
        let json = try JSONSerialization.data(withJSONObject: meta, options: [.prettyPrinted, .sortedKeys])
        try json.write(to: staging.appendingPathComponent("run.json"), options: .atomic)
        // A partial or interrupted run must not replace a complete result.
        try files.moveItem(at: staging, to: destination)
    }
}
