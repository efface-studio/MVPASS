import Foundation

// Run on a Mac without opening a camera. These vectors are synthetic.
let settings = TrialAlignment()
var flow = TrialFlow()
let bytes = Array(repeating: [UInt8](arrayLiteral: 0,0,255,255,255,255,0,255), count: 7200).flatMap { $0 }
var ms: Int64 = 0
var count = 0
var identity = 0
var faceCount = 1

func present(_ yaw: Double, noseDelta: Double = 0, frames: Int = 8) throws {
    var marks = settings.points.map { Point(x: $0.x+4, y: $0.y+4) }
    marks[2] = Point(x: marks[2].x + noseDelta, y: marks[2].y)
    let face = Face(center: Point(x: 60, y: 60), width: 80, yaw: yaw, marks: marks)
    try bytes.withUnsafeBufferPointer { ptr in
        let frame = RgbFrame(width: 120, height: 120, stride: 480, pixels: ptr)
        for _ in 0..<frames {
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

precondition(flow.status.percentages == [0,0,0])
try present(0, frames: 3)
precondition((1...99).contains(flow.status.percentages[0]))
try present(0, frames: 5)
precondition(flow.status.percentages == [100,0,0])
faceCount = 2
try present(10)
precondition(flow.status.percentages == [0,0,0] && count == 1)
faceCount = 1
try present(0)
try present(-20, frames: 4)
precondition(flow.status.percentages[0] == 100 && (1...99).contains(flow.status.percentages[1]))
try present(0,frames: 1)
precondition(flow.status.percentages == [100,0,0])
try present(-20)
try present(-20)
precondition(flow.status.percentages == [100,100,0])
try present(20)
precondition(flow.status.step == .registered && flow.status.people == 1)
precondition(flow.status.percentages == [100,100,100])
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

// A number of front-camera frames report a finite, unchanged yaw. Geometry must
// still advance the flow in either order, without accepting a repeated pose.
for direction in [-1.0, 1.0] {
    flow = TrialFlow()
    try present(0)
    try present(0, noseDelta: 0.3)
    precondition(flow.status.progress == 1)
    try present(0, noseDelta: direction * 3)
    try present(0, noseDelta: direction * 4)
    precondition(flow.status.progress == 2)
    try present(0, noseDelta: direction * -3)
    precondition(flow.status.step == .registered)
    ms += 1800
    try present(0)
    try present(0, noseDelta: direction * -3)
    try present(0)
    guard case .result = flow.status.step else { fatalError("geometry-only recognition") }
}
flow = TrialFlow()
try present(0)
flow.useFrontOnly()
for _ in 0..<4 { try present(0) }
precondition(flow.status.step == .registered)
ms += 1800
for _ in 0..<4 { try present(0) }
guard case .result = flow.status.step else { fatalError("front-only recognition") }
precondition(flow.status.frontalOnly)
print("고정 yaw에서 양방향 등록·재인식과 정면 전용 경로 통과")
