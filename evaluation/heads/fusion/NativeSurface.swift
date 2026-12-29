import Foundation

/// Noise study for the synchronized 640 × 360 synthetic surface only.
/// Each frame is independent. No RGB-derived depth or prior frame is used.
enum NativeSurface {
    private static let width = 640
    private static let height = 360
    private static let range = 0.15...2.5

    static func conditioned(_ grid: [Float], faces: [Face], rgbWidth: Int, rgbHeight: Int) -> [Float] {
        guard grid.count == width * height, rgbWidth == 1920, rgbHeight == 1080,
            faces.count == 1, let face = faces.first, face.marks.count == 5,
            face.width.isFinite, face.width > 0, face.width < Double(rgbWidth)
        else { return grid }

        let a = face.marks[0]
        let b = face.marks[1]
        let tip = face.marks[2]
        let scale = Double(width) / Double(rgbWidth)
        let span = hypot(a.x - b.x, a.y - b.y) * scale
        let observed = face.originalEyeSpan.map { $0 * scale } ?? span
        // Stay within the existing compact-depth branch. In particular, do
        // not replace the motion challenge on tracks with a narrower span.
        guard (10..<14).contains(span), (10..<14).contains(observed),
            abs(span - observed) <= 0.10 * span,
            (0..<Double(rgbWidth)).contains(tip.x), (0..<Double(rgbHeight)).contains(tip.y)
        else { return grid }

        let x = Int(((tip.x + 0.08 * (b.y - a.y)) * scale).rounded())
        let y = Int(((tip.y - 0.08 * (b.x - a.x)) * scale).rounded())
        guard rawCrown(grid, x: x, y: y, span: span) else { return grid }

        // Two spatial passes on the original grid. Subsequent depth checks
        // still see the same coordinates and must pass on multiple frames.
        let radius = max(5, Int(ceil(face.width * scale)))
        let cx = Int((tip.x * scale).rounded())
        let cy = Int((tip.y * scale).rounded())
        guard radius < height, cx > 1, cy > 1, cx < width - 1, cy < height - 1 else { return grid }
        let columns = max(1, cx - radius)...min(width - 2, cx + radius)
        let rows = max(1, cy - radius)...min(height - 2, cy + radius)
        var pass = filter(grid, columns: columns, rows: rows)
        defer { _ = pass.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        return filter(pass, columns: columns, rows: rows)
    }

    // Before denoising, require measured shoulders around the tip in both
    // axes and both diagonals. A tilted plane cancels in inverse depth and
    // a single bent axis cannot supply all four directions.
    private static func rawCrown(_ grid: [Float], x: Int, y: Int, span: Double) -> Bool {
        crownHeights(grid, x: x, y: y, span: span) != nil
    }

    private static func crownHeights(_ grid: [Float], x: Int, y: Int, span: Double) -> [Double]? {
        let radius = Int((span / 2).rounded())
        let diagonal = Int((span / sqrt(8.0)).rounded())
        guard x > radius + 1, y > radius + 1, x < width - radius - 2, y < height - radius - 2
        else { return nil }

        var heights = [Double]()
        for offset in [radius, width * radius, (width - 1) * diagonal, (width + 1) * diagonal] {
            var measured = [Double]()
            for j in -1...1 {
                for i in -1...1 {
                    let mid = (y + j) * width + x + i
                    let left = Double(grid[mid - offset])
                    let right = Double(grid[mid + offset])
                    let center = Double(grid[mid])
                    if range.contains(left), range.contains(right), range.contains(center) {
                        measured.append(2 / (1 / left + 1 / right) - center)
                    }
                }
            }
            guard measured.count >= 6 else { return nil }
            heights.append(measured.sorted()[measured.count / 2])
        }
        heights.sort()
        guard (0.004...0.060).contains(heights[2]), heights[0] >= 0.22 * heights[2] else { return nil }
        return heights
    }

    /// A small depth grid rounds the aligned RGB landmark to one sensor cell.
    /// Only an uncertain compact surface can request a registration correction.
    /// Use one fixed translation for the entire measured grid. No predicted
    /// depth, interpolated returns, frame history or edited RGB landmarks.
    static func registration(_ grid: [Float], faces: [Face], rgb: RgbFrame) -> [Float] {
        #if MVPASS_NATIVE_VETO
            // Test the native decision before any spatial operation. A
            // negative or unusable observation must reach the original
            // track unchanged so it resets the run of positive surfaces.
            guard grid.count == width * height, rgb.width == 1920, rgb.height == 1080,
                faces.count == 1, let target = faces.first, target.marks.count == 5,
                let observedPose = try? TrialPose(target)
            else { return grid }
            let native = grid.withUnsafeBufferPointer {
                DepthSurface(width: width, height: height, stride: width, pixels: $0)
                    .captureEvidence(target, rgb: rgb, sideView: abs(observedPose.offset) >= 0.11)
            }
            switch native {
            case .flat, .sparse, .tooSmall, .format: return grid
            case .uncertain, .subtle, .relief: break
            }
        #endif
        let measured = conditioned(grid, faces: faces, rgbWidth: rgb.width, rgbHeight: rgb.height)
        guard grid.count == width * height, rgb.width == 1920, rgb.height == 1080,
            faces.count == 1, let face = faces.first, face.marks.count == 5,
            let pose = try? TrialPose(face)
        else { return measured }

        let tip = face.marks[2]
        let a = face.marks[0]
        let b = face.marks[1]
        let scale = Double(width) / Double(rgb.width)
        let span = hypot(b.x - a.x, b.y - a.y) * scale
        let raw = face.originalEyeSpan.map { $0 * scale } ?? span
        let x = (tip.x + 0.08 * (b.y - a.y)) * scale
        let y = (tip.y - 0.08 * (b.x - a.x)) * scale
        guard (10..<14).contains(span), (10..<14).contains(raw), abs(span - raw) <= 0.10 * span,
            (0..<Double(width)).contains(x), (0..<Double(height)).contains(y)
        else { return measured }
        let prior = measured.withUnsafeBufferPointer {
            DepthSurface(width: width, height: height, stride: width, pixels: $0)
                .captureEvidence(face, rgb: rgb, sideView: abs(pose.offset) >= 0.11)
        }
        // Flat, sparse, missing, already usable and motion-only inputs
        // remain unchanged. Never search for a position that passes a gate.
        guard prior == .uncertain else { return measured }

        func relief(_ dx: Int, _ dy: Int) -> Double {
            let u = Int(x.rounded()) + dx
            let v = Int(y.rounded()) + dy
            guard rawCrown(grid, x: u, y: v, span: span),
                let heights = crownHeights(measured, x: u, y: v, span: span)
            else { return 0 }
            // Prefer the original pixel unless the robust average rises by
            // more than half a millimetre per axis (depth quantization).
            let cost = 0.0005 * Double(abs(dx) + abs(dy))
            return heights.reduce(0, +) / Double(heights.count) - cost
        }
        var best = (x: 0, y: 0, value: relief(0, 0))
        for dy in -1...1 {
            for dx in -1...1 where dx != 0 || dy != 0 {
                let value = relief(dx, dy)
                if value > best.value { best = (dx, dy, value) }
            }
        }
        #if MVPASS_RESIDUAL_STUDY
            // One extra spatial pass on measured pixels only. Keep the
            // original detector, depth test and time history. Do not select
            // among multiple outputs by checking which one would be accepted.
            func residual(_ surface: [Float], dx: Int, dy: Int) -> [Float] {
                let u = Int(x.rounded())
                let v = Int(y.rounded())
                let radius = Int((2 * span).rounded(.up))
                guard u > radius, u + radius < width - 1, v > radius, v + radius < height - 1,
                    rawCrown(grid, x: u + dx, y: v + dy, span: span),
                    rawCrown(surface, x: u, y: v, span: span)
                else { return surface }
                func uncertain(_ values: [Float]) -> Bool {
                    values.withUnsafeBufferPointer {
                        DepthSurface(width: width, height: height, stride: width, pixels: $0)
                            .captureEvidence(face, rgb: rgb, sideView: abs(pose.offset) >= 0.11)
                            == .uncertain
                    }
                }
                guard uncertain(grid), uncertain(surface) else { return surface }
                return filter(
                    surface, columns: (u - radius)...(u + radius), rows: (v - radius)...(v + radius))
            }
        #endif
        guard best.value >= 0.004, best.x != 0 || best.y != 0 else {
            #if MVPASS_RESIDUAL_STUDY
                return residual(measured, dx: 0, dy: 0)
            #else
                return measured
            #endif
        }
        var aligned = [Float](repeating: 0, count: grid.count)
        for row in max(0, -best.y)..<min(height, height - best.y) {
            let src = (row + best.y) * width + best.x
            for col in max(0, -best.x)..<min(width, width - best.x) {
                aligned[row * width + col] = measured[src + col]
            }
        }
        #if MVPASS_RESIDUAL_STUDY
            return residual(aligned, dx: best.x, dy: best.y)
        #else
            return aligned
        #endif
    }

    private static func filter(_ grid: [Float], columns: ClosedRange<Int>, rows: ClosedRange<Int>) -> [Float]
    {
        var output = grid
        let pairs = [(1, 2.0), (width, 2.0), (width - 1, 1.0), (width + 1, 1.0)]
        for y in rows {
            for x in columns {
                let i = y * width + x
                let original = Double(grid[i])
                guard range.contains(original) else { continue }
                var weight = 4.0
                var sum = weight / original
                var samples = 0
                for (offset, coefficient) in pairs {
                    let a = Double(grid[i - offset])
                    let b = Double(grid[i + offset])
                    // Drop the whole pair across an edge or missing return.
                    guard range.contains(a), range.contains(b),
                        abs(a - original) < 0.04, abs(b - original) < 0.04
                    else { continue }
                    sum += coefficient * (1 / a + 1 / b)
                    weight += 2 * coefficient
                    samples += 1
                }
                let estimate = weight / sum
                if samples >= 3, abs(estimate - original) < 0.02 { output[i] = Float(estimate) }
            }
        }
        return output
    }
}
