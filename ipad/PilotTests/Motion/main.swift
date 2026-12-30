import Foundation
import CoreMedia
import CoreVideo

// Exercise the real capture state machine without a camera, member information
// or biometric inputs. These are deterministic acceptance/rejection conditions,
// not an estimate of recognition accuracy or resistance to presentation attacks.
let fixtureSize = 160
func sample(_ index: Int) throws -> Vector {
    var values = [Float](repeating:0,count:dim)
    values[index] = 1
    return try Vector(values)
}

let first = try sample(0)
let stranger = try sample(1)
let views = Array(repeating:first,count:5)
let unknown = Array(repeating:stranger,count:5)

func face(_ cue: RGBPresence.Cue? = nil, pitch: Double = 0,
          expression: Bool = true, shift: Double = 0, width: Double = 90) -> Face {
    let scale = width/90
    var marks = TrialAlignment().points.map {
        Point(x:80+shift+($0.x-56)*scale,y:80+($0.y-56)*scale)
    }
    let offset: Double = cue == .left ? 7.7 : (cue == .right ? -7.7 : 0)
    marks[2] = Point(x:marks[2].x+offset,y:marks[2].y+pitch*4.1)
    let eyes = cue == .blink ? 0.045 : 0.28
    return Face(center:Point(x:80+shift,y:80),width:width,yaw:offset*4,marks:marks,height:98*scale,
                pitch:pitch*12,expression:expression ? .init(smallerEye:eyes,largerEye:eyes+0.01,
                                                             innerLipGap:cue == .mouth ? 0.21 : 0.025,
                                                             bridge:Point(x:0.5+offset*0.014,y:0.27)) : nil)
}

struct MockFeed {
    var scan: RGBSession
    var now: Int64 = 0
    var calls = 0
    var checks = 0
    var score: Float = 0.98
    var crop: Float?
    var bystanders: [Face] = []
    var result: LocalMatch?
    var seed: UInt32 = 17
    let width, height, row: Int
    var texture: [UInt8]

    init(_ gallery: [[Vector]] = [views], enrolling: Bool = false,
         tablet: Bool = false, width: Int = fixtureSize, height: Int = fixtureSize, padding: Int = 0) {
        scan = RGBSession(enrolling:enrolling,gallery:gallery,tablet:tablet)
        crop = tablet ? 0.98 : nil
        self.width = width
        self.height = height
        row = width*4+padding
        texture = [UInt8](repeating:128,count:row*height)
    }

    mutating func show(_ f: Face = face(), after ms: Int64 = 90, same: Bool = false,
                       identity: Vector = first, count: Int = 1) throws {
        now += ms
        let dx = (width-fixtureSize)*3/5, dy = (height-fixtureSize)*2/5
        if !same {
            for y in dy..<(dy+fixtureSize) {
                let start = y*row+dx*4+1
                for i in stride(from:start,to:start+fixtureSize*4,by:4) {
                    seed = seed &* 1664525 &+ 1013904223
                    texture[i] = seed >> 31 == 0 ? 220 : 36
                }
            }
        }
        func placed(_ p: Point) -> Point { Point(x:p.x+Double(dx),y:p.y+Double(dy)) }
        let subject = Face(center:placed(f.center),width:f.width,yaw:f.yaw,marks:f.marks.map(placed),
                           height:f.height,pitch:f.pitch,confidence:f.confidence,
                           originalEyeSpan:f.originalEyeSpan,expression:f.expression)
        let second: ((Face,RgbFrame) throws -> Float)? = crop.map { value in { _,_ in value } }
        let response = try texture.withUnsafeBufferPointer { p in
            let image = RgbFrame(width:width,height:height,stride:row,pixels:p)
            var people = Array(repeating:subject,count:count)
            people.insert(contentsOf:bystanders,at:calls.isMultiple(of:2) ? 0 : people.count)
            return try scan.frame(people,rgb:image,now:now,assess:{ observed,_ in
                precondition(observed.width == subject.width)
                checks += 1
                return score
            },assessCrop:second) { pixels in
                precondition(pixels.count == pixelCount)
                calls += 1
                return identity
            }
        }
        if let response { precondition(result == nil); result = response }
    }

