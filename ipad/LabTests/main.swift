import Foundation

// Run on a Mac without opening a camera. These vectors are synthetic.
let settings = TrialAlignment()
var flow = TrialFlow()
let bytes = Array(repeating: [UInt8](arrayLiteral: 0,0,255,255,255,255,0,255), count: 7200).flatMap { $0 }
var ms: Int64 = 0
var count = 0
var identity = 0
var faceCount = 1

func present(_ yaw: Double) throws {
    let face = Face(center: Point(x: 60, y: 60), width: 80, yaw: yaw, marks: settings.points)
    try bytes.withUnsafeBufferPointer { ptr in
        let frame = RgbFrame(width: 120, height: 120, stride: 480, pixels: ptr)
        for _ in 0..<5 {
            ms += 100
            try flow.frame(Array(repeating: face, count: faceCount), rgb: frame, now: ms) { input in
                precondition(input.count == 112 * 112 * 3)
                var v = [Float](repeating: 0, count: 128)
                v[identity] = 1
                count += 1
                return try Vector(v)
            }
        }
    }
}

try present(0)
precondition(flow.status.progress == 1)
faceCount = 2
try present(10)
precondition(flow.status.progress == 0 && count == 1)
faceCount = 1
try present(0)
try present(-20)
try present(-20)
precondition(flow.status.progress == 2)
try present(20)
precondition(flow.status.step == .registered && flow.status.people == 1)
ms += 1800
try present(0)
try present(0)
precondition(flow.status.progress == 1)
try present(20)
try present(0)
guard case .result(let first) = flow.status.step else { fatalError("missing result") }
precondition(first.index == 1 && first.score == 1 && first.second == nil)
identity = 1
flow.start(register: true)
try present(0)
try present(18)
try present(-18)
ms += 1800
try present(0)
try present(-18)
try present(0)
guard case .result(let second) = flow.status.step else { fatalError("missing second result") }
precondition(second.index == 2 && second.score == 1 && second.second == 0)
flow = TrialFlow()
precondition(flow.status.people == 0 && flow.status.step == .register)
print("FacePass Lab 자동 등록·다중 얼굴 중단·재인식·두 후보 비교·초기화 통과")
