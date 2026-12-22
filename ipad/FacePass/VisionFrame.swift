import AVFoundation
import SwiftUI
import Vision

extension VNFaceObservation {
    func measurements(width: Int, height: Int) -> Face {
        let rect = VNImageRectForNormalizedRect(boundingBox, width, height)
        let size = CGSize(width: width,height: height)
        func points(_ region: VNFaceLandmarkRegion2D?) -> [Point] {
            (region?.pointsInImage(imageSize: size) ?? []).map { Point(x: $0.x,y: Double(height)-$0.y) }
        }
        func center(_ region: VNFaceLandmarkRegion2D?) -> Point? {
            let list = points(region)
            guard !list.isEmpty else { return nil }
            return Point(x: list.reduce(0) { $0+$1.x }/Double(list.count),
                         y: list.reduce(0) { $0+$1.y }/Double(list.count))
        }
        let eyes = [center(landmarks?.leftEye),center(landmarks?.rightEye)].compactMap { $0 }.sorted { $0.x < $1.x }
        let lips = points(landmarks?.outerLips).sorted { $0.x < $1.x }
        var marks = eyes
        if let nose = points(landmarks?.noseCrest).max(by: { $0.y < $1.y }) { marks.append(nose) }
        if let left = lips.first, let right = lips.last, left.x < right.x { marks += [left,right] }
        return Face(center: Point(x: rect.midX,y: Double(height)-rect.midY),width: rect.width,
                    yaw: (yaw?.doubleValue ?? .nan) * 180 / Double.pi, marks: marks, height: rect.height)
    }
}

// Borrow pixels only while the underlying buffer is locked.
func withVisionFrame(_ image: CVPixelBuffer, _ body: ([Face], RgbFrame) throws -> Void) throws {
    let detection = VNDetectFaceLandmarksRequest()
    try VNImageRequestHandler(cvPixelBuffer: image, orientation: .up).perform([detection])
    let w = CVPixelBufferGetWidth(image), h = CVPixelBufferGetHeight(image)
    let faces = (detection.results ?? []).map { $0.measurements(width: w,height: h) }
    guard CVPixelBufferLockBaseAddress(image,.readOnly) == kCVReturnSuccess else { throw Retry("camera") }
    defer { CVPixelBufferUnlockBaseAddress(image,.readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(image) else { throw Retry("camera") }
    let stride = CVPixelBufferGetBytesPerRow(image)
    let pixels = UnsafeBufferPointer(start: base.assumingMemoryBound(to: UInt8.self),count: stride*h)
    try body(faces, RgbFrame(width: w,height: h,stride: stride,pixels: pixels))
}

final class FeedView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
}

struct Feed: UIViewRepresentable {
    let session: AVCaptureSession
    func makeUIView(context: Context) -> FeedView {
        let view = FeedView()
        if let layer = view.layer as? AVCaptureVideoPreviewLayer {
            layer.session = session
            layer.videoGravity = .resizeAspectFill
            mirrorPreview(layer)
        }
        return view
    }
    func updateUIView(_ view: FeedView,context: Context) {
        if let layer = view.layer as? AVCaptureVideoPreviewLayer { mirrorPreview(layer) }
    }

    // Never mirror the separate video/depth connections used by the recognition engine.
    private func mirrorPreview(_ layer: AVCaptureVideoPreviewLayer) {
        guard let link = layer.connection, link.isVideoMirroringSupported else { return }
        if link.automaticallyAdjustsVideoMirroring { link.automaticallyAdjustsVideoMirroring = false }
        if !link.isVideoMirrored { link.isVideoMirrored = true }
    }
}
