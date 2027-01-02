import Foundation

/// A separate axis for each unit vector. Keep the primary representation
/// distinct from its correlated projections. All axes use the same input
/// timestamps, references and best-pose/centroid aggregation.
struct RegionSupport {
    private enum Axis: Int, CaseIterable {
        case primary, upper, nose, band, broad, balancedBroad, translucent, oval, balanced
        case lowDirect, lowReflected, pairedBand, pairedEyes, pairedLower
    }

    private struct Measures {
        var values = [Double](repeating: 0, count: Axis.allCases.count)
        subscript(_ key: Axis) -> Double {
            get { values[key.rawValue] }
            set { values[key.rawValue] = newValue }
        }

        var suppressed: Double {
            (self[.band] + self[.broad] + self[.balancedBroad]) / 3
        }

        var bilateral: Double {
            (self[.pairedBand] + self[.pairedEyes] + self[.pairedLower]) / 3
        }

        var exposureFloor: Double {
            let smoothed = (self[.lowDirect] + self[.lowReflected]) / 2
            return min(smoothed, self[.oval], self[.balanced])
        }

        mutating func add(_ other: Measures) {
            for i in values.indices { values[i] += other.values[i] }
        }

        static func cosine(_ a: PairedView, _ b: PairedView) -> Measures {
            func dot(_ x: [Double], _ y: [Double]) -> Double {
                var result = 0.0
                for i in x.indices { result += x[i] * y[i] }
                return result
            }
            let x = a.regions
            let y = b.regions
            var result = Measures()
            result[.primary] = a.pairedCosine(b)
            result[.upper] = dot(x.upper, y.upper)
            result[.nose] = dot(x.nose, y.nose)
            result[.band] = a.eyeAttenuated.similarity(b.eyeAttenuated)
            result[.broad] = x.broad.similarity(y.broad)
            result[.balancedBroad] = x.balancedBroad.similarity(y.balancedBroad)
            result[.translucent] = x.translucent.similarity(y.translucent)
            result[.oval] = x.oval.similarity(y.oval)
            result[.balanced] = x.balanced.similarity(y.balanced)
            result[.lowDirect] = a.lowDirect.similarity(b.lowDirect)
            result[.lowReflected] = a.lowReflected.similarity(b.lowReflected)
            result[.pairedBand] = (result[.band] + x.reflectedBand.similarity(y.reflectedBand)) / 2
            result[.pairedEyes] =
                (x.eyePair.direct.similarity(y.eyePair.direct)
                    + x.eyePair.reversed.similarity(y.eyePair.reversed)) / 2
            result[.pairedLower] =
                (x.lowerPair.direct.similarity(y.lowerPair.direct)
                    + x.lowerPair.reversed.similarity(y.lowerPair.reversed)) / 2
            return result
        }
    }

    struct Group {
        fileprivate let views: [PairedView]
        private let norms: [Double]
        fileprivate var lengths: [Double] { norms }

        init(_ views: [PairedView]) throws {
            guard !views.isEmpty else { throw Retry("incomplete") }
            var sums = Measures()
            for a in views {
                for b in views { sums.add(.cosine(a, b)) }
            }
            guard sums.values.allSatisfy({ $0.isFinite && $0 > .ulpOfOne }) else {
                throw Retry("vector")
            }
            norms = sums.values.map { sqrt($0) }
            self.views = views
        }
    }

    let primary: Double
    let rawFrames: [Double]
    let score: Double
    let frames: [Double]
    let minimum: Double
    #if MVPASS_ARC_REPLAY
        let arcEvidence: [ArcEvidence]
    #endif

    private static func support(_ values: [Measures], template: Group) -> Measures {
        var result = Measures()
        for axis in Axis.allCases {
            var sum = 0.0
            var peak = -1.0
            for row in values {
                sum += row[axis]
                peak = max(peak, row[axis])
            }
            let centroid = sum / template.lengths[axis.rawValue]
            result[axis] = (min(1, peak) + min(1, max(-1, centroid))) / 2
        }
        return result
    }