    mutating func prepare() throws {
        var percent = 0
        for _ in 0..<3 {
            try show()
            let next = scan.preparation!
            precondition(next.percent > percent && next.prompting == (scan.challenge != nil))
            percent = next.percent
        }
        precondition(scan.challenge?.cue != nil && scan.progress == 20 && scan.checkingPresence)
    }

    mutating func respond(at index: Int) throws {
        guard let next = scan.challenge?.cue else { fatalError("missing challenge") }
        try show(face(next),after:230)
        if next.isTurn {
            precondition(scan.challenge?.holdingTurn == true)
            for _ in 0..<8 where scan.challenge?.holdingTurn == true { try show(face(next)) }
            precondition(scan.challenge?.relief != nil)
        } else {
            try show(face(next))
        }
        precondition(scan.progress == 40+index*40)
        try show(after:200)
        try show()
        precondition(scan.progress == 60+index*40)
    }

    mutating func answer() throws {
        try prepare()
        for index in 0..<2 { try respond(at:index) }
        precondition(!scan.checkingPresence && result == nil && scan.samples.isEmpty)
        if scan.enrolling { precondition(scan.preparation?.prompting == false) }
        else { precondition(scan.preparation == nil) }
    }

    mutating func resume() throws {
        let saved = scan.guide
        precondition(scan.checkingPresence && scan.preparation?.resuming == true)
        for _ in 0..<3 where scan.challenge == nil { try show() }
        precondition(scan.challenge != nil && scan.guide == saved)
        for index in 0..<2 { try respond(at:index) }
        precondition(!scan.checkingPresence && result == nil && scan.samples.isEmpty)
        precondition(scan.guide.front >= saved.front && scan.guide.counts == saved.counts)
    }
}

// A stationary face with either lateral point just below the actual tip.
// The three-point crest and the six-point crest have different index layouts.
for angle in [-0.69,0,0.58] {
    func tilted(_ x: Double,_ y: Double) -> Point {
        Point(x:81+x*cos(angle)-y*sin(angle),y:62+x*sin(angle)+y*cos(angle))
    }
    let eyes = [tilted(-20,0),tilted(20,0)]
    let tip = tilted(0.2,27)
    let short = [tilted(0,0),tilted(0,12),tip]
    let line = short + [tilted(0,19),tilted(1,34),tilted(1,42)]
    for crest in [short,short+[line[3],tilted(-7,27.3),tilted(7,26.8)],
                  short+[line[3],tilted(-7,26.8),tilted(7,27.3)]] {
        let chosen = RGBPresence.ridge(crest:crest,midline:line,eyes:eyes)?.tip
        precondition(chosen?.x == tip.x && chosen?.y == tip.y)
        precondition(RGBPresence.ridge(crest:crest,midline:[],eyes:eyes) == nil)
        precondition(RGBPresence.ridge(crest:crest,midline:line,eyes:[]) == nil)
    }
}

// If the eyes, lips and nose agree but the mounted camera sees a longer
// nose-to-eye distance, acquire a real baseline. Never accept a side view.
func proportion(_ ratio: Double, dx: Double = 0, yaw: Double = 0, pitch: Double = 0) -> Face {
    let f = face()
    var marks = f.marks
    marks[2] = Point(x:80+dx,y:75.6+40.7*ratio)
    return Face(center:f.center,width:f.width,yaw:yaw,marks:marks,height:f.height,
                pitch:pitch,expression:f.expression)
}
for positive in [0.30,0.694] {
    var feed = MockFeed([],enrolling:true)
    for _ in 0..<5 { try feed.show(proportion(positive),after:33) }
    precondition(feed.scan.challenge != nil && feed.scan.checkingPresence && feed.scan.samples.isEmpty)
}
for rejected in [proportion(0.76),proportion(0.69,dx:6),proportion(0.69,yaw:20),
                 proportion(0.69,pitch:24),proportion(0.69,yaw:.nan),face(.blink),face(.mouth)] {
    var feed = MockFeed()
    for _ in 0..<5 { try feed.show(rejected) }
    precondition(feed.scan.challenge == nil && feed.scan.progress == 0)
    if let reason = RGBPresence.Reading(rejected)?.restHint {
        precondition(feed.scan.status.instruction == reason)
    }
}

