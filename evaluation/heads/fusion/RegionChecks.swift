import Foundation

/// Controlled cosine and continuity cases. No model or camera access.
@main
struct RegionChecks {
    static func main() throws {
        func unit(_ x: Float, _ sign: Float = 1) throws -> Vector {
            try Vector([x, sign * sqrt(1 - x * x)] + [Float](repeating: 0, count: dim - 2))
        }
        func view(
            _ direct: Vector, alternate: Vector? = nil, texture: [Double] = [1, 0],
            suppressed: Vector? = nil, translucent: Vector? = nil
        ) -> PairedView {
            let other = alternate ?? direct
            let mask = suppressed ?? other
            return PairedView(
                direct: direct, reflected: other, lowDirect: other, lowReflected: other,
                eyeAttenuated: mask,
                regions: RegionView(
                    texture: texture, inner: other, suppressed: mask, translucent: translucent ?? other),
                center: Point(x: 0, y: 0), width: 100, compact: false)
        }
        func gallery(_ v: PairedView) throws -> PairedTemplate {
            try PairedTemplate(Array(repeating: v, count: 5))
        }
        func check(_ views: [PairedView], _ templates: [PairedTemplate], _ why: String, _ index: Int? = nil)
        {
            let result = RegionMatch.assess(views, against: templates)
            precondition(result.reason == why && result.index == index)
            if index != nil {
                precondition(result.scores.count == templates.count && result.scores.allSatisfy(\.isFinite))
            }
        }
        let axis = try unit(1)
        let first = view(axis)
        let similar = try view(unit(0.60))
        let other = try view(unit(0))
        let enrolled = try gallery(first)
        let rival = try gallery(similar)
        let probes = Array(repeating: first, count: 3)
        check([], [enrolled], "incomplete")
        check(probes, [], "empty")
        check([first, first, other], [enrolled], "changed")
        // Every single pair is above 0.80. The sudden change, in any slot,
        // still makes these three frames unsuitable for identification.
        let intruder = try view(unit(0.92))
        for i in probes.indices {
            var mixed = probes
            mixed[i] = intruder
            check(mixed, [enrolled], "changed")
        }
        check([other, other, other], [enrolled], "unknown")
        check(probes, [enrolled, enrolled], "ambiguous")
        check(probes, [enrolled], "match", 0)

        // The full direct control is retained. Isolate the effect of an
        // unrelated rival whose raw peak alone defeats the legacy rule.
        let raw = LocalMatch.identify(probes.map(\.direct), gallery: [enrolled.originals, rival.originals])
        precondition(raw.reason == .ambiguous)
        check(probes, [enrolled, rival], "match", 0)
        check(probes, [rival, enrolled], "match", 1)
        let close = try gallery(view(unit(0.96)))
        check(probes, [enrolled, close], "ambiguous")

        // Masked agreement cannot stand in for a direct match. A transparent
        // mask is checked separately, and a single discordant frame blocks.
        let under = try view(unit(0.35), alternate: axis, texture: [0, 1], suppressed: axis)
        check(Array(repeating: under, count: 3), [enrolled], "ambiguous")
        let occluded = try view(unit(0.68), texture: [0, 1], suppressed: axis, translucent: axis)
        check(Array(repeating: occluded, count: 3), [enrolled], "match", 0)
        let unsupported = try view(unit(0.68), texture: [0, 1], suppressed: axis)
        check(Array(repeating: unsupported, count: 3), [enrolled], "unknown")
        check([occluded, occluded, other], [enrolled], "changed")
        print("region checks passed")
    }
}
