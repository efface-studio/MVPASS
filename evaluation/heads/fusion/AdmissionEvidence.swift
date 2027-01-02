import Foundation

/// Offline evidence about two independently completed, live-gated synthetic
/// enrollments. This type knows no account, expected identity, order or range.
struct AdmissionEvidence {
    enum Outcome: String {
        case weak, strong, ambiguous
    }

    struct Sample {
        let template: PairedTemplate
        let front: [PairedView]
        let milliseconds: [Int64]

        var continuous: Bool {
            guard front.count == 3, milliseconds.count == 3 else { return false }
            return milliseconds[2] - milliseconds[0] <= 1200
                && zip(milliseconds, milliseconds.dropFirst()).allSatisfy {
                    (1...550).contains($1 - $0)
                }
        }
    }

    let base: Outcome
    let multiView: Outcome

    private static func frontalConflict(_ a: Sample, _ b: Sample) -> Bool {
        guard a.continuous else { return true }
        let result = RegionMatch.assess(a.front, against: [b.template])
        return result.reason != "unknown" || result.index != nil
    }

    init(_ a: Sample, _ b: Sample) throws {
        let x = a.template.recordedPoses
        let y = b.template.recordedPoses
        guard x.count == 5, y.count == 5 else { throw Retry("incomplete") }
        var rawMax = -1.0
        var pairedMax = -1.0
        var sums = (cross: 0.0, xx: 0.0, yy: 0.0)
        var channels = (paired: [Double](), oval: [Double](), balanced: [Double]())
        for i in x.indices {
            channels.paired.append(x[i].pairedCosine(y[i]))
            channels.oval.append(x[i].regions.oval.similarity(y[i].regions.oval))
            channels.balanced.append(x[i].regions.balanced.similarity(y[i].regions.balanced))
            for j in y.indices {
                let paired = x[i].pairedCosine(y[j])
                rawMax = max(rawMax, x[i].direct.similarity(y[j].direct))
                pairedMax = max(pairedMax, paired)
                sums.cross += paired
                sums.xx += x[i].pairedCosine(x[j])
                sums.yy += y[i].pairedCosine(y[j])
            }
        }
        guard min(sums.xx, sums.yy) > 0 else { throw Retry("vector") }
        let center = sums.cross / sqrt(sums.xx * sums.yy)
        let angles = [channels.paired, channels.oval, channels.balanced]
        let values = [center] + angles.map { $0.reduce(0, +) / Double($0.count) }
        let floor = PairedTemplate.minimumSupport
        let agrees = [a, b].enumerated().allSatisfy { i, fresh in
            let gallery = (i == 0 ? b : a).template.originals
            return fresh.template.originals.allSatisfy {
                LocalMatch.support($0, against: gallery).majority >= LocalMatch.reference
            }
        }
        if agrees, values.allSatisfy({ $0 >= 0.85 }),
            angles.allSatisfy({ $0.allSatisfy { $0 >= floor } })
        {
            base = .strong
            multiView = .strong
        } else if values.allSatisfy({ $0 < floor }), pairedMax < floor {
            base = rawMax < floor ? .weak : .ambiguous
            // Investigate an isolated direct peak only when all three
            // frontal observations in each direction exist. Both directions
            // must explicitly reject the other five-pose template. A missing,
            // changing or ambiguous track cannot resolve a conflict.
            let bounded = rawMax < min(a.template.requiredSupport, b.template.requiredSupport)
            let confirm = bounded && !Self.frontalConflict(a, b) && !Self.frontalConflict(b, a)
            multiView = confirm ? .weak : .ambiguous
        } else {
            base = .ambiguous
            multiView = .ambiguous
        }
    }
}
