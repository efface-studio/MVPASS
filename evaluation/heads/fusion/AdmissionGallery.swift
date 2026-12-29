import Foundation

/// Counterfactual only. Capture requires the complete production checks.
/// Proposed member lists exist only for comparing the same held-out visits.
@main
struct AdmissionGallery {
    struct Capture {
        let clip: Exposure
        let sample: AdmissionEvidence.Sample?
    }

    struct Gallery {
        let name: String
        let members: [Capture]
        var labels: String { members.map { $0.clip.subject }.joined() }
        var templates: [PairedTemplate] { members.compactMap { $0.sample?.template } }
    }

    let sampler: Sampler

    func capture(_ frames: [Exposure]) throws -> Capture {
        let first = frames[0]
        var session = HeadSession(.mesh, enrolling: true, roster: Roster())
        var front = [PairedView]()
        var times = [Int64]()
        var last: Int64 = 0
        for frame in frames {
            let previous = session.directionCounts[0]
            try autoreleasepool {
                try session.observe(frame, source: "isolated", sampler: sampler)
            }
            let count = session.directionCounts[0]
            if count < previous {
                front.removeAll()
                times.removeAll()
            } else if count == previous + 1 {
                front.append(try session.proof.frontalSample(at: frame.ms + 1000))
                times.append(frame.ms)
            }
            last = frame.ms
            if session.status != "unfinished" { break }
        }
        evidence("C", first.dataset, first.visit, first.range, session.status, last, times.count)
        guard session.status == "registered" else { return Capture(clip: first, sample: nil) }
        let reference = try session.proof.registration(session.samples)
        guard LocalMatch.consistent(reference.originals) else { throw Retry("inconsistent") }
        let sample = AdmissionEvidence.Sample(template: reference, front: front, milliseconds: times)
        return Capture(clip: first, sample: sample)
    }

    private func verdict(
        _ probe: Capture, comparedTo others: [Capture], useFront: Bool
    ) throws -> (String, String) {
        guard let fresh = probe.sample else { return ("incomplete", "-") }
        var strong = [String]()
        for other in others {
            guard let stored = other.sample else { throw Retry("missing-reference") }
            let comparison = try AdmissionEvidence(fresh, stored)
            switch useFront ? comparison.multiView : comparison.base {
            case .weak: break
            case .strong: strong.append(other.clip.subject)
            case .ambiguous: return ("ambiguous", "-")
            }
        }
        if strong.count > 1 { return ("ambiguous", "-") }
        return strong.first.map { ("strong", $0) } ?? ("weak", "-")
    }

    private func galleries(_ captures: [Capture]) throws -> [Gallery] {
        let sets = Dictionary(grouping: captures, by: { $0.clip.range })
        var plans = [Gallery]()
        for mm in sets.keys.sorted() {
            guard let rows = sets[mm], rows.count == Set(rows.map { $0.clip.subject }).count
            else { throw Retry("schedule") }
            for descending in [false, true] {
                let order = descending ? "descending" : "ascending"
                let sequence = rows.sorted {
                    descending ? $0.clip.subject > $1.clip.subject : $0.clip.subject < $1.clip.subject
                }
                for arm in ["base", "front", "pool"] {
                    let source = "\(arm)-\(order)-\(mm)"
                    let useFront = arm == "front"
                    var group = [Capture]()
                    for new in sequence {
                        let result = try verdict(new, comparedTo: group, useFront: useFront)
                        // The pool is a deliberate upper-bound diagnostic:
                        // include even ambiguous captures to test collisions.
                        if new.sample != nil && (arm == "pool" || result.0 == "weak") {
                            group.append(new)
                        }
                        evidence(
                            "A", source, new.clip.subject, arm == "pool" ? "control" : result.0, result.1,
                            group.map { $0.clip.subject }.joined())
                    }
                    guard !group.isEmpty else { throw Retry("empty") }
                    let gallery = Gallery(name: source, members: group)
                    for probe in captures {
                        let result = try verdict(probe, comparedTo: group, useFront: useFront)
                        evidence(
                            "U", source, gallery.labels, probe.clip.subject, probe.clip.range, result.0,
                            result.1)
                    }
                    plans.append(gallery)
                }
            }
        }
        return plans
    }

    private func assess(_ frames: [Exposure], reference: Roster, plans: [Gallery]) throws {
        let first = frames[0]
        var session = HeadSession(.mesh, enrolling: false, roster: reference)
        var last: Int64 = 0
        for frame in frames {
            try autoreleasepool {
                try session.observe(frame, source: "scan", sampler: sampler)
            }
            last = frame.ms
            if session.status != "unfinished" { break }
        }
        for plan in plans {
            let id = plan.members.map { $0.clip.subject }
            func record(_ method: String, _ state: String, _ index: Int?) {
                evidence(
                    "Q", first.dataset, first.visit, first.range, first.subject,
                    plan.name, plan.labels, method, state, index.map { id[$0] } ?? "-", last)
            }
            // AttendanceScan consults the gallery only after the third real
            // observation. Compare precisely that window in all arms.
            guard session.result != nil,
                let comparison = session.proof.auditScan(plan.templates)
            else {
                for method in ["direct", "region", "review"] {
                    record(method, session.result == nil ? session.status : "incomplete", nil)
                }
                continue
            }
            let (direct, region, review) = comparison
            record("direct", String(describing: direct.reason), direct.index)
            record("region", region.reason, region.index)
            record("review", String(describing: review.reason), review.index)
            #if MVPASS_GALLERY_CAUSES
                let diagnostic = try session.proof.explain(plan.templates, direct: direct, supported: region)
                evidence(
                    "H", first.visit, plan.name, diagnostic.causes, diagnostic.firstPeaks,
                    diagnostic.firstMajorities, diagnostic.pooled, diagnostic.single,
                    diagnostic.peakMargin.map(decimal) ?? "-", diagnostic.majorityMargin.map(decimal) ?? "-")
            #endif
        }
    }

    func run(_ clips: [[Exposure]]) throws {
        let captures = try clips.filter { $0[0].task == "enroll" }.map(capture)
        let scans = clips.filter { $0[0].task == "scan" }
        let names = Set(scans.map { $0[0].dataset })
        guard let first = captures.first(where: { $0.sample != nil }),
            let template = first.sample?.template, names.count == 1
        else { throw Retry("schedule") }
        var reference = Roster()
        guard reference.register(first.clip.subject, template.originals) == "registered" else {
            throw Retry("invalid-registration")
        }
        reference.confirmation.append(template)
        let plans = try galleries(captures)
        for visit in scans { try assess(visit, reference: reference, plans: plans) }
        evidence("Z", captures.count, plans.count, scans.count)
    }

    static func main() throws {
        let args = CommandLine.arguments
        guard args.count >= 2 else { throw Retry("mode") }
        let clips = try args.dropFirst().flatMap { try Exposure.schedule(URL(fileURLWithPath: $0)) }
        try AdmissionGallery(sampler: Sampler()).run(clips)
    }
}
