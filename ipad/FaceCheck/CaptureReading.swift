import Foundation

// FaceCheck only. Keep aggregate measurements in memory for this run.
// Never retain image buffers, coordinates, landmarks or embeddings here.
struct CaptureReading: Equatable {
    var count: Int
    var width, distance, yaw, pitch, landmarks: Int?
    var depth: DepthEvidence?
    var score, fps: Double?
    var issue: String?
    var probes = 0

    init(_ subject: ForegroundFace? = nil, count: Int = 0) {
        self.count = count
        guard let subject else { return }
        func rounded(_ value: Double) -> Int? { Int(exactly:value.rounded()) }
        width = rounded(subject.face.width)
        distance = subject.distance.flatMap { rounded($0*100) }
        yaw = rounded(subject.face.yaw)
        pitch = subject.face.pitch.flatMap(rounded)
        landmarks = subject.face.marks.count
    }

    var relief: String {
        switch depth {
        case .relief: return "입체 확인"
        case .subtle: return "굴곡 약함"
        case .uncertain: return "판정 보류"
        case .tooSmall: return "영역 작음"
        case .sparse: return "표본 부족"
        case .flat: return "평면"
        case .format: return "형식 오류"
        case nil: return "—"
        }
    }

    var reason: String? {
        guard let issue else { return nil }
        let descriptions = ["blur":"선명도 부족","landmarks":"특징점 부족","light":"밝기 부적합",
                            "motion":"얼굴 위치 변화","multiple":"대상 선택 보류","absent":"얼굴 미검출",
                            "closer":"얼굴 크기 부족","farther":"얼굴이 너무 가까움","plane":"평면 감지",
                            "depth":"깊이 판정 보류","format":"깊이 형식 오류","clock":"프레임 순서 오류"]
        return descriptions[issue] ?? issue
    }
}
