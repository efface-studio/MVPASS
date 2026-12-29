import Foundation

/// A separate offline control. The capture engine receives no roster. Only
/// after its own completion can the experiment consult any other samples.
@main
struct DeferredAdmission {
    typealias Sample = AdmissionEvidence.Sample
    typealias Clip = [Exposure]

    struct Reference {
        let clip: Clip
        let sample: Sample
    }

    let sampler: Sampler

    /// Intentionally has no expected label or distance. One credible rival,
    /// contradictory direction or unsupported identity keeps a request on hold.
    private func resolve(_ fresh: Sample, _ gallery: [Sample]) throws -> (String, Int?) {
        guard fresh.continuous else { return ("interrupted", nil) }
        var winner: Int?
        for (index, other) in gallery.enumerated() {
            let evidence = try AdmissionEvidence(fresh, other)
            switch evidence.multiView {
            case .ambiguous: return ("ambiguous", nil)
            case .weak: continue
            case .strong:
                guard winner == nil, other.continuous,
                    RegionMatch.assess(fresh.front, against: [other.template]).index == 0,
                    RegionMatch.assess(other.front, against: [fresh.template]).index == 0
                else { return ("ambiguous", nil) }
                winner = index
            }
        }
        return (winner == nil ? "eligible" : "duplicate", winner)
    }

    /// Each attempt decodes the complete input independently, including a
    /// new randomized RGB prompt. It never reuses a previous capture result.
    private func measure(
        _ clip: Clip, source: String, prior: [Reference], mode: Observation = .mesh
    ) throws -> Reference? {
        guard let first = clip.first, first.task == "enroll" else { throw Retry("schedule") }
        var session = HeadSession(mode, enrolling: true, roster: Roster())
        var front = [PairedView]()
        var times = [Int64]()
        var last: Int64 = 0
        var previous = session.directionCounts
        var phase = "unfinished"
        for frame in clip {
            try autoreleasepool {
                try session.observe(frame, source: source, sampler: sampler)
            }
            last = frame.ms
            let counts = session.directionCounts
            evidence("D", first.dataset, frame.key, source, counts.map(String.init).joined(separator: ","))
            // A reset cannot fill later poses with samples from another track.
            // Keep the original observation, then end this trial as failed.
            if zip(previous, counts).contains(where: { $0 > $1 }) {
                phase = "interrupted"
                break
            }
            if counts[0] == previous[0] + 1, mode == .mesh {
                front.append(try session.proof.frontalSample(at: last + 1000))
                times.append(last)
            }
            previous = counts
            if session.status != "unfinished" {
                phase = session.status
                break
            }
        }
        var result = phase
        var selected: Int?
        var measured: Sample?
        if phase == "registered" {
            // Record successful capture of any attack control as a failure.
            if mode != .mesh {
                result = "control-passed"
            } else if previous != Array(repeating: 3, count: 5) || session.samples.count != 5 {
                result = "premature"
            } else {
                let template = try session.proof.registration(session.samples)
                guard LocalMatch.consistent(template.originals) else { throw Retry("inconsistent") }
                let sample = Sample(template: template, front: front, milliseconds: times)
                measured = sample
                (result, selected) = try resolve(sample, prior.map(\.sample))
            }
        } else if phase == "enrolled" || phase == "similar" {
            result = "premature"
        }
        let labels = prior.map { $0.clip[0].subject }
        evidence(
            "V", first.dataset, first.visit, source, labels.isEmpty ? "-" : labels.joined(),
            last, mode.rawValue, measured == nil ? 0 : 1, result, selected.map { labels[$0] } ?? "-")
        guard let measured, result == "eligible" else { return nil }
        return Reference(clip: clip, sample: measured)
    }

    func run(_ attempts: [Clip]) throws {
        var references = [Reference]()
        for clip in attempts {
            if let reference = try measure(clip, source: "solo", prior: []) {
                references.append(reference)
            }
        }
        for participant in references {
            let identity = participant.clip[0]
            let suffix = "-" + identity.visit
            for clip in attempts {
                let probe = clip[0]
                let role: String
                if identity.subject == probe.subject {
                    role = identity.range == probe.range ? "repeat" : "alternate"
                } else if identity.range == probe.range {
                    role = "other"
                } else {
                    continue
                }
                _ = try measure(clip, source: role + suffix, prior: [participant])
            }
        }
        for descending in [false, true] {
            let sequence = attempts.sorted { a, b in
                descending ? a[0].visit > b[0].visit : a[0].visit < b[0].visit
            }
            var groups = [Int: [Reference]]()
            for clip in sequence {
                let key = clip[0].range
                let source = descending ? "descending" : "ascending"
                let group = groups[key] ?? []
                if let accepted = try measure(clip, source: source, prior: group) {
                    groups[key, default: []].append(accepted)
                }
            }
        }
        for mode in [Observation.plane, .absent, .rgb] {
            for clip in attempts {
                let group = references.filter { $0.clip[0].range == clip[0].range }
                _ = try measure(clip, source: "negative-" + mode.rawValue, prior: group, mode: mode)
            }
        }
        evidence("Z", attempts.count, references.count)
    }

    static func main() throws {
        let args = CommandLine.arguments
        guard args.count == 2 else { throw Retry("mode") }
        let clips = try Exposure.schedule(URL(fileURLWithPath: args[1]))
        let enrollments = clips.filter { $0[0].task == "enroll" }
        guard !enrollments.isEmpty else { throw Retry("schedule") }
        try Self(sampler: Sampler()).run(enrollments)
    }
}
