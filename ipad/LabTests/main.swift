import Foundation

// Run on a Mac without opening a camera. These vectors are synthetic.
let settings = TrialAlignment()
var flow = TrialFlow()
// A reproducible, two-dimensional texture. Repeating vertical stripes are
// intentionally rejected as unresolved along one principal direction.
func textured(_ width: Int, _ height: Int) -> [UInt8] {
    var state: UInt32 = 179
    var rgba = [UInt8](repeating:128,count:width*height*4)
    for i in stride(from:0,to:rgba.count,by:4) {
        state = state &* 1664525 &+ 1013904223
        rgba[i+1] = state >> 31 == 0 ? 228 : 28
        rgba[i+3] = 255
    }
    return rgba
}
let bytes = textured(120,120)
var ms: Int64 = 0
var count = 0
var faceCount = 1

let paddedImage = textured(144,144)

func present(_ yaw: Double, noseDelta: Double = 0, lift: Double = 0, roll: Double = 0, frames: Int = 8,
             missingDepth: Bool = false, identity: Int = 0) throws {
    var marks = settings.points.map { Point(x: $0.x+16, y: $0.y+16) }
    marks[2] = Point(x: marks[2].x + noseDelta, y: marks[2].y + lift)
    if roll != 0 {
        marks = marks.map { mark in
            let x = mark.x - 72, y = mark.y - 72
            return Point(x: 72 + x*cos(roll) - y*sin(roll), y: 72 + x*sin(roll) + y*cos(roll))
        }
    }
    let face = Face(center: Point(x: 72, y: 72), width: 80, yaw: yaw, marks: marks, pitch: lift*3)
    let depths: [Float] = (0..<(144*144)).map { i in
        let distance = hypot(Double(i%144)-marks[2].x,Double(i/144)-marks[2].y)
        return Float(0.42 - 0.035*exp(-distance*distance/120.0))
    }
    try depths.withUnsafeBufferPointer { data in
        let surface = DepthSurface(width: 144,height: 144,stride: 144,pixels: data)
        try paddedImage.withUnsafeBufferPointer { ptr in
            let frame = RgbFrame(width: 144, height: 144, stride: 576, pixels: ptr)
            for _ in 0..<frames {
                ms += 100
                try flow.frame(Array(repeating: face,count: faceCount),rgb: frame,
                               surface: missingDepth ? nil : surface,now: ms) { input in
                    precondition(input.count == 112 * 112 * 3)
                    var v = [Float](repeating: 0, count: 128)
                    v[identity] = 1
                    count += 1
                    return try Vector(v)
                }
            }
        }
    }
}

func finishVertical() throws {
    precondition(flow.status.returningToCenter && flow.samples.count == 3)
    try present(0,frames:2)
    precondition(flow.status.direction == .up)
    try present(0,lift:4)
    precondition(!flow.status.holding && flow.samples.count == 3)
    try present(0,lift:-4)
    precondition(flow.status.returningToCenter && flow.samples.count == 4)
    try present(0,frames:2)
    precondition(flow.status.direction == .down)
    try present(0,lift:-4)
    precondition(!flow.status.holding && flow.samples.count == 4)
    try present(0,lift:4)
    precondition(flow.status.step == .registered && flow.samples.count == 5)
}

precondition(flow.status.steps == ["정면","왼쪽","오른쪽","위","아래"] && flow.status.direction == nil)
precondition(TrialStatus(step:.compare, progress:1).direction == nil)
try present(0, frames: 3)
precondition((1...99).contains(flow.status.percentages[0]))
try present(0, frames: 5)
precondition(flow.status.percentages == [100,0,0,0,0] && flow.status.direction == .left)
faceCount = 2
try present(10)
precondition(flow.status.percentages == [0,0,0,0,0] && count == 4 && flow.samples.isEmpty)
faceCount = 1
try present(0)
try present(-30,noseDelta:-8)
precondition(flow.status.direction == .left && !flow.status.holding && count == 8)
try present(20)
precondition(flow.status.percentages == [100,0,0,0,0])
try present(30,noseDelta:8,frames: 4)
precondition(flow.status.holding && (1...99).contains(flow.status.percentages[1]))
try present(0,frames: 1)
precondition(!flow.status.holding && flow.status.percentages == [100,0,0,0,0])
try present(30,noseDelta:8)
precondition(flow.status.returningToCenter && flow.status.direction == nil && flow.status.instruction.contains("정면"))
try present(30,noseDelta:8)
try present(-30,noseDelta:-8)
precondition(flow.status.percentages == [100,100,0,0,0])
try present(0,frames: 1)
try present(0,frames: 1,missingDepth: true)
try present(0,frames: 1)
precondition(flow.status.returningToCenter && count == 14)
try present(0,frames: 1)
precondition(flow.status.direction == .right && flow.status.instruction.contains("오른쪽") && count == 14)
try present(-30,noseDelta:-8)
try finishVertical()
precondition(flow.status.step == .registered && flow.samples.count == 5 && count == 26)
precondition(flow.status.percentages == [100,100,100,100,100] && flow.status.direction == nil)
ms += 1800
try present(0)
precondition(flow.status.step == .registered && count == 26)
print("정면 → 본인 왼쪽 → 본인 오른쪽 순서·반대 방향 거부·진행률·다중 얼굴 중단 통과")

// The last accepted frontal observation must not decide which side is reachable.
for outlier in [-2.7,0,2.7] {
    flow = TrialFlow()
    try present(0,frames:6)
    try present(0,noseDelta:outlier,frames:1)
    try present(30,noseDelta:8)
    try present(0,frames:2)
    try present(-30,noseDelta:-8)
    try finishVertical()
    precondition(flow.status.step == .registered)
}

// A return from the left that remains on the left is not a right turn,
// even after genuine frontal frames and even with a large relative change.
flow = TrialFlow()
try present(0,noseDelta:2.7)
try present(30,noseDelta:8)
var alternate = flow
alternate.useFrontOnly()
precondition(!alternate.status.returningToCenter && alternate.status.frontalOnly)
try present(10,noseDelta:0.6)
precondition(flow.status.percentages == [100,100,0,0,0])
try present(0,frames:2)
precondition(flow.status.direction == .right)
try present(10,noseDelta:0.6)
precondition(flow.status.percentages == [100,100,0,0,0] && !flow.status.holding)
try present(-30,noseDelta:-8,frames:4)
precondition(flow.status.holding)
try present(10,noseDelta:0.6,frames:1)
precondition(flow.status.percentages == [100,100,0,0,0])
try present(-30,noseDelta:-8)
try finishVertical()
precondition(flow.status.step == .registered)
print("정면 마지막 프레임 쏠림·왼쪽에서 미세 복귀 오판 방지·실제 오른쪽 전환 통과")

