import Foundation

/// Repeatable negative control at a small native eye span. This tests the
/// surface gate in isolation, not replay resistance on real hardware.
enum SurfaceNoiseChecks {
    private struct Sensor {
        var state: UInt64 = 1

        mutating func unit() -> Double {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return Double(state >> 32) / 4294967296.0
        }

        mutating func sample(_ z: Double) -> Float {
            if unit() < 0.01 { return 0 }
            // Sum of twelve U(0, 1) variates has variance 1.
            var noise = -6.0
            for _ in 0..<12 { noise += unit() }
            return Float(z + noise * 0.00665)
        }
    }

    static func run(_ face: Face, registration: Bool = false) {
        let pixels = [UInt8](repeating: 0, count: 1920 * 1080 * 4)
        let center = 640 * 180 + 320
        var grid = [Float](repeating: 0, count: 640 * 360)
        var sensor = Sensor()
        var clips = 0
        var failures = 0
        var conditioned = 0
        pixels.withUnsafeBufferPointer { bytes in
            let rgb = RgbFrame(width: 1920, height: 1080, stride: 7680, pixels: bytes)
            for tiltX in [-0.0008, 0.0, 0.0008] {
                for tiltY in [-0.0008, 0.0, 0.0008] {
                    for curve in [0.0, 0.022] {
                        for _ in 0..<10 {
                            var run = 0
                            var longest = 0
                            for _ in 0..<12 {
                                for y in -24...24 {
                                    for x in -24...24 {
                                        let inverse = 0.5 + tiltX * Double(x) + tiltY * Double(y)
                                        let z = 1 / inverse - curve * exp(-Double(x * x) / 16)
                                        grid[center + y * 640 + x] = sensor.sample(z)
                                    }
                                }
                                let result =
                                    registration
                                    ? NativeSurface.registration(grid, faces: [face], rgb: rgb)
                                    : NativeSurface.conditioned(
                                        grid, faces: [face], rgbWidth: rgb.width, rgbHeight: rgb.height)
                                if result[center] != grid[center] { conditioned += 1 }
                                #if MVPASS_NATIVE_VETO
                                    if registration {
                                        let raw = grid.withUnsafeBufferPointer {
                                            DepthSurface(width: 640, height: 360, stride: 640, pixels: $0)
                                                .captureEvidence(face, rgb: rgb, sideView: false)
                                        }
                                        switch raw {
                                        case .flat, .sparse, .tooSmall, .format:
                                            precondition(grid == result, "changed native rejection")
                                        case .uncertain, .subtle, .relief: break
                                        }
                                    }
                                #endif
                                let value = result.withUnsafeBufferPointer {
                                    DepthSurface(width: 640, height: 360, stride: 640, pixels: $0)
                                        .captureEvidence(face, rgb: rgb, sideView: false)
                                }
                                run = value == .subtle || value == .relief ? run + 1 : 0
                                longest = max(longest, run)
                            }
                            if longest >= 3 { failures += 1 }
                            clips += 1
                        }
                    }
                }
            }
        }
        print(
            registration ? "registration controls" : "surface controls", clips, "center adjustments",
            conditioned, "three-frame streaks", failures)
        precondition(clips == 180 && conditioned > 0 && failures == 0)
    }
}
