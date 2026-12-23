import Vision

/// Handle exactly one decoded QR. Never choose the first of several visitors.
enum MemberScanner {
    static func read(_ buffer: CVPixelBuffer) -> String? {
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        do {
            try VNImageRequestHandler(cvPixelBuffer: buffer, options: [:]).perform([request])
        } catch { return nil }
        guard let observations = request.results, observations.count == 1,
              let value = observations[0].payloadStringValue, AttendanceOptions.isCode(value)
        else { return nil }
        return value
    }
}