// The transformed photograph has exactly the same normalized nose position.
let points = face().marks
let original = RGBPresence.projectedNose(points)!
for angle in -10...10 {
    let transformed = points.map { p -> Point in
        let w = 1+Double(angle)*0.00019*p.x+0.0009*p.y
        return Point(x:(p.x+0.04*p.y+8)/w,y:(p.y-0.02*p.x-2)/w)
    }
    guard let value = RGBPresence.projectedNose(transformed) else { fatalError("bad transform") }
    precondition(abs(value-original)<1e-8)
}
precondition(RGBPresence.projectedNose(Array(repeating:points[0],count:5)) == nil)

// A calibrated pinhole fixture. The plane, nose and bridge are rotated in
// 3D *before* projection. The estimator never sees the source depths.
func projected(_ angle: Double, distance: Double, roll: Double,
               tip: Double = 0.024, bridge: Double = 0.013, reported: Double? = nil) -> RGBPresence.Reading {
    let theta = angle * .pi/180
    func project(_ x: Double, _ y: Double, _ z: Double) -> Point {
        let u = x*cos(theta)+z*sin(theta)
        let scale = 1050/(distance+x*sin(theta)-z*cos(theta))
        return Point(x:405+angle+scale*(u*cos(roll)-y*sin(roll)),
                     y:520-angle+scale*(u*sin(roll)+y*cos(roll)))
    }
    let points = [project(-0.0315,-0.033,0),project(0.0315,-0.033,0),project(0,0,tip),
                  project(-0.025,0.036,0),project(0.025,0.036,0)]
    let ridge = RGBPresence.projectedFeature(points,landmark:project(0,-0.012,bridge))
    let face = Face(center:Point(x:405,y:520),width:145/distance,yaw:reported ?? angle,
                    marks:points,expression:.init(smallerEye:0.28,largerEye:0.29,innerLipGap:0.01,bridge:ridge))
    return RGBPresence.Reading(face)!
}
var pairs = 0
for distance in [0.30,0.50,1.0,1.5,2.0] {
    for roll in [-0.63,0.0,0.42] {
        let base = projected(0,distance:distance,roll:roll)
        for yaw in [-34.0,-26,-19,19,26,34] {
            let side: RGBPresence.Cue = yaw > 0 ? .left : .right
            let turned = projected(yaw,distance:distance+0.02,roll:roll+0.03)
            let estimate = RelativeDepth(front:base,turned:turned,side:side)!
            precondition(abs(estimate.tip-0.024/0.063) < 0.055)
            precondition(abs(estimate.bridge-0.013/0.063) < 0.05)
            for bad in [projected(yaw,distance:distance,roll:roll,tip:0,bridge:0),
                        projected(yaw,distance:distance,roll:roll,bridge:0),
                        projected(yaw,distance:distance,roll:roll,bridge:0.029),
                        projected(yaw,distance:distance,roll:roll,reported:0),
                        projected(yaw,distance:distance,roll:roll,reported:.nan)] {
                precondition(RelativeDepth(front:base,turned:bad,side:side) == nil)
            }
            precondition(RelativeDepth(front:base,turned:turned,side:yaw > 0 ? .right:.left) == nil)
            pairs += 1
        }
    }
}
print("Relative depth: \(pairs) projected pairs, \(pairs*6) negative controls")
let turn = face(.left)
let reflected = Face.recoveringLandmarks([],imageWidth:160) { [turn] }[0]
precondition(abs(turn.expression!.bridge!.x+reflected.expression!.bridge!.x-1) < 1e-8)
precondition(RelativeDepth(front:RGBPresence.Reading(face())!,
                           turned:RGBPresence.Reading(reflected)!,side:.right) != nil)
