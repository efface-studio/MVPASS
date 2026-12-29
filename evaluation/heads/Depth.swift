import Foundation
import zlib

/// Virtual observation at 640 x 360, in metres after decoding. No measured
/// depth, infrared pattern or Apple hardware attestations are simulated.
enum Observation: String {
    case rgb, mesh, plane, absent

    func load(_ e: Exposure) throws -> [Float] {
        guard self != .rgb, e.depth == "mesh", e.camera == "fhd" else { throw Retry("depth-fixture") }
        let path = e.path.appendingPathComponent(e.key + ".z")
        let source = try Data(contentsOf: path)
        var mm = [UInt16](repeating: 0, count: 640 * 360)
        let count = mm.count * 2
        guard !source.isEmpty, source.count <= count + 1024 else { throw Retry("depth-size") }
        var loaded = uLongf(count)
        let result = mm.withUnsafeMutableBytes { dest in
            source.withUnsafeBytes { input in
                uncompress(
                    dest.bindMemory(to: Bytef.self).baseAddress, &loaded,
                    input.bindMemory(to: Bytef.self).baseAddress, uLong(source.count))
            }
        }
        guard result == Z_OK, loaded == count else { throw Retry("depth-data") }
        let flat = Float(e.range) / 1000
        return mm.map { value in
            guard self != .absent, value > 0 else { return Float(0) }
            return self == .plane ? flat : Float(UInt16(littleEndian: value)) / 1000
        }
    }
}

func withVirtualSurface(_ grid: [Float], _ operation: (DepthSurface) throws -> Void) throws {
    guard grid.count == 640 * 360 else { throw Retry("depth-grid") }
    try grid.withUnsafeBufferPointer { pixels in
        try operation(DepthSurface(width: 640, height: 360, stride: 640, pixels: pixels))
    }
}
