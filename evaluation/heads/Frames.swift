import AVFoundation
import CoreImage
import Foundation

/// Only local, synthetic fixtures. The expected label is never a detector input.
struct Exposure {
    let key, task, camera, subject, condition, depth: String
    let range: Int
    let ms: Int64
    let path: URL
    var visit: String { String(key.prefix(5)) }
    var dataset: String { path.lastPathComponent }

    init(row: Substring, in directory: URL) throws {
        let cells = row.split(separator: "\t").map(String.init)
        guard cells.count == 8,
            cells[0].range(
                of: #"^[0-9]{5}_[0-9]{4}$"#,
                options: .regularExpression) != nil,
            ["reference", "probe", "enroll", "scan"].contains(cells[1]),
            ["hd", "fhd", "upright", "wide", "fast", "five"].contains(cells[2]),
            cells[3].count == 1, "ABCDEFGHIJKLMNOPQRSTUV".contains(cells[3]),
            let mm = Int(cells[4]), (400...4000).contains(mm),
            let time = Int64(cells[6]), time >= 0,
            ["-", "mesh", "plane", "absent"].contains(cells[7])
        else { throw Retry("schedule") }
        key = cells[0]
        task = cells[1]
        camera = cells[2]
        subject = cells[3]
        range = mm
        condition = cells[5]
        ms = time
        depth = cells[7]
        path = directory
    }

    static func schedule(_ dir: URL) throws -> [[Exposure]] {
        let index = try String(contentsOf: dir.appendingPathComponent("frames.tsv"), encoding: .utf8)
        let rows = try index.split(separator: "\n").map { try Exposure(row: $0, in: dir) }
        guard !rows.isEmpty, rows.count <= 100_000 else { throw Retry("schedule-size") }
        #if MVPASS_SCALE_REPLAY
            guard rows.allSatisfy({ dir.lastPathComponent == "scale-" + $0.camera })
            else { throw Retry("scale-fixture") }
            let referenceLabels = "ABCDEFGHIJKLMNOPQRSTUV"
        #else
            let referenceLabels = "ABCDGHIJSTUV"
        #endif
        let groups = Dictionary(grouping: rows, by: \.visit)
        return try groups.keys.sorted().map { key in
            let batch = groups[key]!
            let first = batch[0]
            guard batch.count <= 600, first.ms == 0,
                first.task != "reference" || (batch.count == 5 && referenceLabels.contains(first.subject)),
                first.task != "probe" || batch.count == 3,
                batch.enumerated().allSatisfy({ i, e in
                    e.key == key + String(format: "_%04d", i) && e.camera == first.camera
                        && e.subject == first.subject && e.task == first.task && e.range == first.range
                        && e.condition == first.condition && e.depth == first.depth
                        && (i == 0 || batch[i - 1].ms < e.ms)
                })
            else { throw Retry("sequence") }
            return batch
        }
    }
}

final class Decoder {
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var target: CVPixelBuffer?
    #if MVPASS_ENROLLMENT_AUDIT
        var lighting: ExposureControl = .original
    #endif

    func decode(_ exposure: Exposure) throws -> CVPixelBuffer {
        let url = exposure.path.appendingPathComponent(exposure.key + ".jpg")
        guard let image = CIImage(contentsOf: url) else { throw Retry("missing-image") }
        let w = Int(image.extent.width)
        let h = Int(image.extent.height)
        guard RGBStream.supports(width: w, height: h) else { throw Retry("image-resolution") }
        if target.map({ CVPixelBufferGetWidth($0) != w || CVPixelBufferGetHeight($0) != h }) ?? true {
            guard CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, nil, &target) == kCVReturnSuccess
            else { throw Retry("allocation") }
        }
        guard let target else { throw Retry("buffer") }
        #if MVPASS_ENROLLMENT_AUDIT
            context.render(try lighting.render(image), to: target)
        #else
            context.render(image, to: target)
        #endif
        return target
    }
}

func evidence(_ values: Any...) {
    let record = values.map { String(describing: $0) }.joined(separator: "\t")
    #if MVPASS_REPLAY_APP
        ReplayLog.write(record)
    #else
        print(record)
    #endif
}

func decimal(_ value: Double) -> String { String(format: "%.5f", value) }
