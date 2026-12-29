import AVFoundation
import Foundation

final class Comparison {
    let decoder = Decoder()
    let embedder: Embedder
    let pad: PresentationModel
    var rosters: [String: Roster] = [:]
    var orders: [String: Order] = [:]

    init() throws {
        embedder = try Embedder()
        pad = try PresentationModel()
    }

    func sample(_ e: Exposure) throws -> Vector? {
        let enrolling = e.task == "reference"
        let image = try decoder.decode(e)
        var n = 0
        var ready = false
        var width = 0
        var center = -1
        var result: Vector?
        var score = "-"
        var phase = "ok"
        let started = DispatchTime.now().uptimeNanoseconds
        do {
            try withTrialFrame(image, enrollment: enrolling, motionCheck: true) { faces, rgb in
                n = faces.count
                guard let i = RGBSession.foreground(faces) else { throw Retry(n == 0 ? "none" : "crowd") }
                var face = faces[i]
                center = Int(face.center.x.rounded())
                width = Int(face.width.rounded())
                let quality = TrialAlignment()
                if let issue = quality.distance(face, width: rgb.width) { throw Retry(issue) }
                let pose = try TrialPose(face)
                if !face.yaw.isFinite { face.yaw = pose.offset * 65 }
                var pixels = try rgb.align(face, quality, border: enrolling ? .sfaceEnrollment : .sfaceContext)
                defer {
                    _ = pixels.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
                }
                _ = try TrialQuality.score(pixels)
                result = try embedder.extract(pixels)
                ready = RGBPresence.Reading(faces[i])?.atRest == true
                score = decimal(Double(try pad.score(face, rgb)))
            }
        } catch let issue as Retry {
            guard issue.reason != "model" else { throw issue }
            phase = issue.reason
        }
        let ms = Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6
        evidence(
            "F", e.dataset, e.key, n, width, center, phase, result == nil ? 0 : 1, ready ? 1 : 0, score,
            decimal(ms))
        return result
    }

    func run(_ batch: [Exposure]) throws {
        let e = batch[0]
        guard e.task == "reference" || e.task == "probe" else { throw Retry("expected-comparison") }
        let vectors = try batch.compactMap { frame in try autoreleasepool { try sample(frame) } }
        if e.task == "reference" {
            let name = "\(e.camera)-\(e.range)"
            if orders[name]?.candidates[e.subject] != nil { throw Retry("duplicate-reference") }
            orders[name, default: Order()].candidates[e.subject] = vectors
            let status = rosters[name, default: Roster()].register(e.subject, vectors)
            evidence("R", e.dataset, e.visit, name, rosters[name]!.labels, status)
        } else {
            for name in rosters.keys.sorted() {
                rosters[name]!.assess(vectors, source: name, visit: e)
            }
        }
    }
}

@main
struct Compare {
    static func main() throws {
        let test = try Comparison()
        // Read every enrollment before any comparison, so the gallery is
        // identical for every visit independent of input argument order.
        let visits = try CommandLine.arguments.dropFirst().flatMap {
            try Exposure.schedule(URL(fileURLWithPath: $0))
        }
        for task in ["reference", "probe"] {
            for batch in visits where batch[0].task == task {
                try test.run(batch)
            }
            if test.rosters.isEmpty { throw Retry("missing-reference") }
            if task == "reference" {
                for source in test.orders.keys.sorted() {
                    for (name, roster) in test.orders[source]!.alternatives(source: source) {
                        test.rosters[name] = roster
                    }
                }
            }
        }
    }
}
