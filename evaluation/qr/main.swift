import Foundation
import CoreVideo
import zlib

// A synthetic, neutral chroma plane keeps only the QR luminance variable.
func sample(_ path: String, _ width: Int, _ height: Int) throws -> CVPixelBuffer {
    guard let stream = gzopen(path, "rb") else { throw CocoaError(.fileReadCorruptFile) }
    defer { gzclose(stream) }
    var optional: CVPixelBuffer?
    guard CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                              nil, &optional) == kCVReturnSuccess, let pixelBuffer = optional,
          CVPixelBufferLockBaseAddress(pixelBuffer, []) == kCVReturnSuccess
    else { throw CocoaError(.coderInvalidValue) }
    defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }
    guard let y = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 0),
          let uv = CVPixelBufferGetBaseAddressOfPlane(pixelBuffer, 1)
    else { throw CocoaError(.coderInvalidValue) }
    for row in 0..<height {
        guard gzread(stream, y.advanced(by: row * CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 0)),
                     UInt32(width)) == Int32(width) else { throw CocoaError(.fileReadCorruptFile) }
    }
    memset(uv, 128, CVPixelBufferGetBytesPerRowOfPlane(pixelBuffer, 1) * height / 2)
    return pixelBuffer
}

let directory = CommandLine.arguments[1]
let cases = try String(contentsOfFile: directory + "/cases.tsv", encoding: .ascii).split(separator: "\n")
for (width, height, retry) in [(640, 480, false), (640, 480, true), (1280, 720, true), (1920, 1080, true)] {
    let mode = retry ? String(width) : "old"
    for line in cases {
        try autoreleasepool {
            let fields = line.split(separator: "\t")
            let buffer = try sample("\(directory)/\(fields[0])-\(width).y.gz", width, height)
            let began = DispatchTime.now().uptimeNanoseconds
            let code = MemberScanner.read(buffer, retrySmall: retry)
            let elapsed = (DispatchTime.now().uptimeNanoseconds - began) / 1000
            let outcome = code == nil ? "none" : code == String(fields[1]) ? "read" : "wrong"
            print("\(fields[0])\t\(mode)\t\(outcome)\t\(elapsed)")
        }
    }
}
