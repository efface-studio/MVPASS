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
        publish: (URL, URL) throws -> Void = FileManager.default.moveItem(at:to:),
        progress: @escaping (String, Int, Int) -> Void
    ) throws {
        let files = FileManager.default
        let inputs = try files.contentsOfDirectory(at: source, includingPropertiesForKeys: nil)
            .filter { !$0.lastPathComponent.hasPrefix(".") }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        let study = Bundle.main.object(forInfoDictionaryKey: "ReplayStudy") as? String ?? "core"
        let schedule: (names: [String], references: Int, probes: Int)
        #if MVPASS_SCALE_REPLAY
            guard study == "scale" else { throw Retry("study") }
            schedule = (["hd", "fhd", "wide"], 15, 72)
        #else
            let names = ["fast", "fhd", "five", "hd", "upright", "wide"]
            switch study {
            case "core": schedule = (names, 8, 120)
            case "third": schedule = (names, 12, 40)
            default: throw Retry("study")
            }
        #endif
        let labels = inputs.map(\.lastPathComponent)
        let profiles = Set(schedule.names.map { study + "-" + $0 })
        guard !labels.isEmpty, Set(labels).isSubset(of: profiles) else {
            throw Retry("profiles")
        }
        let references = schedule.references
        let count = inputs.count * (references * 5 + schedule.probes * 3)
        let order = candidateFirst ? Array(inputs.reversed()) : inputs
        let paths = try order.map { folder -> String in
            let visits = try Exposure.schedule(folder)
            guard visits.count == references + schedule.probes,
                visits.prefix(references).allSatisfy({ $0.first?.task == "reference" }),
                visits.dropFirst(references).allSatisfy({ $0.first?.task == "probe" }),
                visits.allSatisfy({ study + "-" + $0[0].camera == folder.lastPathComponent })
            else { throw Retry("schedule") }
            return folder.path
        }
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
                    #if MVPASS_SCALE_REPLAY
                        try ScaleBaseline.run(paths)
                    #else
                        try Compare.run(paths)
                    #endif
                }
            }
            times[name] = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000
            guard log.frames == count else { throw Retry("missing-frames") }
            // A scale pass can end at e.g. 873 frames between UI refreshes.
            if !count.isMultiple(of: 10) { log.update(count) }
            try log.lines.write(to: staging.appendingPathComponent(name + ".tsv"), options: .atomic)
        }
        let meta: [String: Any] = [
            "os": ProcessInfo.processInfo.operatingSystemVersionString,
            "candidate_first": candidateFirst, "frames_per_pass": count,
            "elapsed_ms": times, "source": "synthetic-replay",
            "dataset": labels, "study": study, "input_sequence": order.map(\.lastPathComponent),
            "inputs": Bundle.main.object(forInfoDictionaryKey: "ReplayInputs") as? [String: String]
                ?? [:],
            "build": Bundle.main.object(forInfoDictionaryKey: "ReplaySource") as? String ?? "local",
        ]
        let json = try JSONSerialization.data(
            withJSONObject: meta, options: [.prettyPrinted, .sortedKeys])
        try json.write(to: staging.appendingPathComponent("run.json"), options: .atomic)
        // Until the foreground check and rename succeed, only staging exists.
        try publish(staging, destination)
    }
}