precondition(RGBSession.foreground([face(),face()]) == nil)
precondition(RGBSession.foreground([face(shift:89,width:52),face()]) == 1)
precondition(RGBSession.foreground([face(),face(shift:22,width:34)]) == nil)
precondition(RGBSession.foreground([face(shift:100,width:71),face()]) == 1)
precondition(RGBSession.foreground([face(shift:100,width:85),face()]) == nil)
var conflict = face(shift:105,width:60)
conflict.originalEyeSpan = 36
precondition(RGBSession.foreground([face(),conflict]) == nil)
var missingAngles = face()
missingAngles.yaw = .nan
missingAngles.pitch = nil
let far = face(shift:105,width:55)
let recovered = RGBSession.addingAngles(to:[far,missingAngles],from:[face(.left),far])
precondition(recovered.count == 2 && recovered[1].yaw == face(.left).yaw && recovered[0].yaw == far.yaw)
let extraVisitor = RGBSession.addingAngles(to:[far,missingAngles],from:[face(.left),far,face(shift:-120)])
precondition(extraVisitor.count == 3 && RGBSession.foreground(extraVisitor) == nil)
let confused = RGBSession.addingAngles(to:[far,missingAngles],from:[face(.left),face(.right)])
precondition(!confused[1].yaw.isFinite && RGBSession.foreground(confused) == nil)
for (gallery,state) in [([views],FaceBox.State.verified),([unknown],.rejected)] {
    var group = MockFeed(gallery,width:480,height:320)
    group.bystanders = [face(shift:-15,width:56),face(shift:310,width:64)]
    try group.answer()
    try group.show(after:190)
    try group.show(after:190)
    precondition(group.scan.boxes.count == 3 && group.result != nil)
    for box in group.scan.boxes {
        precondition(box.state == (box.rect.width == 90 ? state : .detected))
    }
}

var frozen = MockFeed()
try frozen.show()
for _ in 0..<5 { try frozen.show(same:true) }
precondition(frozen.calls == 1 && frozen.checks == 1 && frozen.scan.challenge == nil)
var hidden = MockFeed()
for _ in 0..<9 { try hidden.show(face(expression:false)) }
precondition(hidden.scan.challenge == nil)
var still = MockFeed([],enrolling:true)
for _ in 0..<80 { try still.show() }
precondition(still.scan.checkingPresence && still.scan.samples.isEmpty && still.scan.guide.front == 0)

