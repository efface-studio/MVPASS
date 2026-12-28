import Foundation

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
    var marks = TrialAlignment().points.map { Point(x:$0.x+24+shift,y:$0.y+24) }
    let offset: Double = cue == .left ? 7.7 : (cue == .right ? -7.7 : 0)
    marks[2] = Point(x:marks[2].x+offset,y:marks[2].y+pitch*4.1)
    let eyes = cue == .blink ? 0.045 : 0.28
    return Face(center:Point(x:80+shift,y:80),width:width,yaw:offset*4,marks:marks,height:98,
                pitch:pitch*12,expression:expression ? .init(smallerEye:eyes,largerEye:eyes+0.01,
                                                             innerLipGap:cue == .mouth ? 0.21 : 0.025) : nil)
}

struct MockFeed {
    var scan: RGBSession
    var now: Int64 = 0
    var calls = 0
    var result: LocalMatch?
    var seed: UInt32 = 17
    var texture = [UInt8](repeating:128,count:fixtureSize*fixtureSize*4)

    init(_ gallery: [[Vector]] = [views], enrolling: Bool = false) {
        scan = RGBSession(enrolling:enrolling,gallery:gallery)
    }

    mutating func show(_ f: Face = face(), after ms: Int64 = 90, same: Bool = false,
                       identity: Vector = first, count: Int = 1) throws {
        now += ms
        if !same {
            for i in stride(from:1,to:texture.count,by:4) {
                seed = seed &* 1664525 &+ 1013904223
                texture[i] = seed >> 31 == 0 ? 220 : 36
            }
        }
        let response = try texture.withUnsafeBufferPointer { p in
            let image = RgbFrame(width:fixtureSize,height:fixtureSize,stride:fixtureSize*4,pixels:p)
            return try scan.frame(Array(repeating:f,count:count),rgb:image,now:now) { pixels in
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

    mutating func answer() throws {
        try prepare()
        for index in 0..<2 {
            guard let next = scan.challenge?.cue else { fatalError("missing challenge") }
            try show(face(next),after:230)
            try show(face(next))
            precondition(scan.progress == 40+index*40)
            try show()
            try show()
            precondition(scan.progress == 60+index*40)
        }
        precondition(!scan.checkingPresence && result == nil && scan.samples.isEmpty)
        if scan.enrolling { precondition(scan.preparation?.prompting == false) }
        else { precondition(scan.preparation == nil) }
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
        let chosen = RGBPresence.noseTip(crest:crest,midline:line,eyes:eyes)
        precondition(chosen?.x == tip.x && chosen?.y == tip.y)
        precondition(RGBPresence.noseTip(crest:crest,midline:[],eyes:eyes) == nil)
        precondition(RGBPresence.noseTip(crest:crest,midline:line,eyes:[]) == nil)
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
precondition(RGBSession.foreground([face(),face()]) == nil)
precondition(RGBSession.foreground([face(shift:89,width:52),face()]) == 1)
precondition(RGBSession.foreground([face(),face(shift:22,width:34)]) == nil)

var frozen = MockFeed()
try frozen.show()
for _ in 0..<5 { try frozen.show(same:true) }
precondition(frozen.calls == 1 && frozen.scan.challenge == nil)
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
