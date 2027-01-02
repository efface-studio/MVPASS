import Foundation

/// Separate synthetic controls. The original capture engine, device-quality
/// checks and gallery admission rule are used for every measured attempt.
@main
struct EnrollmentAudit {
    let sampler: Sampler

    private struct Isolated {
        let event: Exposure
        let roster: Roster
    }

    private func measure(
        _ clip: [Exposure], source: String, initial: Roster, mode: Observation = .mesh
    ) throws -> Roster {
        guard let first = clip.first, first.task == "enroll",
            initial.confirmation.count == initial.views.count
        else { throw Retry("schedule") }
        var session = HeadSession(mode, enrolling: true, roster: initial)
        var last: Int64 = 0
        var previous = session.directionCounts
        var regressions = 0
        var cleared = 0
        for e in clip {
            try autoreleasepool { try session.observe(e, source: source, sampler: sampler) }
            let counts = session.directionCounts
            if zip(previous, counts).contains(where: { $0 > $1 }) { regressions += 1 }
            if counts.allSatisfy({ $0 == 0 }), previous.contains(where: { $0 > 0 }) { cleared += 1 }
            evidence("D", e.dataset, e.key, source, counts.map(String.init).joined(separator: ","))
            previous = counts
            last = e.ms
            if session.status != "unfinished" { break }
        }
        var roster = initial
        var outcome = session.status
        if session.status == "registered" {
            // Record any missed biometric duplicate before the caller's
            // account key could independently stop a second enrollment.
            if roster.ids.contains(first.subject) {
                outcome = "duplicate-not-detected"
            } else {
                guard roster.register(first.subject, session.samples) == "registered" else {
                    throw Retry("invalid-registration")
                }
                roster.confirmation.append(try session.proof.registration(session.samples))
            }
        }
        evidence(
            "E", first.dataset, first.visit, source, initial.labels, outcome, roster.labels, last,
            regressions, cleared, previous.map(String.init).joined(separator: ","))
        return roster
    }

    private func compare(_ a: Isolated, _ b: Isolated) throws {
        guard let x = a.roster.confirmation.first, let y = b.roster.confirmation.first else {
            throw Retry("missing-reference")
        }
        // Only scores leave memory. Positions are the five selected poses
        // in the capture engine's storage order, never neighbouring frames.
        let first = x.recordedPoses
        let second = y.recordedPoses
        let direct = first.flatMap { v in second.map { v.direct.similarity($0.direct) } }
        let primary = first.flatMap { v in second.map { v.pairedCosine($0) } }
        let oval = zip(first, second).map { $0.regions.oval.similarity($1.regions.oval) }
        let balance = zip(first, second).map { $0.regions.balanced.similarity($1.regions.balanced) }
        evidence(
            "P", a.event.visit, b.event.visit, direct.map(decimal).joined(separator: ","),
            primary.map(decimal).joined(separator: ","), oval.map(decimal).joined(separator: ","),
            balance.map(decimal).joined(separator: ","))
    }

    func run(_ clips: [[Exposure]], includePairs: Bool) throws {
        let visits = clips.filter { $0.first?.task == "enroll" }
        guard !visits.isEmpty, Set(visits.map { $0[0].camera }).count == 1 else { throw Retry("schedule") }
        var separate = [Isolated]()
        for visit in visits {
            let roster = try measure(visit, source: "solo", initial: Roster())
            if !roster.ids.isEmpty { separate.append(Isolated(event: visit[0], roster: roster)) }
        }
        for item in separate {
            for other in separate { try compare(item, other) }
        }
        for item in separate {
            for visit in visits where visit[0].subject == item.event.subject {
                let mode = visit[0].visit == item.event.visit ? "repeat" : "alternate"
                _ = try measure(visit, source: mode + "-" + item.event.visit, initial: item.roster)
            }
        }
        for reverse in [false, true] {
            var galleries = [Int: Roster]()
            let ordered = visits.sorted {
                reverse ? $0[0].subject > $1[0].subject : $0[0].subject < $1[0].subject
            }
            for visit in ordered {
                let range = visit[0].range
                let source = (reverse ? "descending-" : "ascending-") + String(range)
                galleries[range] = try measure(visit, source: source, initial: galleries[range] ?? Roster())
            }
        }
        if includePairs {
            for item in separate {
                for visit in visits
                where visit[0].subject != item.event.subject && visit[0].range == item.event.range {
                    _ = try measure(visit, source: "other-" + item.event.visit, initial: item.roster)
                }
            }
        }
    }

    static func main() throws {
        let args = CommandLine.arguments
        guard args.count == 3 else { throw Retry("mode") }
        let visits = try Exposure.schedule(URL(fileURLWithPath: args[2]))
        let audit = try EnrollmentAudit(sampler: Sampler())
        if let mode = Observation(rawValue: args[1]), mode != .mesh {
            // Keep the engine's own random RGB challenge. The clip is never
            // adapted in response, unlike a cooperative participant.
            let enrollments = visits.filter { $0.first?.task == "enroll" }
            guard !enrollments.isEmpty else { throw Retry("schedule") }
            for visit in enrollments {
                _ = try audit.measure(
                    visit, source: "negative-" + mode.rawValue, initial: Roster(), mode: mode)
            }
            return
        }
        if let light = ExposureControl(rawValue: args[1]) {
            audit.sampler.decoder.lighting = light
            let enrollments = visits.filter { $0.first?.task == "enroll" }
            guard !enrollments.isEmpty else { throw Retry("schedule") }
            for visit in enrollments {
                _ = try audit.measure(visit, source: "light-" + light.rawValue, initial: Roster())
            }
            return
        }
        guard ["summary", "all"].contains(args[1]) else { throw Retry("mode") }
        try audit.run(visits, includePairs: args[1] == "all")
    }
}
