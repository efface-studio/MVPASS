import Foundation

/// Sensor-only inspection of the calibration period. Never emits a feature
/// vector and cannot enroll or approve a visitor.
@main
struct FrontSignal {
    private var track = DepthTrack()
    private let quality = TrialAlignment()

    mutating func evidenceFor(
        _ faces: [Face], _ rgb: RgbFrame, grid: [Float], at time: Int64
    ) -> (String, String, String) {
        guard faces.count == 1, let face = faces.first,
            quality.distance(face, width: rgb.width) == nil, let pose = try? TrialPose(face)
        else {
            track = DepthTrack()
            return ("missing", "missing", "missing")
        }
        func inspect(_ z: [Float]) -> DepthEvidence {
            z.withUnsafeBufferPointer {
                DepthSurface(width: 640, height: 360, stride: 640, pixels: $0)
                    .captureEvidence(face, rgb: rgb, sideView: abs(pose.offset) >= 0.11)
            }
        }
        guard grid.count == 640 * 360 else {
            track = DepthTrack()
            return ("format", "format", "format")
        }
        let before = inspect(grid)
        let aligned = inspect(NativeSurface.registration(grid, faces: faces, rgb: rgb))
        let confirmed = track.confirm(aligned, face: face, now: time)
        return (String(describing: before), String(describing: aligned), String(describing: confirmed))
    }

    static func main() throws {
        let args = CommandLine.arguments
        guard args.count == 2 else { throw Retry("mode") }
        let clips = try Exposure.schedule(URL(fileURLWithPath: args[1]))
        let decoder = Decoder()
        for clip in clips {
            guard clip.first?.task == "enroll" else { throw Retry("enrollment-only") }
            for lighting in ExposureControl.allCases {
                decoder.lighting = lighting
                var signal = FrontSignal()
                for frame in clip where frame.ms <= 800 {
                    try autoreleasepool {
                        let image = try decoder.decode(frame)
                        let grid = try Observation.mesh.load(frame)
                        try withTrialFrame(image, enrollment: true, motionCheck: true) { faces, rgb in
                            let values = signal.evidenceFor(faces, rgb, grid: grid, at: frame.ms + 1000)
                            evidence(
                                "L", frame.dataset, frame.key, lighting.rawValue, frame.ms, faces.count,
                                values.0, values.1, values.2)
                        }
                    }
                }
            }
        }
    }
}
