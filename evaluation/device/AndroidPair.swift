import AVFoundation
import CoreImage
import CryptoKit
import Darwin
import Foundation

// A debug-only interoperability test. Only explicitly pinned public fixtures can
// reach the pipe. No camera, membership directory, service, files or console logs.
@main
struct AppleReference {
    static func main() throws {
        guard CommandLine.arguments.count == 3, let fd = Int32(CommandLine.arguments[2]), fd > 2 else {
            throw Retry("local-pipe")
        }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFIFO else { throw Retry("local-pipe") }
        let pipe = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        let sources = URL(fileURLWithPath: CommandLine.arguments[1])
        let context = CIContext()
        let embedder = try Embedder()
        for (file, checksum) in [
            ("portrait.jpg", "a6f11efaa834706db23f275b6115058fa87fc7f14362681e6abe14e82749de3e"),
            ("check-in.webp", "4485593fba3f0759bd8233edc56204285fdd57605dde3f3bea6016bdeabfcd20"),
            ("T1.jpg", "f4455149f488f76205fdee5499ec5261d08ef6279a1cff7b778ea85405331e94"),
            ("F1.jpg", "4b11b5d7a8a8e4a88f5f16a5426a0a7692e39e5bb45bb03b4ebe5e1606336860"),
            ("F2.jpg", "fbbea73450ae9d9bb555c8ccac77bf39d234261fe3be4190e3ed2999690c485f")
        ] {
            let data = try Data(contentsOf: sources.appendingPathComponent(file))
            guard SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == checksum,
                  let raw = CIImage(data: data) else { throw Retry("fixture") }
            let image = ["T1.jpg","F1.jpg","F2.jpg"].contains(file) ? raw.oriented(.right) : raw
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, Int(image.extent.width), Int(image.extent.height),
                                kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw Retry("buffer") }
            context.render(image, to: buffer)
            var line = "-"
            do {
                try withTrialFrame(buffer, enrollment:true, motionCheck:true) { faces, rgb in
                    guard let index = RGBSession.foreground(faces) else { throw Retry("subject") }
                    let input = try rgb.align(faces[index], TrialAlignment(), border:.sfaceEnrollment)
                    line = try embedder.extract(input).encoded
                }
            } catch let skip as Retry {
                guard skip.reason != "model" else { throw skip }
                FileHandle.standardError.write(Data("Apple skipped \(file) \(skip.reason)\n".utf8))
            }
            try pipe.write(contentsOf: Data("\(file) \(line)\n".utf8))
        }
        try pipe.close()
    }
}