// The mirrored preview is separate from the unmirrored image used here.
for yaw in [0.0,Double.nan] {
    flow = TrialFlow()
    try present(yaw,noseDelta: 1.0)
    try present(yaw,noseDelta: 1.3,roll: 0.16)
    precondition(flow.status.direction == .left && !flow.status.holding)
    try present(yaw,noseDelta: -8.0,roll: -0.16)
    precondition(flow.status.instruction.contains("왼쪽") && flow.status.percentages == [100,0,0,0,0])
    try present(yaw,noseDelta: 8.0,roll: 0.16)
    try present(yaw,noseDelta: 1.0,frames: 2)
    precondition(flow.status.direction == .right)
    try present(yaw,noseDelta: 8.0,roll: -0.16)
    precondition(!flow.status.holding && flow.status.direction == .right)
    try present(yaw,noseDelta: -8.0,roll: -0.16)
    try finishVertical()
    precondition(flow.status.step == .registered)
}
flow = TrialFlow()
try present(0)
try present(-12,noseDelta: 1.3)
precondition(flow.status.direction == .left)
try present(-30,noseDelta: 8)
try present(0,frames: 2)
precondition(flow.status.direction == .right)
faceCount = 0
try present(0,frames: 2)
precondition(flow.status.direction == nil && flow.status.progress == 2)
try present(0,frames: 28)
precondition(flow.status.progress == 2 && flow.samples.count == 2)
faceCount = 1
try present(0)
precondition(flow.status.direction == .right)
flow.useFrontOnly()
precondition(flow.status.percentages == [100,100,0] && flow.status.steps == ["정면 1","왼쪽","정면 2"])
try present(0)
precondition(flow.status.step == .registered && flow.status.frontalOnly)
flow = TrialFlow()
flow.useFrontOnly()
for _ in 0..<4 {
    try present(0)
    precondition(flow.status.direction == nil)
}
precondition(flow.status.step == .registered && flow.status.frontalOnly)
print("고정·누락 yaw, 기울기, 눈·코 기준 보정, 얼굴 이탈, 정면 전용 경로 통과")

flow = TrialFlow()
try present(0)
try present(30,noseDelta:8,frames: 28,missingDepth: true)
precondition(flow.status.percentages == [100,0,0,0,0] && flow.samples.count == 1)
try present(30,noseDelta:8,frames: 4)
let frozen = flow.status.percent
precondition(frozen > 0 && frozen < 99)
try present(30,noseDelta:8,frames: 2,missingDepth: true)
precondition(!flow.status.holding && flow.status.percent == frozen)
try present(30,noseDelta:8,frames: 1)
precondition(flow.status.holding && flow.status.percent == frozen)
try present(30,noseDelta:8,frames: 3)
precondition(flow.status.percentages == [100,100,0,0,0])
ms += 2600
try present(0,frames: 2)
try present(-30,noseDelta:-8,identity: 1)
precondition(flow.status.interrupted && flow.status.instruction.contains("처음 촬영한 분"))
precondition(flow.samples.count == 2 && flow.status.percentages == [100,100,0,0,0])
ms += 1000
try present(-30,noseDelta:-8)
try finishVertical()
precondition(flow.status.step == .registered && flow.samples.count == 5)
print("깊이 누락 2.8초·짧은 일시 정지·정면 보존·사용자 변경 거부·같은 사람 이어찍기 통과")

import CryptoKit

func mustFail(_ body: () throws -> Void) {
    do { try body(); fatalError("expected rejection") } catch {}
}

// All five landmarks and the entire face are visible. Only peripheral
// background pixels would fall outside the frame after canonical alignment.
let near = Face(center: Point(x:60,y:60),width:84,yaw:0,
    marks:settings.points.map { Point(x:$0.x*1.15-4,y:$0.y*1.15-8) },height:96)
try bytes.withUnsafeBufferPointer { pixels in
    let frame = RgbFrame(width:120,height:120,stride:480,pixels:pixels)
    mustFail { _ = try frame.align(near,settings) }
    let aligned = try frame.align(near,settings,border:.sfaceContext)
    precondition(aligned.count == 112*112*3 && aligned.prefix(3).allSatisfy { $0 == -1 })
    precondition(aligned.allSatisfy { (-1...1).contains($0) && $0.isFinite })
    let cut = Face(center:Point(x:40,y:60),width:84,yaw:0,marks:near.marks,height:96)
    mustFail { _ = try frame.align(cut,settings,border:.sfaceContext) }
    var unknown = near
    unknown.height = nil
    mustFail { _ = try frame.align(unknown,settings,border:.sfaceContext) }
}
for value: UInt8 in [0,128,255] {
    try [UInt8](repeating:value,count:120*120*4).withUnsafeBufferPointer { pixels in
        let frame = RgbFrame(width:120,height:120,stride:480,pixels:pixels)
        do {
            _ = try frame.align(near,settings,border:.sfaceContext)
            fatalError("synthetic edge passed quality")
        } catch let reason as Retry {
            precondition(reason.reason == (value == 128 ? "blur" : "light"))
        }
    }
}
print("배경 경계만 벗어나는 근거리 정렬과 잘린 얼굴·단색·저조도·과노출 거부 통과")

final class Files: TrialFiles {
    var map: [String:Data] = [:]
    var failCommit = false
    var failIndex = false

