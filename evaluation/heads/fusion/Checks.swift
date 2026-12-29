import Foundation

/// Deterministic unit-vector fixtures. Do not load a model, camera or registry.
@main
struct Checks {
    static func main() throws {
        do {
            _ = try AlignedBand.lowPass([0])
            preconditionFailure("truncated aligned image")
        } catch let r as Retry { precondition(r.reason == "vector") }
        var impulse = [Float](repeating: 0, count: pixelCount)
        let middle = (side / 2 * side + side / 2) * 3
        impulse[middle] = 128
        let band = try AlignedBand.lowPass(impulse)
        precondition(band[middle] == 18 && band[middle + 3] == 12)
        precondition(band[middle + 3 * side] == 12 && band[middle + 1] == 0)
        precondition(band.reduce(0, +) == 128 && impulse[middle] == 128)
        var contrast = [Float](repeating: -1, count: pixelCount)
        try AlignedBand.attenuateEyewear(&contrast)
        for channel in 0..<3 {
            precondition(contrast[3 * side * 52 + channel] == 0)
            precondition(contrast[3 * side * 35 + channel] == -0.5)
            precondition(contrast[3 * side * 63 + channel] == -0.5)
            precondition(contrast[3 * side * 67 + channel] == -1)
        }
        var truncated: [Float] = []
        do {
            try AlignedBand.attenuateEyewear(&truncated)
            preconditionFailure("truncated auxiliary band")
        } catch let r as Retry { precondition(r.reason == "vector") }
        func axis(_ x: Float, _ y: Float) throws -> Vector {
            try Vector([x, y] + [Float](repeating: 0, count: dim - 2))
        }
        let a = try axis(1, 0)
        let b = try axis(0, 1)
        let c = try axis(0.60, 0.80)
        let d = try axis(0.80, 0.60)
        let e = try axis(-1, 0)
        func sample(_ direct: Vector, _ reflected: Vector, x: Double = 100, small: Bool = false)
            -> PairedView
        {
            PairedView(
                direct: direct, reflected: reflected, lowDirect: direct, lowReflected: reflected,
                eyeAttenuated: direct,
                center: Point(x: x, y: 100), width: 80, compact: small)
        }
        let first = sample(a, b)
        let other = sample(b, a)
        let gallery = try PairedTemplate(Array(repeating: first, count: 5))
        let second = try PairedTemplate(Array(repeating: other, count: 5))
        let probes = [first, first, first]
        func check(
            _ probes: [PairedView], _ gallery: [PairedTemplate], _ reason: String, _ index: Int? = nil
        ) {
            let result = PairedMatch.assess(probes, against: gallery)
            precondition(result.reason == reason && result.index == index)
        }
        do {
            _ = try PairedTemplate([first, first, first])
            preconditionFailure("partial enrollment")
        } catch let r as Retry { precondition(r.reason == "incomplete") }
        func score(_ views: [PairedView]) -> Double {
            PairedMatch.assess(views, against: [gallery]).scores[0]
        }
        precondition(abs(score(probes) - 1) < 1e-6)
        precondition(abs(score(Array(repeating: sample(c, d), count: 3)) - 0.6) < 1e-6)
        let tilted = sample(d, c)
        precondition(abs(score([first, tilted, first]) - 2.8 / sqrt(8.2)) < 1e-6)
        let mirrored = try sample(axis(0.80, -0.60), axis(-0.60, 0.80))
        let tight = try PairedTemplate([first, first, tilted, first, first])
        let broad = try PairedTemplate([first, first, tilted, first, mirrored])
        precondition(abs(tight.requiredSupport - 0.872) < 1e-6)
        precondition(broad.requiredSupport == 0.75)
        precondition(gallery.requiredSupport == 1)
        // A lookalike with 0.80 support clears the global minimum, but not
        // the additional condition for a tightly clustered registration.
        check(Array(repeating: tilted, count: 3), [gallery], "unknown")
        check(probes, [tight], "match", 0)
        // An orthogonal perturbation leaves the auxiliary cue independent
        // of the full-view score. It cannot promote a weak primary frame.
        func perturbed(_ cosine: Float, witness: Vector) throws -> PairedView {
            let tail = [sqrt(1 - cosine * cosine)] + [Float](repeating: 0, count: dim - 3)
            let native = try Vector([cosine, 0] + tail)
            let mirror = try Vector([0, cosine] + tail)
            return PairedView(
                direct: native, reflected: mirror, lowDirect: native, lowReflected: mirror,
                eyeAttenuated: witness, center: first.center, width: first.width, compact: false)
        }
        let corroborated = try perturbed(0.72, witness: a)
        let unstable = try perturbed(0.72, witness: c)
        let poorPrimary = try perturbed(0.68, witness: a)
        check(Array(repeating: corroborated, count: 3), [broad], "match", 0)
        check(Array(repeating: corroborated, count: 3), [tight], "unknown")
        check(Array(repeating: poorPrimary, count: 3), [broad], "unknown")
        check([corroborated, unstable, corroborated], [broad], "unknown")
        check([first, try perturbed(1, witness: e), first], [broad], "changed")
        check(probes, [], "empty")
        check([first, first], [gallery], "incomplete")
        check(probes, [gallery, second], "match", 0)
        check(probes, [second, gallery], "match", 1)
        check(probes, [gallery, gallery], "ambiguous")
        check(probes, [second], "unknown")
        check([first, other, first], [gallery], "changed")
        check([first, sample(a, b, x: 150), first], [gallery], "changed")
        check([first, sample(c, d, small: true), first], [gallery], "changed")
        // A strong vote cannot be turned into a definite rejection by a weak majority.
        let weak = sample(c, d)
        check([first, weak, weak], [gallery], "ambiguous")
        // The direct matcher would approve these. The auxiliary channel can veto.
        check(Array(repeating: sample(a, e), count: 3), [gallery], "unknown")
        let inconsistentBand = PairedView(
            direct: a, reflected: b, lowDirect: e, lowReflected: b,
            eyeAttenuated: a,
            center: first.center, width: first.width, compact: false)
        check([first, inconsistentBand, first], [gallery], "changed")
        check(Array(repeating: inconsistentBand, count: 3), [gallery], "unknown")
        // The paired score is high but a direct rival blocks the old matcher.
        let competitor = try PairedTemplate(Array(repeating: sample(c, e), count: 5))
        check(probes, [gallery, competitor], "ambiguous")
        let narrow = Face(
            center: Point(x: 60, y: 60), width: 50, yaw: 0,
            marks: [
                Point(x: 52, y: 55), Point(x: 68, y: 55), Point(x: 60, y: 64),
                Point(x: 53, y: 74), Point(x: 67, y: 74),
            ])
        precondition(TrialAlignment().distance(narrow, width: 120) == "closer")
        precondition(NativeDetail().distance(narrow, width: 120) == nil)
        var poor = narrow
        poor.originalEyeSpan = 10
        precondition(NativeDetail().distance(poor, width: 120) == "closer")
        func crop(_ width: Double, x: Double = 60, eye: Double = 52) -> Face {
            var points = narrow.marks
            points[0] = Point(x: eye, y: 55)
            return Face(center: Point(x: x, y: 60), width: width, yaw: 0, marks: points)
        }
        // A measured scale disagreement is corrected only if the five points
        // and original eye span agree. A different track still blocks fusion.
        precondition(NativeDetail.trackingWidth(narrow, crop(68), crop(69)) == 68)
        precondition(NativeDetail.trackingWidth(narrow, crop(68), crop(69, eye: 50)) == 50)
        precondition(NativeDetail.trackingWidth(narrow, crop(68), crop(69, x: 68)) == nil)
        try checkAdmissionGroups(a, b)
        SurfaceChecks.run()
        print("paired checks passed")
    }

