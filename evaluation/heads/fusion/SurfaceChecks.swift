import Foundation

/// Analytic geometry checks independent of the rendered participants.
enum SurfaceChecks {
    static func run() {
        let face = Face(
            center: Point(x: 960, y: 540), width: 100, yaw: 0,
            marks: [
                Point(x: 942, y: 521), Point(x: 978, y: 521), Point(x: 960, y: 543),
                Point(x: 946, y: 560), Point(x: 974, y: 560),
            ])
        func condition(_ input: [Float], _ faces: [Face]) -> [Float] {
            NativeSurface.conditioned(input, faces: faces, rgbWidth: 1920, rgbHeight: 1080)
        }
        let center = 640 * 180 + 320
        var grid = [Float](repeating: 0, count: 640 * 360)
        precondition(condition(grid, [face]) == grid)
        for dx in [-0.0008, 0.0, 0.0008] {
            for dy in [-0.0008, 0.0, 0.0008] {
                for y in -24...24 {
                    for x in -24...24 {
                        let disparity = 0.5 + dx * Double(x) + dy * Double(y)
                        grid[center + y * 640 + x] = Float(1 / disparity)
                    }
                }
                precondition(condition(grid, [face]) == grid)
                // One-axis curvature is insufficient even when tilted.
                for y in -24...24 {
                    for x in -24...24 {
                        let i = center + y * 640 + x
                        grid[i] -= Float(0.022 * exp(-Double(x * x) / 16))
                    }
                }
                precondition(condition(grid, [face]) == grid)
            }
        }
        for y in -24...24 {
            for x in -24...24 {
                let squared = Double(x * x + y * y)
                grid[center + y * 640 + x] = Float(2 - 0.025 * exp(-squared / 16))
            }
        }
        grid[center + 3] = 0
        grid[center + 7] = 1.4
        let result = condition(grid, [face])
        precondition(result[center] != grid[center])
        precondition(result[center + 3] == 0 && result[center + 7] == 1.4)
        precondition(condition(grid, [face, face]) == grid)
        var narrow = face
        narrow.originalEyeSpan = 20
        precondition(condition(grid, [narrow]) == grid)
        SurfaceNoiseChecks.run(face)
        SurfaceNoiseChecks.run(face, registration: true)
    }
}
