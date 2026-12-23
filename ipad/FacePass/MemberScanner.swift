import Accelerate
import Vision

/// Handle exactly one decoded QR. Never choose the first of several visitors.
enum MemberScanner {
    static func read(_ buffer: CVPixelBuffer, retrySmall: Bool = true) -> String? {
        guard let observations = detect(buffer) else { return nil }
        if !observations.isEmpty { return unique(observations) }
        // Only an empty detection can retry. A foreign, incomplete, or ambiguous
        // observation must not turn into an accepted visitor on a second pass.
        guard retrySmall, let larger = enlarged(buffer), let retried = detect(larger) else { return nil }
        return unique(retried)
    }

    private static func detect(_ buffer: CVPixelBuffer) -> [VNBarcodeObservation]? {
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        do {
            try VNImageRequestHandler(cvPixelBuffer: buffer, options: [:]).perform([request])
            return request.results
        } catch { return nil }
    }

    private static func unique(_ observations: [VNBarcodeObservation]) -> String? {
        guard observations.count == 1, let value = observations[0].payloadStringValue,
              AttendanceOptions.isCode(value) else { return nil }
        return value
    }

    // Resample the full luminance plane. Keep the same field of view, no RGB
    // conversion, no retained photos, and at most a 2880 × 1620 YUV buffer.
    private static func enlarged(_ input: CVPixelBuffer) -> CVPixelBuffer? {
        let format = CVPixelBufferGetPixelFormatType(input)
        guard format == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ||
              format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetPlaneCount(input) == 2 else { return nil }
        let w = CVPixelBufferGetWidthOfPlane(input, 0), h = CVPixelBufferGetHeightOfPlane(input, 0)
        guard min(w, h) >= 32, max(w, h) <= 1920, w * h <= 1920 * 1080 else { return nil }
        let factor = max(w, h) <= 1280 && min(w, h) <= 720 ? 4 : 3
        let width = (w * factor / 2) & ~1, height = (h * factor / 2) & ~1
        var result: CVPixelBuffer?
        guard CVPixelBufferCreate(nil, width, height, format, nil, &result) == kCVReturnSuccess,
              let output = result, CVPixelBufferLockBaseAddress(input, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(input, .readOnly) }
        guard CVPixelBufferLockBaseAddress(output, []) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(output, []) }
        guard let original = CVPixelBufferGetBaseAddressOfPlane(input, 0),
              let scaled = CVPixelBufferGetBaseAddressOfPlane(output, 0),
              let chroma = CVPixelBufferGetBaseAddressOfPlane(output, 1) else { return nil }
        var source = vImage_Buffer(data: original, height: UInt(h), width: UInt(w),
                                   rowBytes: CVPixelBufferGetBytesPerRowOfPlane(input, 0))
        var target = vImage_Buffer(data: scaled, height: UInt(height), width: UInt(width),
                                   rowBytes: CVPixelBufferGetBytesPerRowOfPlane(output, 0))
        guard vImageScale_Planar8(&source, &target, nil, vImage_Flags(kvImageNoFlags)) == kvImageNoError else { return nil }
        memset(chroma, 128, CVPixelBufferGetBytesPerRowOfPlane(output, 1) * CVPixelBufferGetHeightOfPlane(output, 1))
        return output
    }
}