var wrong = MockFeed()
try wrong.prepare()
let unexpected: RGBPresence.Cue = wrong.scan.challenge!.cue!.isTurn ? .mouth : .right
try wrong.show(face(unexpected),after:230)
precondition(wrong.scan.challenge == nil)
var early = MockFeed()
try early.prepare()
try early.show(face(early.scan.challenge!.cue),after:90)
precondition(early.scan.challenge == nil)
// Even with a perfect identity, correct gesture and strong passive score, a
// recording that returns immediately cannot satisfy the unpredictable cue.
for enroll in [true,false] {
    for beforePrompt in [true,false] {
        var video = MockFeed(enroll ? []:[views],enrolling:enroll)
        try video.prepare()
        if !video.scan.challenge!.cue!.isTurn { try video.respond(at:0) }
        let side = video.scan.challenge!.cue!
        try video.show(face(side),after:240)
        if !beforePrompt {
            for _ in 0..<8 where video.scan.challenge?.holdingTurn == true { try video.show(face(side)) }
            precondition(video.scan.challenge?.relief != nil)
        }
        try video.show(after:60)
        precondition(video.scan.challenge == nil && video.result == nil && video.scan.samples.isEmpty)
    }
    for bad: Float in [0.03,0.369,0.57,Float.nan,Float.infinity,-1,1.1] {
        var screen = MockFeed(enroll ? []:[views],enrolling:enroll)
        screen.score = bad
        do {
            try screen.answer()
            fatalError("untrusted presentation accepted")
        } catch let issue as Retry {
            precondition(issue.reason == ((0...1).contains(bad) ? "presentation" : "model"))
            precondition(screen.result == nil && screen.scan.samples.isEmpty && screen.scan.guide.front == 0)
        }
    }
    // Lots of strong scores before and after a turn cannot replace the
    // observations at the actual depth measurements.
    var cut = MockFeed(enroll ? []:[views],enrolling:enroll)
    try cut.prepare()
    do {
        for index in 0..<2 {
            guard let cue = cut.scan.challenge?.cue else { fatalError("missing challenge") }
            if !cue.isTurn { try cut.respond(at:index); continue }
            try cut.show(face(cue),after:240)
            cut.score = 0.52
            for _ in 0..<8 where cut.scan.challenge?.holdingTurn == true { try cut.show(face(cue)) }
            cut.score = 0.98
            try cut.show(after:180)
            try cut.show()
        }
        fatalError("unverified turn accepted")
    } catch let issue as Retry {
        precondition(issue.reason == "presentation" && cut.result == nil && cut.scan.samples.isEmpty)
    }
    var replaced = MockFeed(enroll ? []:[views],enrolling:enroll)
    try replaced.answer()
    replaced.score = 0.02
    do {
        for _ in 0..<3 { try replaced.show(after:190) }
        fatalError("presentation changed after challenge")
    } catch let issue as Retry {
        precondition(issue.reason == "presentation" && replaced.result == nil && replaced.scan.samples.isEmpty)
    }
}
var time = MockFeed()
try time.prepare()
try time.show(after:0)
precondition(time.scan.challenge == nil)
var crowd = MockFeed()
try crowd.prepare()
try crowd.show(count:2)
precondition(crowd.scan.challenge == nil)
var moved = MockFeed()
try moved.prepare()
try moved.show(face(shift:31))
precondition(moved.scan.challenge == nil)
var switched = MockFeed()
try switched.answer()
try switched.show(after:190,identity:stranger)
precondition(switched.scan.checkingPresence && switched.result == nil)
var expired = MockFeed()
try expired.answer()
try expired.show(after:600)
precondition(expired.scan.checkingPresence && expired.result == nil)

for (gallery,reason) in [([views],LocalMatch.Reason.match),([unknown],.unknown),([views,views],.ambiguous)] {
    var check = MockFeed(gallery)
    try check.answer()
    try check.show(after:190)
    precondition(check.result == nil)
    try check.show(after:190)
    precondition(check.result?.reason == reason && check.result?.index == (reason == .match ? 0 : nil))
    try check.show(after:190)
}

var enrollment = MockFeed([],enrolling:true)
try enrollment.answer()
precondition(enrollment.scan.guide.front == 1 && enrollment.scan.preparation?.percent == 86)
for f in [face(),face(.right),face(pitch:-1),face(.left),face(pitch:1)] {
    for _ in 0..<3 { try enrollment.show(f,after:175) }
}
precondition(enrollment.scan.samples.count == 5 && enrollment.scan.status.step == .registered)

// A short blink does not clear accepted front readings. No liveness credit
// or new view is earned by a missing frame, a bystander or an old approval.
var blink = MockFeed([],enrolling:true)
try blink.show()
let beforeBlink = blink.scan.preparation
try blink.show(face(.blink))
precondition(blink.scan.preparation == beforeBlink && blink.scan.challenge == nil)
try blink.show()
try blink.show()
precondition(blink.scan.challenge != nil)