    private static func checkAdmissionGroups(_ a: Vector, _ b: Vector) throws {
        let first = Array(repeating: a, count: 5)
        let different = Array(repeating: b, count: 5)
        let order = Order(candidates: ["one": first, "two": first, "three": different, "short": [a]])
        let oversized = Order(
            candidates: Dictionary(uniqueKeysWithValues: (0..<9).map { ("case-\($0)", first) }))
        do {
            _ = try oversized.alternatives(source: "bounds")
            preconditionFailure("exhaustive order search must have a bound")
        } catch let r as Retry { precondition(r.reason == "order-size") }
        let ids = ["one", "two", "three", "short"]
        let eligible = Set(ids.dropLast())
        let forward = try ScalePlan.snapshots(
            ids, order: order, eligible: eligible, reverse: false, sizes: [2, 4])
        let reverse = try ScalePlan.snapshots(
            ids, order: order, eligible: eligible, reverse: true, sizes: [2, 4])
        precondition(forward.count == 4 && reverse.count == 4)
        // Duplicates cannot coexist in a real roster. Incomplete templates
        // cannot enter either a real roster or the hypothetical comparison.
        precondition(forward[0].method == "seq" && forward[0].members == ["one"])
        precondition(forward[1].method == "pool" && forward[1].members == ["one", "two"])
        precondition(forward[2].members == ["one", "three"])
        precondition(forward[3].members == ["one", "two", "three"])
        precondition(reverse[2].method == "rev" && reverse[2].members == ["three", "two"])
        precondition(reverse[3].method == "back" && reverse[3].members == ["three", "two", "one"])
        do {
            _ = try ScalePlan.snapshots(ids, order: order, eligible: eligible, reverse: false)
            preconditionFailure("short gallery sweep")
        } catch let r as Retry { precondition(r.reason == "scale-sequence") }
    }
}
