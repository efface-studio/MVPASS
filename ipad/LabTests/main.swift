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

import CryptoKit

func mustFail(_ body: () throws -> Void) {
    do { try body(); fatalError("expected rejection") } catch {}
}

final class Files: TrialFiles {
    var map: [String:Data] = [:]
    var failCommit = false

    func read(_ name: String) throws -> Data? { map[name] }
    func write(_ name: String, bytes: Data) throws {
        if failCommit && name.hasPrefix("local-") { throw Retry("storage") }
        map[name] = bytes
    }
    func remove(_ name: String) throws { map[name] = nil }
}

let key = "0" + (0..<5).map { _ in String(Int.random(in: 0...9)) }.joined()
let secret = SymmetricKey(size: .bits256)
var lock = try OperatorLock(key: key, secret: secret)
let wrong = "9" + key.dropFirst()
precondition(lock.verify(key, secret: secret))
precondition(!lock.verify(wrong, secret: secret))
precondition(lock.verify(key, secret: secret) && lock.failures == 0)
for i in 1...5 {
    precondition(!lock.verify(wrong, secret: secret))
    let json = try JSONEncoder().encode(lock)
    precondition(!String(decoding: json,as: UTF8.self).contains("\"\(key)\""))
    lock = try JSONDecoder().decode(OperatorLock.self,from: json)
    precondition(lock.failures == i)
}
precondition(lock.locked && !lock.verify(key, secret: secret))
mustFail { _ = try OperatorLock(key: String(key.dropLast()), secret: secret) }
mustFail { _ = try OperatorLock(key: "가" + key.dropFirst(), secret: secret) }
print("6자리 키와 선행 0, 재시작 후 잠금, 형식 검사 통과")

let disk = Files()
let directory = TrialRoster(disk)
let start = Date(timeIntervalSince1970: 14*3600 + 3599)
mustFail { _ = try RegistrationConsent(personal: true,biometric: false,at: start) }
mustFail { _ = try RegistrationConsent(personal: false,biometric: true,at: start) }
let accepted = try RegistrationConsent(personal: true,biometric: true,at: start)
let retained = try TrialMember(name: "  첫 번째 ",affiliation: "연구팀",consent: accepted)
let leap = ISO8601DateFormatter().date(from: "2024-02-29T00:00:00Z")!
let leapTerm = try RegistrationConsent(personal: true,biometric: true,at: leap)
precondition(ISO8601DateFormatter().string(from: leapTerm.validUntil) == "2029-02-28T00:00:00Z")
precondition(retained.welcome == "환영합니다, 첫 번째님 (연구팀)")
let other = try TrialMember(name: "두 번째",affiliation: "연구팀",consent: accepted)
let template = try Vector([1]+Array(repeating: 0,count: 127))
let samples = Array(repeating: template,count: 3)
mustFail { _ = try TrialMember(name: "",affiliation: "팀",consent: accepted) }
mustFail { _ = try TrialMember(name: "가",affiliation: "  \t",consent: accepted) }
mustFail { try directory.add(retained,vectors: [template],now: start) }
disk.failCommit = true
mustFail { try directory.add(retained,vectors: samples,now: start) }
precondition(directory.people.isEmpty && disk.map.isEmpty)
disk.failCommit = false
try directory.add(retained,vectors: samples,now: start)
mustFail { try directory.check(TrialMember(name: "첫 번째",affiliation: "연구팀",consent: accepted)) }
let file = "template-" + retained.id.uuidString.lowercased()
let sealed = disk.map[file]!
precondition(!String(decoding: sealed,as: UTF8.self).contains(template.encoded))
disk.map[file]![0] ^= 1
mustFail { _ = try directory.list(at: start) }
disk.map[file] = sealed
try directory.add(other,vectors: samples,now: start)
let gallery = try directory.list(at: start)
precondition(gallery.count == 2 && gallery[0][0].similarity(template) == 1)
try directory.confirm(retained.id,now: start)
mustFail { try directory.confirm(retained.id,now: start) }
try directory.confirm(retained.id,now: start.addingTimeInterval(1)) // KST midnight
try directory.restore(at: start.addingTimeInterval(4))
precondition(directory.people.count == 2 && directory.people[0].confirmations.count == 2)
// Older records have neither a five-year consent object nor permission to extend.
let indexName = "local-roster-v1"
var archive = try JSONSerialization.jsonObject(with: disk.map[indexName]!) as! [[String:Any]]
var old = archive[1]["member"] as! [String:Any]
old.removeValue(forKey:"consent")
let oldEnd = start.addingTimeInterval(7*86400)
old["expires"] = oldEnd.timeIntervalSinceReferenceDate
archive[1]["member"] = old
disk.map[indexName] = try JSONSerialization.data(withJSONObject: archive)
try directory.restore(at:start)
precondition(directory.people[1].expires == oldEnd && directory.people[1].consent == nil)
mustFail { try directory.renew(other.id,consent:accepted,now:oldEnd) }
try directory.renew(other.id,consent:accepted,now:start)
mustFail { try directory.renew(other.id,consent:accepted,now:start) }
try directory.restore(at:oldEnd)
precondition(directory.people[1].expires == accepted.validUntil)
try directory.expire(at: retained.expires)
precondition(directory.people.isEmpty && disk.map.isEmpty)
try directory.add(retained,vectors: samples,now: start)
try directory.remove(retained.id)
precondition(directory.people.isEmpty && disk.map.isEmpty)
print("이름·소속, 두 사람, 중복 등록, 분리 동의·5년 만료·과거 동의 유지, 암호문 변조 거부, 날짜 경계·중복 출석, 삭제 통과")