var interrupted = MockFeed([],enrolling:true)
try interrupted.answer()
try interrupted.show(count:2)
precondition(interrupted.scan.preparation?.percent == 86 && interrupted.scan.guide.front == 1)
try interrupted.resume()
for _ in 0..<3 { try interrupted.show(after:175) }
precondition(interrupted.scan.guide.ready)
for (index,pose) in [face(.right),face(pitch:-1),face(.left),face(pitch:1)].enumerated() {
    try interrupted.show(pose,after:175)
    let saved = interrupted.scan.guide.counts
    let accepted = interrupted.scan.status.percent
    switch index {
    case 0:
        try interrupted.show(after:650,count:0)
    case 1:
        interrupted.scan.cameraRotated()
    case 2:
        for _ in 0..<4 { try interrupted.show(after:175,identity:stranger) }
        precondition(interrupted.scan.challenge == nil)
    default:
        // Keep the foreground continuously visible past the live proof lifetime.
        for _ in 0..<60 where !interrupted.scan.checkingPresence { try interrupted.show(after:390) }
    }
    precondition(interrupted.scan.status.percent == accepted && interrupted.scan.guide.counts == saved)
    precondition(interrupted.scan.samples.isEmpty && interrupted.scan.checkingPresence)
    try interrupted.resume()
    for _ in 0..<3 { try interrupted.show(pose,after:175) }
}
precondition(interrupted.scan.samples.count == 5 && interrupted.scan.status.step == .registered)
interrupted.scan.reset()
precondition(interrupted.scan.samples.isEmpty && interrupted.scan.guide == RotationGuide())
precondition(interrupted.scan.preparation?.percent == 0 && interrupted.scan.checkingPresence)

var swapped = MockFeed([],enrolling:true)
try swapped.answer()
try swapped.show(after:190)
try swapped.show(after:190)
try swapped.show(face(.left),after:190)
let acceptedBeforeSwap = swapped.scan.guide.counts
try swapped.show(count:2)
for _ in 0..<10 { try swapped.show(identity:stranger) }
precondition(swapped.scan.challenge == nil && swapped.scan.samples.isEmpty)
precondition(swapped.scan.guide.counts == acceptedBeforeSwap)
swapped.score = 0.01
do {
    try swapped.resume()
    fatalError("stale PAD evidence survived interruption")
} catch let issue as Retry {
    precondition(issue.reason == "presentation" && swapped.scan.samples.isEmpty)
}
var duplicate = MockFeed([views],enrolling:true)
do {
    try duplicate.answer()
    precondition(duplicate.scan.guide.front == 0 && duplicate.scan.preparation?.percent == 80)
    for _ in 0..<8 { try duplicate.show(after:190) }
    fatalError("duplicate was not detected")
} catch let rejection as Retry {
    precondition(rejection.reason == "enrolled" && duplicate.scan.samples.isEmpty)
}
print("RGB challenge, time, foreground, enrollment, duplicate and identity checks passed")