    func read(_ name: String) throws -> Data? { map[name] }
    func write(_ name: String, bytes: Data) throws {
        if failIndex && name == "local-roster-v1" { throw Retry("storage") }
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
directory.releaseGallery()
disk.map[file]![0] ^= 1
mustFail { _ = try directory.list(at:start) }
disk.map[file] = sealed
_ = try directory.list(at:start)
let initialIndex = disk.map["local-roster-v1"]!
let visitFile = "local-visits-" + retained.id.uuidString.lowercased()
let otherVisits = "local-visits-" + other.id.uuidString.lowercased()
disk.failCommit = true
mustFail { try directory.confirm(retained.id,now:start) }
precondition(directory.people[0].confirmations.isEmpty)
disk.failCommit = false
try directory.confirm(retained.id,now: start)
precondition(initialIndex == disk.map["local-roster-v1"])
let committedVisits = disk.map[visitFile]!
disk.map[visitFile] = nil
mustFail { try directory.restore(at:start) }
precondition(directory.people.isEmpty)
disk.map[visitFile] = disk.map[otherVisits]
mustFail { try directory.restore(at:start) }
disk.map[visitFile] = committedVisits
disk.map[visitFile]![0] ^= 1
mustFail { try directory.restore(at:start) }
disk.map[visitFile] = committedVisits
try directory.restore(at:start)
mustFail { try directory.confirm(retained.id,now: start) }
try directory.confirm(retained.id,now: start.addingTimeInterval(1)) // KST midnight
try directory.restore(at: start.addingTimeInterval(4))
precondition(directory.people.count == 2 && directory.people[0].confirmations.count == 2)
// A pre-upgrade roster stored the entire history inside the protected index.
// Failure between writing the new member file and replacing the index must
// leave the previous history intact, without advancing the in-memory record.
let legacyFiles = Files()
let legacyRoster = TrialRoster(legacyFiles)
var legacyRows = try JSONSerialization.jsonObject(with: initialIndex) as! [[String:Any]]
legacyRows = [legacyRows[0]]
legacyRows[0].removeValue(forKey:"separateHistory")
legacyRows[0]["member"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(directory.people[0]))
let legacyBytes = try JSONSerialization.data(withJSONObject:legacyRows)
legacyFiles.map["local-roster-v1"] = legacyBytes
legacyFiles.map[file] = sealed
try legacyRoster.restore(at:start)
let nextVisit = start.addingTimeInterval(2*86400)
legacyFiles.failIndex = true
mustFail { try legacyRoster.confirm(retained.id,now:nextVisit,face:true) }
precondition(legacyFiles.map[visitFile] == nil && legacyFiles.map["local-roster-v1"] == legacyBytes)
precondition(legacyRoster.people[0].confirmations.count == 2)
legacyFiles.failIndex = false
try legacyRoster.restore(at:start)
try legacyRoster.confirm(retained.id,now:nextVisit,face:true)
try legacyRoster.restore(at:nextVisit)
precondition(legacyRoster.people[0].faceConfirmations == [nextVisit])
precondition(legacyRoster.people[0].confirmations.count == 3)
let restoredGallery = try legacyRoster.list(at:nextVisit)
precondition(restoredGallery.count == 1 && restoredGallery[0][0].similarity(template) == 1)
try legacyRoster.remove(retained.id)
precondition(legacyFiles.map.isEmpty)
print("기존 명단의 출석 분리·저장 실패 복구·파일 누락과 교환·변조 거부·키와 이력 삭제 통과")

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
// Independent winners, minority agreement and cross-member ties must not
// reach the attendance API. Both gallery versions may coexist.
func sampleAt(_ cosine: Double) throws -> Vector {
    try Vector([Float(cosine),Float(sqrt(1-cosine*cosine))]+Array(repeating:0,count:dim-2))
}
let five = Array(repeating:template,count:5)
let below = try sampleAt(0.35), borderline = try sampleAt(0.38)
precondition(LocalMatch.identify(samples,gallery:[stranger,five]).index == 1)
precondition(LocalMatch.identify(stranger,gallery:[five,samples]).reason == .unknown)
precondition(LocalMatch.identify(samples,gallery:[[template,template,unknown,unknown,unknown]]).index == nil)
precondition(LocalMatch.identify(samples,gallery:[[template,template,template,unknown,unknown]]).index == 0)
precondition(LocalMatch.identify(samples,gallery:[Array(repeating:borderline,count:5),
                                                Array(repeating:below,count:3)]).reason == .ambiguous)
precondition(LocalMatch.identify(samples,gallery:[five,Array(repeating:unknown,count:4)]).index == nil)
precondition(LocalMatch.identify(samples,gallery:[five,[unknown,unknown,unknown,unknown,template]]).index == nil)
precondition(LocalMatch.overlaps([unknown,unknown,unknown,unknown,template],gallery:[samples]))
precondition(!LocalMatch.overlaps(five,gallery:[stranger]))
precondition(!LocalMatch.consistent([template,template,template,template,unknown]))
let isolatedViews: [Vector] = try (1...4).map { index in
    var v = [Float](repeating:0,count:dim)
    v[0] = 0.4
    v[index] = sqrt(0.84)
    return try Vector(v)
}
precondition(!LocalMatch.consistent([template]+isolatedViews))
precondition(LocalMatch.consistent(five))
let mixedScores = try [-1.0, -0.5, 0.0, 0.35, 0.363, 0.78, 1.0].map(sampleAt)
for size in [3,5] {
    for i in 0..<300 {
        let views = (0..<size).map { j in mixedScores[(i*i+j*(i+2)+i/7+j*j)%mixedScores.count] }
        let values = views.map { template.similarity($0) }.sorted()
        let actual = LocalMatch.support(template,against:views)
        precondition(actual.majority == values[size/2] && actual.peak == values[size-1])
    }
}
let upgraded = TrialRoster(Files())
try upgraded.add(retained,vectors:five,now:start)
let decoded = try upgraded.list(at:start)
precondition(decoded.first?.count == 5)
print("5방향 암호화 저장과 3방향 호환, 소수 지지·마지막 각도 충돌·근접 후보·미등록자 거부 통과")

var take = TrialTake()
let qualityValues = [0.4,0.98,0.15,0.1]
let atEnd = try sampleAt(0.97)
for (i,quality) in qualityValues.enumerated() {
    let accepted = try take.consider([],quality:quality,time:Int64(i*200),anchor:template) { _ in
        i == 3 ? atEnd : template
    }
    precondition(accepted)
    if i < 2 { precondition(take.selected() == nil) }
}
precondition(take.selected()?.similarity(template) == 1)
let switched = try take.consider([],quality:1,time:900,anchor:nil) { _ in unknown }
precondition(!switched)
var blank = Array(repeating:Float.zero,count:pixelCount)
mustFail { _ = try TrialQuality.score(blank) }
mustFail { _ = try TrialQuality.score(Array(repeating:1,count:pixelCount)) }
mustFail { _ = try TrialQuality.score(Array(repeating:-1,count:pixelCount)) }
for i in 0..<side*side {
    let x = i%side, y = i/side
    let cover = (28...48).contains(x) && (44...60).contains(y)
    for c in 0...2 { blank[i*3+c] = cover ? 0 : x%2 == 0 ? 0.6 : -0.6 }
}
mustFail { _ = try TrialQuality.score(blank) }
for (dx,dy) in [(1,0),(0,1),(1,1),(1,-1)] {
    for i in 0..<(side*side) {
        let wave = ((i%side)*dx+(i/side)*dy+side) % 4 < 2
        for c in 0...2 { blank[i*3+c] = wave ? 0.6 : -0.6 }
    }
    let oneAxis = try TrialQuality.inspect(blank)
    precondition(!oneAxis.resolved)
    mustFail { _ = try TrialQuality.score(blank) }
}
print("고품질 실측 프레임 선별과 혼합·눈 가림·단방향 흐림·초점·과다 및 부족 노출 거부 통과")

// The eyes can have detail along two axes despite a clipped reflection.
// Keep all original quality gates and prefer the actual clear frame.
do {
    var clear = [Float](repeating:0,count:pixelCount)
    for i in 0..<(side*side) {
        let value: Float = ((i%side/2+i/side/2)%2 == 0) ? 0.45 : -0.45
        for c in 0...2 { clear[3*i+c] = value }
    }
    let clearScore = try TrialQuality.score(clear)
    let reflection = try sampleAt(0.996)
    for eye in [38,74] {
        var bright = clear
        for y in 49...55 {
            for x in (eye-3)...(eye+3) {
                for c in 0...2 { bright[(y*side+x)*3+c] = 1 }
            }
        }
        let brightScore = try TrialQuality.score(bright)
        precondition(clearScore > brightScore)
        var take = TrialTake()
        for i in 0...2 {
            let accepted = try take.consider([],quality:i == 1 ? clearScore : brightScore,
                                             time:Int64(i*200),anchor:template) { _ in
                i == 1 ? template : reflection
            }
            precondition(accepted)
        }
        precondition(take.selected()?.similarity(template) == 1)
    }
}
print("양쪽 눈의 부분 반사와 선명한 실측 프레임 선별 통과")

var departure = EmptyScene()
for i in 0..<5 {
    precondition(!departure.observe(faces:0,at:Int64(i*110)))
}
precondition(!departure.observe(faces:1,at:500))
for i in 0..<5 { precondition(!departure.observe(faces:0,at:600+Int64(i*200))) }
precondition(departure.observe(faces:0,at:1600))
precondition(!departure.observe(faces:0,at:2300))
precondition(!departure.observe(faces:2,at:2400))
print("자동 출석 재시작 전 빈 화면 확인과 검출 누락·중복 방지 통과")

let marks = settings.points.map { Point(x: $0.x+4, y: $0.y+4) }
// There is no central target. A complete face in any quadrant should
// register and match at the same quality, with the same number of probes.
func offCenterTest() throws {
    let width = 320, height = 384
    let colors = textured(width,height)
    for x in [60.0,260.0] {
        for y in [60.0,324.0] {
            var enrollment = TrialFlow()
            var time: Int64 = 0
            var extracted = 0
            var scan = AttendanceScan(gallery:[stranger,samples])
            for (delta,lift) in [(0.0,0.0),(6,0),(0,0),(-6,0),(0,0),(0,-4),(0,0),(0,4)] {
                var points = marks.map { Point(x:$0.x+x-60,y:$0.y+y-60) }
                points[2] = Point(x:points[2].x+delta,y:points[2].y+lift)
                let direct = Face(center:Point(x:x,y:y),width:80,yaw:delta*5,marks:points,height:96)
                let detected: [Face]
                if delta == -6 {
                    let flipped = [1,0,2,4,3].map { i in Point(x:Double(width)-points[i].x,y:points[i].y) }
                    let reversed = Face(center:Point(x:Double(width)-x,y:y),width:80,yaw:30,marks:flipped,height:96)
                    let lost = Face(center:direct.center,width:80,yaw:.nan,marks:[],height:96)
                    detected = Face.recoveringLandmarks(x < 160 ? [] : [lost],imageWidth:width) { [reversed] }
                    precondition(detected.count == 1 && (detected[0].noseOffset ?? 0) < -0.055)
                } else {
                    detected = Face.recoveringLandmarks([direct],imageWidth:width) { fatalError() }
                }
                let z: [Float] = (0..<(width*height)).map { i in
                    let d = hypot(Double(i%width)-points[2].x,Double(i/width)-points[2].y)
                    return Float(0.42-0.035*exp(-d*d/120))
                }
                try z.withUnsafeBufferPointer { data in
                    let surface = DepthSurface(width:width,height:height,stride:width,pixels:data)
                    try colors.withUnsafeBufferPointer { pixels in
                        let rgb = RgbFrame(width:width,height:height,stride:width*4,pixels:pixels)
                        for _ in 0..<8 {
                            time += 100
                            try enrollment.frame(detected,rgb:rgb,surface:surface,now:time) { _ in
                                extracted += 1
                                return template
                            }
                        }
                        if delta == -6 {
                            var match: LocalMatch?
                            for now: Int64 in [0,200,400] {
                                match = try scan.frame(detected,rgb:rgb,surface:surface,now:now) { _ in
                                    extracted += 1
                                    return template
                                }
                            }
                            precondition(match?.index == 1)
                        }
                    }
                }
            }
            precondition(enrollment.status.step == .registered && extracted == 23)
        }
    }
}
try offCenterTest()

// A large residual on the turned nose may be recoverable, but a turn in
// the opposite direction, a changed location or a second face is not.
func retryGeometryTest() {
    func sideFace(_ shift: Double, x: Double = 60, width: Double = 80) -> Face {
        var points = marks
        points[2] = Point(x:points[2].x + shift,y:points[2].y)
        return Face(center: Point(x:x,y:60),width:width,yaw:shift > 0 ? 35 : -35,
                    marks:points,height:96,pitch:2)
    }
    func mirror(_ face: Face) -> Face {
        let points = [1,0,2,4,3].map { Point(x:120-face.marks[$0].x,y:face.marks[$0].y) }
        return Face(center: Point(x:120-face.center.x,y:60),width:face.width,yaw:-face.yaw,
                    marks:points,height:face.height,pitch:face.pitch)
    }
    for sign in [-1.0,1.0] {
        let invalid = sideFace(16*sign), good = sideFace(13*sign)
        precondition(settings.retryGeometry(invalid,width:120))
        precondition(!settings.retryGeometry(good,width:120))
        precondition(!settings.retryGeometry(sideFace(16*sign,width:54),width:120))
        func recover(_ retry: [Face]) -> [Face] {
            Face.recoveringLandmarks([invalid],imageWidth:120,retryGeometry:settings.retryGeometry) {
                retry.map(mirror)
            }
        }
        let restored = recover([good])
        precondition(restored.count == 1 && restored.first?.pitch == 2)
        precondition(abs(restored[0].noseOffset! - good.noseOffset!) < 1e-5)
        // An ambiguous retry must keep the original detection too. Verify
        // that no visitor is selected from overlapping observations.
        let unresolved = recover([good,good])
        precondition(unresolved.count == 3 && unresolved.first?.noseOffset == invalid.noseOffset)
        bytes.withUnsafeBufferPointer { pixels in
            let rgb = RgbFrame(width:120,height:120,stride:480,pixels:pixels)
            [Float](repeating:0.6,count:120*120).withUnsafeBufferPointer { map in
                let surface = DepthSurface(width:120,height:120,stride:120,pixels:map)
                precondition(ForegroundFace(unresolved,rgb:rgb,surface:surface) == nil)
            }
        }
        precondition(recover([sideFace(-13*sign)]).first?.noseOffset == invalid.noseOffset)
        precondition(recover([sideFace(13*sign,x:79)]).first?.noseOffset == invalid.noseOffset)
        precondition(recover([sideFace(13*sign,width:105)]).first?.noseOffset == invalid.noseOffset)
        _ = Face.recoveringLandmarks([good],imageWidth:120,retryGeometry:settings.retryGeometry) {
            fatalError("unexpected retry of alignable face")
        }
    }
}
retryGeometryTest()
print("네 모서리 등록·출석, 반전 재검출 좌표 복원·다중 얼굴 및 위치 충돌 거부 통과")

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
// In a side pose the far cheek may be visible only up to the eye contour.
for direction in [-1.0,1.0] {
    var turned = marks
    turned[2] = Point(x: marks[2].x + direction * 6,y: marks[2].y)
    let face = Face(center: tracked.center,width: tracked.width,yaw: 15*direction,marks: turned)
    for shape in ["missing","planar","tilted","profile"] {
        let depth: [Float] = (0..<(120*120)).map { i in
            let x = Double(i%120) - turned[2].x
            let y = Double(i/120) - turned[2].y
            if x*direction >= 14 || shape == "missing" { return .nan }
            let plane = 2.5 + (shape == "planar" ? 0 : x*0.006*direction + y*0.002)
            let bump = shape == "profile" ? 0.25*exp(-(x*x+y*y)/75) : 0
            return Float(1.0 / (plane+bump))
        }
        try depth.withUnsafeBufferPointer { data in
            let surface = DepthSurface(width: 120,height: 120,stride: 120,pixels: data)
            precondition(!surface.supports(face,videoWidth: 120,videoHeight: 120))
            let admitted = surface.supports(face,videoWidth: 120,videoHeight: 120,sideView: true)
            precondition(admitted == (shape == "profile"))
            try bytes.withUnsafeBufferPointer { colors in
                let rgb = RgbFrame(width:120,height:120,stride:480,pixels:colors)
                var scan = AttendanceScan(gallery:[stranger,samples])
                var match: LocalMatch?
                var extracted = 0
                for now: Int64 in [0,200,400] {
                    match = try scan.frame([face],rgb:rgb,surface:surface,now:now) { _ in
                        extracted += 1
                        return template
                    }
                }
                precondition(admitted ? match?.index == 1 && extracted == 3 : match == nil && extracted == 0)
            }
        }
    }
}
print("좌우 각각 볼 가장자리 누락 시 곡면 확인, 기울어진 평면·일반 평면·깊이 없음 거부 통과")
try directory.add(retained,vectors:samples,now:start)
try directory.confirm(retained.id,now:start,face:true)
try directory.restore(at:start)
precondition(directory.people.first?.faceConfirmations == [start])
mustFail { try directory.confirm(retained.id,now:start,face:true) }
print("합성 깊이 평면·기울기·누락 차단, 연속 세 프레임 일치, 후보 충돌 거부, 자동 출석·중복 차단 통과")

// Move by more than a face width overall, but in small steps between
// frames. Keep the same raw depth footprint relative to the moving nose.
func walkTest() throws {
    let w = 320, h = 144
    let pattern = textured(w,h)
    var scan = AttendanceScan(gallery:[stranger,five])
    func at(_ position: Int, _ now: Int64, _ probe: Vector) throws -> LocalMatch? {
        let moved = marks.map { Point(x:$0.x+Double(position),y:$0.y+12) }
        let subject = Face(center:Point(x:60+Double(position),y:72),width:80,yaw:0,marks:moved,height:96)
        var depth = [Float](repeating:0.42,count:w*h)
        for y in 0..<120 {
            let start = (y+12)*w+position
            depth.replaceSubrange(start..<(start+120),with:curved[(y*120)..<(y*120+120)])
        }
        return try pattern.withUnsafeBufferPointer { bgra in
            try depth.withUnsafeBufferPointer { z in
                try scan.frame([subject],rgb:RgbFrame(width:w,height:h,stride:w*4,pixels:bgra),
                               surface:DepthSurface(width:w,height:h,stride:w,pixels:z),now:now) { _ in probe }
            }
        }
    }
    for sign in [1,-1] {
        let x = sign > 0 ? 24 : 174
        var results: [LocalMatch] = []
        for i in 0...4 {
            if let match = try at(x+sign*21*i,Int64(100*i),template) { results.append(match) }
        }
        precondition(results.count == 1 && results[0].index == 1)
    }
    _ = try at(12,600,template)
    _ = try at(84,800,template)
    precondition(scan.issue == "motion" && scan.status.percent == 0)
    _ = try at(84,1000,template)
    _ = try at(85,1200,unknown)
    let switched = try at(86,1400,template)
    precondition(switched?.reason == .changed && switched?.index == nil)
}
try walkTest()
print("좌우 이동을 연속 추적하고 급격한 위치 변경과 촬영 중 사람 바뀜을 거부")

// Independent observations separated by a temporary loss of IR or image quality.
try curved.withUnsafeBufferPointer { good in
    try plane.withUnsafeBufferPointer { flat in
        try bytes.withUnsafeBufferPointer { colors in
            let surface = DepthSurface(width: 120,height: 120,stride: 120,pixels: good)
            let card = DepthSurface(width: 120,height: 120,stride: 120,pixels: flat)
            let rgb = RgbFrame(width: 120,height: 120,stride: 480,pixels: colors)
            var scan = AttendanceScan(gallery: [samples])
            var calls = 0
            func step(_ time: Int64, _ d: DepthSurface?, _ f: [Face] = [tracked]) throws -> LocalMatch? {
                try scan.frame(f,rgb: rgb,surface: d,now: time) { _ in calls += 1; return template }
            }
            _ = try step(100,surface)
            _ = try step(190,nil)
            precondition(scan.status.percent == 33 && scan.issue == "depth")
            _ = try step(240,surface)
            precondition(calls == 1)
            _ = try step(330,surface)
            _ = try step(460,surface)
            precondition(calls == 2 && scan.status.percent == 66)
            let match = try step(520,surface)
            precondition(match?.index == 0 && calls == 3)
            _ = try step(700,surface)
            _ = try step(800,card)
            precondition(scan.status.percent == 0 && scan.issue == "plane")
            _ = try step(900,surface)
            _ = try step(1460,nil)
            precondition(scan.status.percent == 0)
            _ = try step(1600,surface)
            _ = try step(1810,surface,[])
            precondition(scan.status.percent == 0 && scan.issue == "absent")
            _ = try step(1900,surface)
            let close = Face(center: tracked.center,width: 108,yaw: 0,marks: marks)
            _ = try step(2100,nil,[close])
            precondition(scan.status.percent == 0)
            _ = try step(2200,nil,[close])
            precondition(scan.issue == "farther")
            precondition(surface.evidence(tracked,videoWidth: 120,videoHeight: 150) == .format)
        }
    }
}
let missingBand = curved.enumerated().map { i,v in
    abs(i/120 - Int(marks[2].y.rounded())) <= 2 ? Float.nan : Float(Float16(v))
}
try surfaceTest(missingBand,expected: true)
let isolatedSpike = plane.enumerated().map { i,v in
    hypot(Double(i%120)-marks[2].x, Double(i/120)-marks[2].y) < 3 ? 0.34 : v
}
try surfaceTest(isolatedSpike,expected: false)
print("센서 일시 누락·시간 간격·근접 안내·평면 재시작·단일 돌기 차단·깊이 한 줄 손실 통과")

// Small-face fallback uses original sensor cells only during attendance.
// Exercise the entire scan, including the three independently timed probes.
// RGB, depth and embeddings are synthetic, with a padded depth row.
private func narrowScanTests() throws {
    let dim = 240, depthSize = 80, row = 89
    let rgbData = textured(dim,dim)
    enum Shape { case nose, flat, tilt, spot, bent, staticMap, sparse, missing }
    enum Interrupt { case none, secondFace, lostFace, identity, range, duplicate, jitter, repeatedJitter, jitterPlane }
    func run(_ shape: Shape, gallery: [[Vector]] = [stranger,five], still: Bool = false,
             delay: Int64 = 100, breakAt: Int? = nil, sample: Vector = template,
             scale: Double = 0.795, original: Double? = nil,
             interrupt: Interrupt = .none) throws -> (LocalMatch?,Int) {
        var scan = AttendanceScan(gallery:gallery)
        var signup = TrialFlow()
        var calls = 0
        var match: LocalMatch?
        for n in 0..<8 {
            let x = still ? 40 : 37+n
            let dip = (n == 4 && [.jitter,.repeatedJitter,.jitterPlane].contains(interrupt)) ||
                (n == 5 && interrupt == .repeatedJitter)
            let currentScale = dip ? 0.72 : scale
            var points = [Point]()
            for p in settings.points {
                points.append(Point(x:Double(x*3)+(p.x-56.0252)*currentScale,y:120+(p.y-71.7366)*currentScale))
            }
            let face = Face(center:Point(x:Double(x*3),y:108),width:93,yaw:0,marks:points,
                            height:110,originalEyeSpan:original)
            var map = [Float](repeating:.nan,count:row*depthSize)
            for j in 30...50 {
                for i in 26...54 {
                    let u = Double(i-(shape == .staticMap ? 40 : x)), v = Double(j-40)
                    let height: Double
                    switch shape {
                    case .flat,.tilt: height = 0
                    case .spot: height = u == 0 && v == 0 ? 0.032 : 0
                    case .bent: height = 0.022*exp(-pow(u*0.78+v*0.62,2)/12)
                    case .sparse where i < x: continue
                    default: height = 0.023*exp(-(u*u+v*v)/13.0)
                    }
                    let slope = shape == .tilt ? 0.002*(u-v/2) : 0
                    let range = interrupt == .range && n >= 4 ? 1.25 : 1.0
                    map[j*row+i] = dip && interrupt == .jitterPlane ? 1 : Float(Float16(range/(1+slope)-height))
                }
            }
            try rgbData.withUnsafeBufferPointer { colors in
                let rgb = RgbFrame(width:dim,height:dim,stride:dim*4,pixels:colors)
                try map.withUnsafeBufferPointer { pixels in
                    let depth = DepthSurface(width:depthSize,height:depthSize,stride:row,pixels:pixels)
                    precondition(depth.evidence(face,videoWidth:dim,videoHeight:dim) == .tooSmall)
                    let input = shape == .missing || n == breakAt ? nil : depth
                    try signup.frame([face],rgb:rgb,surface:input,now:Int64(n)*delay) { _ in
                        fatalError("small depth must not be used for enrollment")
                    }
                    precondition(signup.samples.isEmpty)
                    var people = [face], stamp = Int64(n)*delay
                    if n == 4 {
                        if interrupt == .secondFace { people.append(face) }
                        if interrupt == .lostFace { people.removeAll() }
                        if interrupt == .duplicate { stamp -= delay }
                    }
                    match = try scan.frame(people,rgb:rgb,surface:input,now:stamp) { _ in
                        precondition(!dip)
                        calls += 1
                        precondition(n >= 3)
                        return interrupt == .identity && n > 3 ? unknown : sample
                    }
                }
            }
            if match != nil { break }
        }
        return (match,calls)
    }

    let live = try run(.nose)
    precondition(live.0?.index == 1 && live.1 == 3)
    let absent = try run(.nose,gallery:[five],sample:unknown)
    precondition(absent.0?.reason == .unknown)
    let replaced = try run(.nose,interrupt:.identity)
    precondition(replaced.0?.reason == .changed && replaced.0?.index == nil)
    let jitter = try run(.nose,interrupt:.jitter)
    precondition(jitter.0?.index == 1 && jitter.1 == 3)
    for interruption in [Interrupt.secondFace,.lostFace,.range,.duplicate,.repeatedJitter,.jitterPlane] {
        let interrupted = try run(.nose,interrupt:interruption)
        precondition(interrupted.0 == nil && interrupted.1 == 1)
    }
    let tied = try run(.nose,gallery:[five,five])
    precondition(tied.0?.reason == .ambiguous)
    for shape in [Shape.flat,.tilt,.spot,.bent,.staticMap,.sparse,.missing] {
        let control = try run(shape)
        precondition(control.0 == nil && control.1 == 0)
    }
    let still = try run(.nose,still:true)
    let short = try run(.nose,scale:0.72)
    let untrusted = try run(.nose,original:25)
    for result in [still,short,untrusted] { precondition(result.1 == 0 && result.0 == nil) }
    for gap: Int64 in [0,30,360] {
        let result = try run(.nose,delay:gap)
        precondition(result.1 == 0 && result.0 == nil)
    }
    for i in [0,2,4,6] {
        let broken = try run(.nose,breakAt:i)
        precondition(broken.0 == nil)
    }
}
try narrowScanTests()
print("93px 연속 깊이와 본인 대조, 정지·시간 간격·평면·돌기·휘어진 면·센서 누락·동점·미등록 보류 통과")

// The same distant face must not be rejected just because the sensor
// delivered a wider frame. No samples are taken from a planar depth map.
func distanceTest(width: Int, height: Int, pixels: Double, divisor: Int) throws {
    let dw = width/divisor, dh = height/divisor
    let x = Double(width)*0.64, y = Double(height)*0.4
    let colors = textured(width,height)
    var signup = TrialFlow()
    var time: Int64 = 0
    var compare = AttendanceScan(gallery:[samples])
    for (turn,lift) in [(0.0,0.0),(1,0),(0,0),(-1,0),(0,0),(0,-4),(0,0),(0,4)] {
        let scale = pixels/80
        var points = settings.points.map { Point(x:x+($0.x-56)*scale,y:y+($0.y-56)*scale) }
        points[2] = Point(x:points[2].x+turn*6*scale,y:points[2].y+lift*scale)
        let f = Face(center:Point(x:x,y:y),width:pixels,yaw:turn*30,marks:points,height:pixels*1.2)
        let sx = points[2].x / Double(divisor), sy = points[2].y / Double(divisor)
        let sigma = 11*scale / Double(divisor)
        for shape in ["plane","slanted","empty","relief"] {
            var depths = [Float](repeating:.nan,count:dw*dh)
            if shape != "empty" {
                for j in 0..<dh {
                    for i in 0..<dw {
                        let u = Double(i)-sx, v = Double(j)-sy
                        let z = shape == "plane" ? 1.05 : 1.05 + u*0.0006 - v*0.0004
                        let relief = shape == "relief" ? 0.035*exp(-(u*u+v*v)/(sigma*sigma)) : 0
                        depths[j*dw+i] = Float(Float16(1/(z+relief)))
                    }
                }
            }
            try depths.withUnsafeBufferPointer { map in
                let d = DepthSurface(width:dw,height:dh,stride:dw,pixels:map)
                let result = d.evidence(f,videoWidth:width,videoHeight:height,sideView:turn != 0)
                let expected: DepthEvidence = shape == "relief" ? .relief : shape == "empty" ? .sparse : .flat
                let needsTrack = expected == .relief && result == .subtle
                precondition(result == expected || needsTrack,"\(width) \(pixels) \(turn) \(shape) \(result)")
                try colors.withUnsafeBufferPointer { rgba in
                    let rgb = RgbFrame(width:width,height:height,stride:width*4,pixels:rgba)
                    if expected == .relief {
                        for _ in 0..<(needsTrack ? 10 : 8) {
                            time += 100
                            try signup.frame([f],rgb:rgb,surface:d,now:time) { _ in template }
                        }
                    }
                    if expected != .relief {
                        var blocked = TrialFlow()
                        for tick: Int64 in [0,200,400,600,800,1000] {
                            try blocked.frame([f],rgb:rgb,surface:d,now:tick) { _ in fatalError("flat registration") }
                            let check = try compare.frame([f],rgb:rgb,surface:d,now:time+tick) { _ in fatalError("flat attendance") }
                            precondition(check == nil && blocked.samples.isEmpty && compare.status.percent == 0)
                        }
                        time += 1200
                    } else {
                        let times: [Int64] = needsTrack ? [0,100,200,400,600] : [0,200,400]
                        let match = try times.compactMap { t in
                            try compare.frame([f],rgb:rgb,surface:d,now:time+t) { _ in template }
                        }
                        precondition(match.count == 1 && match.first?.index == 0)
                        time += 800
                    }
                }
            }
        }
    }
    precondition(signup.samples.count == 5 && signup.status.step == .registered)
}

let vga = TrialResolution(videoWidth:640,videoHeight:480,depthWidth:640,depthHeight:480)
let hd = TrialResolution(videoWidth:1280,videoHeight:960,depthWidth:640,depthHeight:480)
let full = TrialResolution(videoWidth:1920,videoHeight:1440,depthWidth:640,depthHeight:480)
var full60 = full
full60.videoFPS = 60
var full30 = full
full30.videoFPS = 30
var hd60 = hd
hd60.videoFPS = 60
precondition(full60.preferred(over:full30) && !full30.preferred(over:full60))
precondition(full30.preferred(over:hd60))
precondition(full.isCompatible && full.fitsCaptureBudget && full.priority > hd.priority && hd.priority > vga.priority)
precondition(!TrialResolution(videoWidth:1280,videoHeight:720,depthWidth:640,depthHeight:480).isCompatible)
precondition(!TrialResolution(videoWidth:3840,videoHeight:2160,depthWidth:640,depthHeight:360).fitsCaptureBudget)
try distanceTest(width:480,height:640,pixels:80,divisor:1)
try distanceTest(width:960,height:1280,pixels:80,divisor:2)
try distanceTest(width:1280,height:960,pixels:96,divisor:2)
try distanceTest(width:1080,height:1920,pixels:112,divisor:3)
try distanceTest(width:1440,height:1920,pixels:144,divisor:3)
var narrow = hd
narrow.horizontalFOV = 65
var wide = full
wide.horizontalFOV = 90
precondition(narrow.preferred(over:wide) && !wide.preferred(over:narrow))
try distanceTest(width:1440,height:1920,pixels:80,divisor:3)
let tiny = Face(center:tracked.center,width:42,yaw:0,marks:marks)
precondition(settings.distance(tiny,width:640) == "closer")
let shortEyes = Face(center:tracked.center,width:82,yaw:0,marks:marks.map { Point(x:$0.x/2,y:$0.y) })
precondition(settings.distance(shortEyes,width:640) == "closer")
try plane.withUnsafeBufferPointer { buffer in
    let d = DepthSurface(width:120,height:120,stride:120,pixels:buffer)
    precondition(d.evidence(tracked,videoWidth:480,videoHeight:480) == .tooSmall)
    precondition(d.evidence(tracked,videoWidth:360,videoHeight:360) == .flat)
    try bytes.withUnsafeBufferPointer { colors in
        let rgb = RgbFrame(width:120,height:120,stride:480,pixels:colors)
        do { _ = try rgb.align(tiny,settings); preconditionFailure("undersampled face") }
        catch let error as Retry { precondition(error.reason == "closer") }
    }
}
print("영상·깊이 해상도 조합, 원거리 정면·좌우 등록 및 출석, 평면·경사면·깊이 누락·표본 부족 거부 통과")


// At 1.2 m a small frontal contour can fall below the single-frame threshold.
// Two frames, an interrupted track or a gap never confer an extra probe.
func distantDepthTest() throws {
    let weak = plane.indices.map { i -> Float in
        let x = Double(i%120)-marks[2].x, y = Double(i/120)-marks[2].y
        return Float(Float16(1.2 - 0.010*exp(-(x*x+y*y)/195)))
    }
    var history = DepthTrack()
    let moved = Face(center:Point(x:88,y:60),width:80,yaw:0,marks:marks)
    for (time,face) in [(0,tracked),(100,tracked),(200,moved),(300,tracked),(300,tracked),(700,tracked)] {
        precondition(history.confirm(.subtle,face:face,now:Int64(time)) == .subtle)
    }
    for failure in [DepthEvidence.flat,.sparse,.uncertain,.format,.tooSmall] {
        precondition(history.confirm(failure,face:tracked,now:800) == failure)
        precondition(history.confirm(.subtle,face:tracked,now:900) == .subtle)
        precondition(history.confirm(.subtle,face:tracked,now:1000) == .subtle)
    }
    try weak.withUnsafeBufferPointer { pixels in
        let surface = DepthSurface(width:120,height:120,stride:120,pixels:pixels)
        precondition(surface.evidence(tracked,videoWidth:120,videoHeight:120) == .subtle)
        var refined = tracked
        refined.originalEyeSpan = 9.9
        precondition(surface.evidence(refined,videoWidth:120,videoHeight:120) == .tooSmall)
        refined.originalEyeSpan = 13
        precondition(surface.evidence(refined,videoWidth:120,videoHeight:120) == .uncertain)
        refined.originalEyeSpan = 25.9
        precondition(settings.distance(refined,width:120) == "closer")
        refined.originalEyeSpan = 26
        precondition(settings.distance(refined,width:120) == nil)
        try bytes.withUnsafeBufferPointer { image in
            let rgb = RgbFrame(width:120,height:120,stride:480,pixels:image)
            var flow = TrialFlow(), scan = AttendanceScan(gallery:[samples])
            var result: LocalMatch?
            var extracts = 0
            for tick: Int64 in stride(from:0,through:800,by:100) {
                try flow.frame([tracked],rgb:rgb,surface:surface,now:tick) { _ in template }
                if result == nil {
                    result = try scan.frame([tracked],rgb:rgb,surface:surface,now:tick) { _ in
                        extracts += 1
                        return template
                    }
                }
                if tick < 200 { precondition(!flow.status.holding && extracts == 0) }
                if tick < 600 { precondition(result == nil) }
                if tick < 800 { precondition(flow.samples.isEmpty) }
            }
            precondition(result?.index == 0 && extracts == 3 && flow.samples.count == 1)
        }
    }
}
try distantDepthTest()
print("약한 정면 굴곡의 연속 확인, 프레임 재사용·인물 이동·시간 단절·평면 전환 시 초기화 통과")

// Old records can only opt in under their own original retention term.
let syncDay = start.addingTimeInterval(120)
let deviceID = UUID()
precondition(LocalReport(directory.people[0],now: syncDay) == nil)
mustFail { try directory.share(retained.id,with: deviceID,agreed: false,now: syncDay) }
mustFail { try directory.share(retained.id,with: deviceID,agreed: true,now: retained.expires) }
try directory.share(retained.id,with: deviceID,agreed: true,now: syncDay)
mustFail { try directory.share(retained.id,with: UUID(),agreed: true,now: syncDay) }
try directory.restore(at:syncDay)
let linkedPerson = directory.people[0]
let report = LocalReport(linkedPerson,now: syncDay)!
precondition(report.device == deviceID && report.entryCount == 1)
precondition(report.expires == Int64(retained.expires.timeIntervalSince1970))
precondition(LocalReport(linkedPerson,now: retained.expires) == nil)
let batch = report.batch(from: 0)
precondition((batch.payload["entries"] as? [[String:Any]])?.first?["method"] as? String == "face")
precondition(Set(batch.payload.keys) == ["id","name","affiliation","registered","agreed","expires","consent_version","entries"])
precondition(batch.count == 1)
let idText = report.id.uuidString.lowercased()
var checkpoint = LocalCheckpoint(device: deviceID)
checkpoint.offsets[report.id] = -1
let inFlight = try JSONEncoder().encode(checkpoint)
checkpoint = try JSONDecoder().decode(LocalCheckpoint.self,from: inFlight)
precondition(checkpoint.status([report],connected:false).pending == 2)
mustFail { _ = try checkpoint.acknowledge(["id":idText,"action":"stored","until":report.expires,"results":[]],id:report.id,count:1) }
mustFail { _ = try checkpoint.acknowledge(["id":"wrong","action":"stored","until":report.expires,"results":["attended"]],id:report.id,count:1) }
let handled = try checkpoint.acknowledge(["id":idText,"action":"stored","until":report.expires,"results":["already_attended"]],id:report.id,count:1)
precondition(handled && checkpoint.status([report],connected:true).pending == 0)
checkpoint.refreshed = syncDay
checkpoint.validUntil[report.id] = retained.expires
precondition(!checkpoint.status([report],connected:false).allows(linkedPerson,now: syncDay))
checkpoint.offlineSeconds = 86400
precondition(checkpoint.status([report],connected:false).allows(linkedPerson,now: syncDay.addingTimeInterval(3600)))
precondition(!checkpoint.status([report],connected:false).allows(linkedPerson,now: syncDay.addingTimeInterval(86400)))
precondition(!checkpoint.status([report],connected:false).allows(linkedPerson,now: syncDay.addingTimeInterval(-31)))
_ = try checkpoint.reconcile([],expected:[report.id])
precondition(!checkpoint.status([report],connected:true).allows(linkedPerson,now:syncDay))
let profile: [String:Any] = ["id":idText,"name":"수정한 이름","affiliation":"새 소속","active":true,"until":report.expires,"attended":report.registered]
mustFail { _ = try checkpoint.reconcile([profile,profile],expected:[report.id]) }
let changes = try checkpoint.reconcile([profile],expected:[report.id])
let foreign = try directory.apply(changes,from: UUID())
precondition(!foreign && directory.people[0].name == retained.name)
let synced = try directory.apply(changes,from: deviceID)
precondition(synced && directory.people[0].welcome == "환영합니다, 수정한 이름님 (새 소속)")
try directory.add(other,vectors:stranger,now:syncDay)
for day in 1...70 {
    try directory.confirm(retained.id,now:syncDay.addingTimeInterval(Double(day)*86400))
}
let later = syncDay.addingTimeInterval(71*86400)
let large = LocalReport(directory.people[0],now: later)!
precondition(large.batch(from: 1).count == 64 && large.batch(from: 65).count == 6)
_ = try directory.list(at:later)
try directory.removeLinked(to: deviceID)
let pruned = try directory.list(at:later)
precondition(pruned.count == 1 && pruned[0][0].similarity(unknown) == 1)
try directory.restore(at:later)
precondition(directory.people == [other] && disk.map[file] == nil)
checkpoint.retired(report.id)
precondition(checkpoint.offsets.isEmpty)
print("기기 전용 이전 명단 보호·연동 동의·서명 응답 결과 검사·분할 재전송·서버 수정·오프라인 만료·연동 사용자만 삭제 통과")

var timings = RecentScans()
precondition(RecentScans.percentile95(timings.completedMS) == nil)
for item in 1...21 {
    var diag = ScanTiming(started:1000)
    diag.observe(face:false,at:1050)
    diag.observe(face:true,at:1100)
    diag.observe(face:true,at:1150)
    precondition(diag.firstFrame == 1050 && diag.firstFace == 1100)
    diag.inference(Int64(item))
    diag.finished = 1000+Int64(item*100)
    diag.confirmed = true
    timings.append(diag)
}
precondition(timings.entries.count == 20 && timings.completedMS.first == 200)
precondition(RecentScans.percentile95(timings.completedMS) == 2000)
precondition(RecentScans.percentile95(timings.inferenceMS) == 20)
timings.append(ScanTiming(started:0,finished:900))
precondition(timings.completedMS.count == 19 && timings.entries.count == 20)
print("최근 20회 시간 측정·미완료 분리·P95·카메라와 감지 시점 보존 통과")