let unknown = try Vector([0,1]+Array(repeating: 0,count: 126))
let stranger = Array(repeating: unknown,count: 3)
precondition(LocalMatch.identify(samples,gallery: [samples,stranger]).index == 0)
precondition(LocalMatch.identify(stranger,gallery: [samples,stranger]).index == 1)
precondition(LocalMatch.identify(samples,gallery: [stranger]).reason == .unknown)
precondition(LocalMatch.identify(samples,gallery: []).index == nil)
precondition(LocalMatch.identify(samples,gallery: [samples,samples]).reason == .ambiguous)
precondition(LocalMatch.identify([template,unknown,template],gallery: [samples,stranger]).index == nil)
precondition(LocalMatch.identify([template],gallery: [samples]).index == nil)
precondition(!LocalMatch.consistent([template,template,unknown]))
let marks = settings.points.map { Point(x: $0.x+4, y: $0.y+4) }
let tracked = Face(center: Point(x: 60,y: 60),width: 80,yaw: 0,marks: marks)
let plane = [Float](repeating: 0.4,count: 120*120)
let tilt: [Float] = (0..<(120*120)).map { i in 1 / (2 + Float(i%120)/240) }
let curved: [Float] = (0..<(120*120)).map { i in
    let distance = hypot(Double(i%120)-marks[2].x,Double(i/120)-marks[2].y)
    return Float(0.42 - 0.035*exp(-distance*distance/120.0))
}

func surfaceTest(_ z: [Float], expected: Bool) throws {
    try z.withUnsafeBufferPointer { depth in
        try bytes.withUnsafeBufferPointer { colors in
            let surface = DepthSurface(width: 120,height: 120,stride: 120,pixels: depth)
            let rgb = RgbFrame(width: 120,height: 120,stride: 480,pixels: colors)
            precondition(surface.supports(tracked,videoWidth: 120,videoHeight: 120) == expected)
            var scan = AttendanceScan(gallery: [stranger,samples])
            var calls = 0
            func step(_ time: Int64, _ faces: [Face] = [tracked], depth: DepthSurface? = nil) throws -> LocalMatch? {
                try scan.frame(faces,rgb: rgb,surface: depth,now: time) { _ in calls += 1; return template }
            }
            let initial = try step(0)
            precondition(initial == nil && calls == 0)
            _ = try step(100,depth: surface)
            _ = try step(200,[tracked,tracked],depth: surface)
            precondition(scan.status.percent == 0)
            _ = try step(300,depth: surface)
            _ = try step(480,depth: surface)
            _ = try step(100,depth: surface)
            precondition(scan.status.percent == 0)
            _ = try step(1100,depth: surface)
            _ = try step(1280,depth: surface)
            let final = try step(1460,depth: surface)
            precondition(expected ? final?.index == 1 : (final == nil && calls == 0))
        }
    }
}
try surfaceTest(plane,expected: false)
try surfaceTest(tilt,expected: false)
try surfaceTest(Array(repeating:.nan,count:14400),expected:false)
try surfaceTest(curved,expected: true)
try directory.add(retained,vectors:samples,now:start)
try directory.confirm(retained.id,now:start,face:true)
try directory.restore(at:start)
precondition(directory.people.first?.faceConfirmations == [start])
mustFail { try directory.confirm(retained.id,now:start,face:true) }
print("합성 깊이 평면·기울기·누락 차단, 연속 세 프레임 일치, 후보 충돌 거부, 자동 출석·중복 차단 통과")