// Use the same geometry and model stubs at real row strides and frame times.
// Keep the face off-centre so a mistaken stride or axis changes its crop.
let thirty = CMTime(value:1,timescale:30)
let fractional = CMTime(value:1001,timescale:30000)
let sixty = CMTime(value:1,timescale:60)
let entries: [(Int,Int,CMTime,Int)] = [
    (1920,1080,thirty,1),(1080,1920,fractional,1),(1920,1080,sixty,2),
    (1080,1920,thirty,3),(2592,1944,thirty,1),(1944,2592,thirty,2),
    (2560,1920,thirty,1),(1920,2560,CMTime(value:1,timescale:25),1),
    (720,1280,CMTime(value:1,timescale:24),1),(1280,720,thirty,1)
]
let formats = entries.map { RGBStream(width:$0.0,height:$0.1,period:$0.2)! }
precondition(formats[0].preferred(over:formats[2],conserving:true))
precondition(formats[0].preferred(over:formats[8],conserving:true))
var pacer = RGBFramePacer()
pacer.observe(milliseconds:120,faces:1)
precondition(pacer.gap(automatic:false,conserving:false) == 30)
for _ in 0..<10 { pacer.observe(milliseconds:52,faces:1) }
precondition(pacer.limited && (65...78).contains(pacer.gap(automatic:false,conserving:false)))
for _ in 0..<14 { pacer.observe(milliseconds:12,faces:1) }
precondition(!pacer.limited && pacer.gap(automatic:false,conserving:false) == 30)
precondition(pacer.gap(automatic:false,conserving:true) == 48)
for _ in 0..<3 { pacer.observe(milliseconds:10,faces:0) }
precondition(pacer.gap(automatic:false,conserving:false) == 120)
precondition(pacer.gap(automatic:true,conserving:false) == 180)
pacer.observe(milliseconds:15,faces:2)
precondition(pacer.gap(automatic:true,conserving:false) == 30)
precondition(formats[0].preferred(over:formats[4]) && formats[2].preferred(over:formats[0]))
precondition(formats[4].preferred(over:formats[8]) && formats[0].preferred(over:formats[1]))
for bad in [(640,480,thirty),(3840,2160,thirty),(1920,1080,CMTime.invalid),
            (1920,1080,CMTime.zero),(1920,1080,CMTime(value:1,timescale:15))] {
    precondition(RGBStream(width:bad.0,height:bad.1,period:bad.2) == nil)
}
for type in [kCVPixelFormatType_32BGRA,kCVPixelFormatType_32ARGB,kCVPixelFormatType_420YpCbCr8BiPlanarFullRange] {
    var buffer: CVPixelBuffer?
    precondition(CVPixelBufferCreate(nil,1080,1920,type,nil,&buffer) == kCVReturnSuccess)
    let delivered = RGBStream.deliveredSize(buffer!)
    precondition(type == kCVPixelFormatType_32BGRA ? delivered == CGSize(width:1080,height:1920) : delivered == nil)
}

func session(_ width: Int,_ height: Int,_ period: CMTime,_ skip: Int,
             gallery: [[Vector]], enrolling: Bool) throws -> MockFeed {
    var feed = MockFeed(gallery,enrolling:enrolling,width:width,height:height,padding:64)
    var frame = 0
    func tick(_ f: Face) throws {
        frame += skip
        let t = CMTimeMultiply(period,multiplier:Int32(frame))
        let stamp = CMTimeConvertScale(t,timescale:1000,method:.roundTowardZero).value
        try feed.show(f,after:stamp-feed.now)
    }
    func hold(_ f: Face, _ duration: Int64) throws {
        let until = feed.now+duration
        while feed.now < until { try tick(f) }
    }
    try hold(face(),420)
    for _ in 0..<2 {
        guard let cue = feed.scan.challenge?.cue else { fatalError("no prompt at \(width)×\(height)") }
        try hold(face(cue),cue.isTurn ? 820 : 280)
        try hold(face(),340)
    }
    precondition(!feed.scan.checkingPresence)
    try hold(face(),360)
    if enrolling {
        for f in [face(.left),face(pitch:-1),face(.right),face(pitch:1)] { try hold(f,510) }
        precondition(feed.scan.status.step == .registered && feed.scan.samples.count == 5)
    }
    return feed
}
for (w,h,period,skip) in entries {
    let accepted = try session(w,h,period,skip,gallery:[],enrolling:true).scan.samples
    let match = try session(w,h,period,skip,gallery:[accepted],enrolling:false).result
    let other = try session(w,h,period,skip,gallery:[unknown],enrolling:false).result
    precondition(match?.reason == .match && match?.index == 0 && other?.reason == .unknown && other?.index == nil)
}
print("RGB frame layout and cadence: \(entries.count) cases each for enrollment, matching and unknown rejection")
for (hz,work) in [(24,65),(25,40),(30,74),(60,54)] {
    var pacer = RGBFramePacer()
    for _ in 0..<16 { pacer.observe(milliseconds:Int64(work),faces:1) }
    let period = CMTime(value:1,timescale:Int32(hz))
    let gap = pacer.gap(automatic:false,conserving:false)
    let skip = Int(ceil(Double(gap)/1000/period.seconds))
    let accepted = try session(1920,1080,period,skip,gallery:[],enrolling:true).scan.samples
    let ok = try session(1920,1080,period,skip,gallery:[accepted],enrolling:false)
    let unknown = try session(1920,1080,period,skip,gallery:[unknown],enrolling:false)
    precondition(accepted.count == 5 && ok.result?.reason == .match && unknown.result?.reason == .unknown)
    print("Simulated frame budget",hz,"Hz",work,"ms, accepted every",skip,"frames")
}