    init(probes: Group, template: PairedTemplate) {
        let references = template.regions
        var projection = Array(repeating: Measures(), count: references.views.count)
        var frameScores = [Measures]()
        #if MVPASS_ARC_REPLAY
            var raw = [ArcEvidence]()
        #endif
        for probe in probes.views {
            let row = references.views.map { Measures.cosine(probe, $0) }
            #if MVPASS_ARC_REPLAY
                // Give the front and both turns equal treatment. Do not choose
                // a reference using the query score, direction label or identity.
                let count = 2 * Double(row.count)
                raw.append(ArcEvidence(
                    interior: row.reduce(0.0) { $0 + $1[.oval] + $1[.balanced] } / count,
                    partial: row.reduce(0.0) { $0 + $1[.pairedEyes] + $1[.pairedLower] } / count))
            #endif
            for i in row.indices { projection[i].add(row[i]) }
            frameScores.append(Self.support(row, template: references))
        }
        #if MVPASS_ARC_REPLAY
            arcEvidence = raw
        #endif
        for i in projection.indices {
            for axis in Axis.allCases {
                projection[i][axis] /= probes.lengths[axis.rawValue]
            }
        }
        let pooled = Self.support(projection, template: references)
        let p = pooled[.primary]
        let gap = LocalMatch.separation
        let base = PairedTemplate.minimumSupport
        let texture = min(pooled[.upper], pooled[.nose])
        let weakTexture = texture + gap < p
        let suppressed = pooled.suppressed
        let eyeAxes: [Axis] = [.band, .broad, .balancedBroad]
        let n = Double(references.views.count)
        func enrollmentConsistency(_ axes: [Axis]) -> Double {
            axes.reduce(0.0) { sum, axis in
                let r = references.lengths[axis.rawValue] / n
                return sum + r * r
            } / Double(axes.count)
        }
        let required = enrollmentConsistency(eyeAxes)
        let symmetric: [Axis] = [.pairedBand, .pairedEyes, .pairedLower]
        let mirrored = pooled.bilateral
        let sixWay = (mirrored + suppressed) / 2
        primary = p
        rawFrames = frameScores.map { $0[.primary] }

        // Corroborate occlusion by comparing several distinct suppression
        // widths and a partially transparent view. Never choose a different
        // mask per frame or award extra votes for the same observation.
        let occlusionFloor = 0.85
        let bilateralFloor = max(template.requiredSupport, occlusionFloor)
        let bilateralFrames = frameScores.map { ($0.bilateral + $0[.translucent]) / 2 }
        if weakTexture, suppressed >= max(required, occlusionFloor), suppressed - p > gap,
            pooled[.balancedBroad] >= occlusionFloor, pooled[.translucent] >= base,
            frameScores.allSatisfy({ $0.suppressed >= occlusionFloor - gap })
        {
            score = suppressed
            frames = frameScores.map { ($0[.primary] + $0.suppressed) / 2 }
            minimum = max(template.requiredSupport, occlusionFloor)
        } else if texture > 0, texture + 2 * gap < p,
            pooled[.balancedBroad] >= occlusionFloor, pooled[.translucent] >= base,
            mirrored > p + gap, mirrored >= max(bilateralFloor, enrollmentConsistency(symmetric)),
            sixWay >= max(bilateralFloor, enrollmentConsistency(eyeAxes + symmetric)),
            symmetric.allSatisfy({ axis in
                pooled[axis] >= occlusionFloor
                    && frameScores.allSatisfy { $0[axis] >= occlusionFloor - gap }
            }),
            bilateralFrames.allSatisfy({ $0 >= bilateralFloor - gap })
        {
            // A convincing pair of lookalikes can pass a lower-face-only
            // comparison. All three symmetric signals and the independent
            // checks above must agree with the enrollee's own variation.
            score = sixWay
            frames = bilateralFrames
            minimum = bilateralFloor
        } else if texture > 0, weakTexture, p >= base, p < template.requiredSupport,
            pooled.exposureFloor >= max(base + gap, template.requiredSupport),
            frameScores.allSatisfy({ $0[.primary] >= base - gap && $0.exposureFloor >= base })
        {
            // Only when every exposure-corrected, inner-face and smoothed
            // observation agrees. Keep their minimum, never the best score.
            score = pooled.exposureFloor
            frames = frameScores.map(\.exposureFloor)
            minimum = max(base + gap, template.requiredSupport)
        } else {
            // The normal path can only lower the primary score. With global
            // texture loss, require exposure and inner-face support before
            // relying on the balanced view instead of the masked views.
            let cap: Double
            if weakTexture, suppressed + gap < p, pooled[.balanced] >= base, pooled[.oval] >= base - gap {
                cap = (2 * p + pooled[.balanced]) / 3
            } else {
                cap = (2 * p + pooled[.oval] + pooled[.balanced] + pooled[.balancedBroad]) / 5
            }
            score = min(p, cap)
            frames = rawFrames
            minimum = template.requiredSupport
        }
    }
}
