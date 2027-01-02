import Foundation

@main
struct Motion {
    let sampler: Sampler

    func replay(_ visit: [Exposure], _ mode: Observation, source: String, roster: inout Roster) throws {
        let first = visit[0]
        let before = roster.labels
        #if MVPASS_PAIRED_REPLAY
            guard roster.confirmation.count == roster.views.count else { throw Retry("missing-reference") }
        #endif
        var session = HeadSession(mode, enrolling: first.task == "enroll", roster: roster)
        var last: Int64 = 0
        for frame in visit {
            try autoreleasepool { try session.observe(frame, source: source, sampler: sampler) }
            if source.hasPrefix("solo-") {
                let readings = session.directionCounts.map(String.init).joined(separator: ",")
                evidence("D", frame.dataset, frame.key, readings)
            }
            last = frame.ms
            if session.status != "unfinished" { break }
        }
        if session.status == "registered" {
            guard session.enrolling, roster.register(first.subject, session.samples) == "registered"
            else { throw Retry("invalid-registration") }
            #if MVPASS_PAIRED_REPLAY
                roster.confirmation.append(try session.proof.registration(session.samples))
            #endif
        }
        let id = session.result?.index.map { roster.ids[$0] } ?? "-"
        evidence(
            "M", first.dataset, first.visit, mode.rawValue, source, before,
            session.status, id, last, roster.labels)
    }

    func run(_ clips: [[Exposure]], mode: Observation) throws {
        let enroll = clips.filter { $0[0].task == "enroll" }
        let visits = clips.filter { $0[0].task == "scan" }
        guard Set(clips.map { $0[0].camera }).count == 1, !enroll.isEmpty, !visits.isEmpty
        else { throw Retry("invalid-clips") }

        var galleries: [String: Roster] = [:]
        // Register in fixed reverse order. Never copy a reference template to
        // a camera capture gallery or treat a failed visit as enrollment.
        for visit in enroll.sorted(by: { $0[0].subject > $1[0].subject }) {
            let source = "capture-\(visit[0].range)"
            try replay(visit, mode, source: source, roster: &galleries[source, default: Roster()])
        }
        // A separate matching control, independent of live capture success.
        let refs = clips.filter { $0[0].task == "reference" && $0[0].range == 650 }
        var baseline = Roster()
        for ref in refs.sorted(by: { $0[0].subject > $1[0].subject }) {
            #if MVPASS_PAIRED_REPLAY
                let views = try ref.compactMap { e in try autoreleasepool { try sampler.paired(e) } }
                let result = baseline.register(ref[0].subject, views.map(\.direct))
                if result == "registered" { baseline.confirmation.append(try PairedTemplate(views)) }
            #else
                let views = try ref.compactMap { e in try autoreleasepool { try sampler.sample(e) } }
                let result = baseline.register(ref[0].subject, views)
            #endif
            evidence("B", ref[0].camera, ref[0].subject, result, baseline.labels)
        }
        guard !baseline.ids.isEmpty else { throw Retry("no-control") }
        galleries["reference-650"] = baseline
        for source in galleries.keys.sorted() where galleries[source]!.ids.count > 0 {
            for visit in visits { try replay(visit, mode, source: source, roster: &galleries[source]!) }
        }
    }

    static func main() throws {
        let args = CommandLine.arguments
        if args.count == 3, ["solo", "pairs"].contains(args[1]) {
            // Never carry templates between separate enrollments. In paired mode,
            // give every completed enrollment the same independent visit clips.
            let test = try Motion(sampler: Sampler())
            let clips = try Exposure.schedule(URL(fileURLWithPath: args[2]))
            let enrollments = clips.filter { $0[0].task == "enroll" }
            guard !enrollments.isEmpty else { throw Retry("no-enrollments") }
            let visitors = clips.filter { $0[0].task == "scan" }
            let compare = args[1] == "pairs"
            guard !compare || !visitors.isEmpty else { throw Retry("no-visits") }
            for visit in enrollments {
                var isolated = Roster()
                let name = (compare ? "paired-" + visit[0].subject + "-" : "solo-") + String(visit[0].range)
                try test.replay(visit, .mesh, source: name, roster: &isolated)
                if compare && !isolated.ids.isEmpty {
                    for trial in visitors {
                        try test.replay(trial, .mesh, source: name, roster: &isolated)
                    }
                }
            }
            return
        }
        guard args.count >= 4, let mode = Observation(rawValue: args[1]) else { throw Retry("mode") }
        let clips = try args.dropFirst(2).flatMap { try Exposure.schedule(URL(fileURLWithPath: $0)) }
        try Motion(sampler: Sampler()).run(clips, mode: mode)
    }
}