// iPad RGB. The two isolated scores are inputs, not a measured PAD accuracy.
for roster in [[views],[unknown],[views,views]] {
    var tab = MockFeed(roster,tablet:true)
    try tab.show()
    try tab.show(after:190,same:true)
    try tab.show(after:190)
    precondition(tab.result == nil && tab.scan.challenge == nil)
    try tab.show(after:190)
    precondition(tab.result != nil && (tab.result?.index != nil) == (roster.count == 1 && roster[0][0].similarity(first) > 0.99))
}
for weakCrop in [true,false] {
    var tab = MockFeed(tablet:true)
    if weakCrop { tab.crop = 0.2 } else { tab.score = 0.2 }
    do {
        for _ in 0..<3 { try tab.show(after:190) }
        fatalError("one model alone must not approve")
    } catch let failure as Retry { precondition(failure.reason == "presentation") }
    precondition(tab.result == nil)
}
var unavailable = MockFeed(tablet:true)
unavailable.crop = nil
do { try unavailable.show(); fatalError("missing second model") }
catch let failure as Retry { precondition(failure.reason == "model") }
var tabSwitched = MockFeed(tablet:true)
try tabSwitched.show()
try tabSwitched.show(after:190)
try tabSwitched.show(after:190,identity:stranger)
precondition(tabSwitched.result == nil && tabSwitched.scan.preparation?.percent == 0)
try tabSwitched.show(after:190)
try tabSwitched.show(after:190)
try tabSwitched.show(after:190,count:2)
precondition(tabSwitched.result == nil && tabSwitched.scan.preparation?.percent == 0)
try tabSwitched.show()
try tabSwitched.show(after:190)
try tabSwitched.show(after:600)
precondition(tabSwitched.result == nil && tabSwitched.scan.preparation?.percent == 33)
var tabletEnroll = MockFeed([],enrolling:true,tablet:true)
try tabletEnroll.prepare()
guard let direction = tabletEnroll.scan.challenge?.cue, direction.isTurn else { fatalError("turn required") }
tabletEnroll.crop = 0.69
try tabletEnroll.show(face(direction),after:230)
for _ in 0..<8 where tabletEnroll.scan.challenge?.holdingTurn == true { try tabletEnroll.show(face(direction)) }
precondition(tabletEnroll.scan.samples.isEmpty)
tabletEnroll.crop = 0.98
try tabletEnroll.show(after:200)
try tabletEnroll.show()
precondition(!tabletEnroll.scan.checkingPresence)
for _ in 0..<3 { try tabletEnroll.show(after:175) }
precondition(tabletEnroll.scan.guide.ready)
for pose in [face(.left),face(pitch:1),face(.right),face(pitch:-1)] {
    for _ in 0..<3 { try tabletEnroll.show(pose,after:175) }
}
precondition(tabletEnroll.scan.samples.count == 5)
print("iPad RGB dual PAD state and five-view enrollment passed")
