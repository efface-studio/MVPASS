import Foundation

let dim = 128
let side = 112
let pixelCount = side * side * 3

struct Retry: Error {
    let reason: String
    init(_ reason: String) { self.reason = reason }
}

struct Vector {
    private let values: [Float]
    init(_ v: [Float]) throws {
        guard v.count == dim else { throw Retry("vector") }
        let norm = sqrt(v.reduce(0.0) { $0 + Double($1) * Double($1) })
        guard norm.isFinite, norm > 0 else { throw Retry("vector") }
        values = v.map { Float(Double($0) / norm) }
    }

    init(encoded: String) throws {
        guard let data = Data(base64Encoded: encoded), data.count == dim * 4 else { throw Retry("vector") }
        let v = data.withUnsafeBytes { raw in
            (0..<dim).map { i in
                Float(bitPattern: UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: i*4, as: UInt32.self)))
            }
        }
        try self.init(v)
    }

    var encoded: String {
        values.map { $0.bitPattern.littleEndian }.withUnsafeBytes { Data($0).base64EncodedString() }
    }

    func similarity(_ other: Vector) -> Double {
        var dot = 0.0
        for i in values.indices { dot += Double(values[i]) * Double(other.values[i]) }
        return max(-1, min(1, dot))
    }
}

struct Person {
    let id: String
    let start, end: Int64
    let vectors: [Vector]
}

struct Match {
    let reason: String
    var person: Person?
    var best: Double?
    var next: Double?
}

struct Point: Codable { let x, y: Double }
enum HeadTurn: String { case left, right, up, down }

struct Face {
    let center: Point
    let width: Double
    var yaw: Double
    let marks: [Point]
    var height: Double? = nil
    var pitch: Double? = nil

    // Recover only missing or geometrically unusable landmarks. A second
    // view of the same pixels must agree in both location and direction.
    static func recoveringLandmarks(_ direct: [Face], imageWidth: Int,
                                    retryGeometry: (Face,Int) -> Bool = { _,_ in false },
                                    mirrored: () throws -> [Face]) rethrows -> [Face] {
        guard direct.count <= 1 else { return direct }
        if let first = direct.first, first.noseOffset != nil, !retryGeometry(first,imageWidth) { return direct }
        let retry = try mirrored()
        guard retry.count == 1, let face = retry.first else { return retry.isEmpty ? direct : retry }
        guard face.noseOffset != nil else { return direct.isEmpty ? retry : direct }
        // Vision points use normalized image edges, not zero-based pixel
        // indices. Restore eye and mouth order before sampling the raw depth.
        func restore(_ point: Point) -> Point {
            Point(x: Double(imageWidth)-point.x, y: point.y)
        }
        let recovered = Face(center: restore(face.center), width: face.width, yaw: -face.yaw,
                             marks: [1,0,2,4,3].map { restore(face.marks[$0]) }, height: face.height, pitch: face.pitch)
        if let first = direct.first {
            let distance = hypot(first.center.x-recovered.center.x,first.center.y-recovered.center.y)
            let scale = min(first.width,recovered.width)
            guard distance <= scale*0.45 else { return [first,recovered] }
            if let original = first.noseOffset {
                guard let offset = recovered.noseOffset, distance <= scale*0.15,
                      abs(first.width-recovered.width) <= scale*0.20, abs(offset-original) <= 0.12,
                      original*offset >= 0, let height = first.height, let other = recovered.height,
                      abs(height-other) <= min(height,other)*0.2 else { return direct }
            }
        }
        return [recovered]
    }

    // The two eyes are sorted by raw image x. This projection is independent
    // of face scale and roll. The preview mirror never enters the calculation.
    var noseOffset: Double? {
        guard marks.count == 5 else { return nil }
        let a = marks[0], b = marks[1], nose = marks[2]
        let dx = b.x-a.x, dy = b.y-a.y
        let norm = dx*dx + dy*dy
        guard dx > 0, norm > 1, norm.isFinite else { return nil }
        let value = ((nose.x-a.x)*dx + (nose.y-a.y)*dy)/norm - 0.5
        return value.isFinite ? value : nil
    }
}

protocol AlignmentRules {
    func distance(_ face: Face, width: Int) -> String?
    var maxOffset: Double { get }
    var minLuma: Double { get }
    var maxLuma: Double { get }
    var minSharpness: Double { get }
    var maxResidual: Double { get }
    var points: [Point] { get }
}

struct Profile: Codable, AlignmentRules {
    let version, embeddingHash, padHash: String
    let similarity, margin, padMin, consistency: Double
    let frames: Int
    let minSpanMs, maxGapMs: Int64
    let maxDrift, minFace, maxFace, maxOffset, minLuma, maxLuma, minSharpness, maxResidual: Double
    let frontYaw, sideYaw: Double
    let maxPeople: Int
    let points: [Point]

    // Production profiles keep their signed relative bounds, regardless of camera resolution.
    func distance(_ face: Face, width: Int) -> String? {
        let size = face.width / Double(width)
        guard size.isFinite, size >= minFace else { return "closer" }
        guard size <= maxFace else { return "farther" }
        return nil
    }

    func validate() throws {
        guard (-1...1).contains(similarity), margin > 0, margin <= 2, padMin > 0, padMin <= 1,
              (-1...1).contains(consistency), (2...12).contains(frames), minSpanMs > 0,
              (1...3000).contains(maxGapMs), minSpanMs <= Int64(frames-1) * maxGapMs,
              maxDrift > 0, maxDrift <= 1, minFace > 0, minFace < maxFace, maxFace <= 1,
              maxOffset > 0, maxOffset <= 0.5, minLuma >= 0, minLuma < maxLuma, maxLuma <= 255,
              minSharpness > 0, maxResidual > 0, frontYaw >= 0, frontYaw < sideYaw, sideYaw < 90,
              maxPeople > 0, points.count == 5,
              points.allSatisfy({ (0...111).contains($0.x) && (0...111).contains($0.y) })
        else { throw Retry("profile") }
    }
}

struct Gallery {
    let workplace: String
    let profile: Profile
    private let people: [Person]

    init(workplace: String, profile: Profile, people: [Person]) throws {
        try profile.validate()
        guard !workplace.isEmpty, people.count <= profile.maxPeople,
              Set(people.map { $0.id }).count == people.count,
              people.allSatisfy({ !$0.id.isEmpty && $0.start < $0.end && $0.vectors.count == 3 })
        else { throw Retry("roster") }
        self.workplace = workplace
        self.profile = profile
        self.people = people
    }

    func identify(_ probe: Vector, now: Int64) -> Match {
        var best = -Double.infinity
        var second = best
        var winner: Person?
        for person in people {
            var score = -Double.infinity
            for v in person.vectors { score = max(score, v.similarity(probe)) }
            if score > best {
                second = best
                best = score
                winner = person
            } else if score > second { second = score }
        }
        guard let winner, best >= profile.similarity else { return Match(reason: "unknown") }
        guard best-second >= profile.margin else { return Match(reason: "ambiguous") }
        guard now >= winner.start, now < winner.end else { return Match(reason: "forbidden") }
        return Match(reason: "candidate", person: winner, best: best, next: second.isFinite ? second : nil)
    }
}

// The BGRA storage is borrowed from a locked, upright and unmirrored camera buffer.
struct RgbFrame {
    let width, height, stride: Int
    let pixels: UnsafeBufferPointer<UInt8>

    private func sample(_ x: Double, _ y: Double, _ channel: Int) -> Double {
        let u = Int(x), v = Int(y), dx = x-Double(u), dy = y-Double(v)
        let i = v*stride + u*4 + channel
        let top = (1-dx)*Double(pixels[i]) + dx*Double(pixels[i+4])
        let bottom = (1-dx)*Double(pixels[i+stride]) + dx*Double(pixels[i+stride+4])
        return (1-dy)*top + dy*bottom
    }

    // OpenCV's SFace affine crop uses a zero RGB border. Only fractional
    // edge samples need the weighted contribution of an in-frame pixel.
    private func bordered(_ x: Double, _ y: Double, _ channel: Int) -> Double {
        guard x > -1, y > -1, x < Double(width), y < Double(height) else { return 0 }
        let ix = Int(floor(x)), iy = Int(floor(y))
        let dx = x-Double(ix), dy = y-Double(iy)
        func value(_ i: Int, _ j: Int) -> Double {
            guard i >= 0, j >= 0, i < width, j < height else { return 0 }
            return Double(pixels[j*stride+i*4+channel])
        }
        let top = (1-dx)*value(ix,iy) + dx*value(ix+1,iy)
        let bottom = (1-dx)*value(ix,iy+1) + dx*value(ix+1,iy+1)
        return (1-dy)*top + dy*bottom
    }

    enum Border { case reject, sfaceContext }

    // Fit the same five-point transform for geometry validation and sampling.
    // This step has no access to pixels, recognition scores or depth.
    static func transform(_ face: Face, _ p: some AlignmentRules) throws
        -> (Double, Double, Double, Double) {
        guard p.points.count == 5, face.marks.count == 5, face.width > 0 else { throw Retry("landmarks") }
        func center(_ points: [Point]) -> Point {
            Point(x: points.reduce(0) { $0+$1.x }/5, y: points.reduce(0) { $0+$1.y }/5)
        }
        let src = center(face.marks), dst = center(p.points)
        var scale = 0.0, dot = 0.0, cross = 0.0
        for i in p.points.indices {
            let x = p.points[i].x - dst.x, y = p.points[i].y - dst.y
            let u = face.marks[i].x - src.x, v = face.marks[i].y - src.y
            scale += x*x+y*y
            dot += x*u+y*v
            cross += x*v-y*u
        }
        let a = dot/scale, b = cross/scale
        guard a.isFinite, b.isFinite, a > 0 else { throw Retry("landmarks") }
        let tx = src.x-a*dst.x+b*dst.y, ty = src.y-b*dst.x-a*dst.y
        for i in p.points.indices {
            let point = p.points[i], mark = face.marks[i]
            let du = a*point.x-b*point.y+tx-mark.x
            let dv = b*point.x+a*point.y+ty-mark.y
            guard hypot(du,dv)/face.width <= p.maxResidual else { throw Retry("landmarks") }
        }
        return (a,b,tx,ty)
    }

    func align(_ face: Face, _ p: some AlignmentRules, border: Border = .reject) throws -> [Float] {
        guard p.points.count == 5 else { throw Retry("profile") }
        guard width > 1, height > 1, stride >= width*4, pixels.count >= stride*height else { throw Retry("camera") }
        if let reason = p.distance(face,width:width) { throw Retry(reason) }
        guard abs(face.center.x/Double(width)-0.5) <= p.maxOffset,
              abs(face.center.y/Double(height)-0.5) <= p.maxOffset else { throw Retry("center") }
        guard face.yaw.isFinite, face.marks.count == 5 else { throw Retry("landmarks") }
        let (a,b,tx,ty) = try Self.transform(face,p)
        // A similarity transform is affine: checking all four corners is
        // sufficient to prove the whole rectangle can be sampled bilinearly.
        let last = Double(side-1)
        func visible(_ x0: Double,_ x1: Double,_ y0: Double,_ y1: Double) -> Bool {
            for y in [y0,y1] {
                for x in [x0,x1] {
                    let u = a*x-b*y+tx, v = b*x+a*y+ty
                    guard u >= 0, v >= 0, u < Double(width-1), v < Double(height-1) else { return false }
                }
            }
            return true
        }
        let full = visible(0,last,0,last)
        if border == .sfaceContext, let h = face.height {
            guard h.isFinite, h > 0,
                  face.center.x-face.width/2 >= 0, face.center.x+face.width/2 <= Double(width),
                  face.center.y-h/2 >= 0, face.center.y+h/2 <= Double(height),
                  face.marks.allSatisfy({ $0.x >= 0 && $0.x < Double(width-1) &&
                      $0.y >= 0 && $0.y < Double(height-1) }) else { throw Retry("center") }
        }
        if !full {
            // Keep the signed cross-platform profile strict. The local SFace
            // path can fill peripheral context only if the observed face box,
            // all actual landmarks and the central crop have full coverage.
            guard border == .sfaceContext, face.height != nil else { throw Retry("center") }
            let inset = floor((p.points[1].x-p.points[0].x)/2)
            let bottom = max(last-inset,max(p.points[3].y,p.points[4].y)+inset)
            guard inset > 0, inset < last/2, bottom <= last,
                  visible(inset,last-inset,inset,bottom) else {
                let coreWidth = abs(a)*(last-2*inset) + abs(b)*(bottom-inset)
                throw Retry(coreWidth >= Double(width-1) ? "farther" : "center")
            }
        }
        var output = [Float](repeating: 0, count: pixelCount)
        var gray = [Double](repeating: -1, count: side*side)
        var total = 0.0, observed = 0
        for y in 0..<side {
            for x in 0..<side {
                let u = a*Double(x)-b*Double(y)+tx, v = b*Double(x)+a*Double(y)+ty
                let index = y*side+x
                if !full && (u < 0 || v < 0 || u >= Double(width-1) || v >= Double(height-1)) {
                    for channel in 0..<3 {
                        output[index*3+channel] = Float(bordered(u,v,2-channel)/127.5-1)
                    }
                    continue
                }
                let r = sample(u,v,2), g = sample(u,v,1), blue = sample(u,v,0)
                output[index*3] = Float(r/127.5-1)
                output[index*3+1] = Float(g/127.5-1)
                output[index*3+2] = Float(blue/127.5-1)
                gray[index] = 0.299*r + 0.587*g + 0.114*blue
                total += gray[index]
                observed += 1
            }
        }
        guard observed > 0 else { throw Retry("center") }
        let mean = total/Double(observed)
        guard (p.minLuma...p.maxLuma).contains(mean) else { throw Retry("light") }
        var sum = 0.0, squared = 0.0, n = 0.0
        for y in 1..<(side-1) {
            for x in 1..<(side-1) {
                let i = y*side+x
                // Black context must never make an unfocused frame look sharp.
                if !full && (gray[i] < 0 || gray[i-1] < 0 || gray[i+1] < 0 ||
                             gray[i-side] < 0 || gray[i+side] < 0) { continue }
                n += 1
                let lap = gray[i-1]+gray[i+1]+gray[i-side]+gray[i+side]-4*gray[i]
                sum += lap
                squared += lap*lap
            }
        }
        guard n > 0, squared/n-sum*sum/(n*n) >= p.minSharpness else { throw Retry("blur") }
        return output
    }
}

protocol Models {
    func live(_ frames: [[Float]]) throws -> Double
    func extract(_ rgb: [Float]) throws -> Vector
}

struct Scan {
    let vector: Vector
    let live, yaw: Double
    let spanMs: Int64
}

final class Capture {
    private let profile: Profile
    private let models: Models
    private var frames: [[Float]] = []
    var progress: Int { min(99, frames.count * 100 / profile.frames) }
    private var initial: Face?
    private var start: Int64 = 0
    private var last: Int64 = 0

    init(_ profile: Profile, _ models: Models) throws {
        try profile.validate()
        self.profile = profile
        self.models = models
    }

    func clear() {
        for i in frames.indices {
            _ = frames[i].withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) }
        }
        frames.removeAll()
        initial = nil
    }

    func accept(_ faces: [Face], frame: RgbFrame, ms: Int64) throws -> Scan? {
        do {
            guard faces.count == 1, let face = faces.first else { throw Retry(faces.isEmpty ? "absent" : "multiple") }
            if let previous = initial {
                let drift = hypot(face.center.x-previous.center.x,face.center.y-previous.center.y)/previous.width
                if ms <= last || ms-last > profile.maxGapMs || drift > profile.maxDrift ||
                    abs(face.width/previous.width-1) > profile.maxDrift { clear() }
            }
            if initial == nil { initial = face; start = ms }
            guard frames.isEmpty || (ms-start)*Int64(profile.frames-1) >= profile.minSpanMs*Int64(frames.count)
                else { return nil }
            frames.append(try frame.align(face,profile))
            last = ms
            guard frames.count == profile.frames, let latest = frames.last else { return nil }
            let live = try models.live(frames)
            guard (profile.padMin...1).contains(live) else { throw Retry("spoof") }
            let result = Scan(vector: try models.extract(latest), live: live, yaw: face.yaw, spanMs: ms-start)
            clear()
            return result
        } catch {
            clear()
            throw error
        }
    }
}

final class Enrollment {
    private let p: Profile
    private var shots: [Scan] = []
    private var frontalOffset: Double?
    var count: Int { shots.count }
    init(_ profile: Profile) { p = profile }

    // The wire format uses negative yaw for the user's left. Vision provides
    // the angle magnitude. The person's frontal landmarks set its orientation.
    func oriented(_ face: Face) throws -> Face {
        guard face.yaw.isFinite, let offset = face.noseOffset else { throw Retry("landmarks") }
        guard count > 0, let base = frontalOffset else { return face }
        let yaw = offset == base ? 0 : (offset > base ? -abs(face.yaw) : abs(face.yaw))
        return Face(center: face.center,width: face.width,yaw: yaw,marks: face.marks)
    }

    func accepts(_ yaw: Double) -> Bool {
        guard yaw.isFinite else { return false }
        switch count {
        case 0: return abs(yaw) <= p.frontYaw
        case 1: return yaw <= -p.sideYaw
        case 2: return yaw >= p.sideYaw
        default: return false
        }
    }

    func add(_ shot: Scan, face: Face) throws -> [Scan]? {
        guard (p.padMin...1).contains(shot.live), shot.spanMs >= p.minSpanMs else { throw Retry("spoof") }
        guard accepts(shot.yaw), try oriented(face).yaw == shot.yaw else { throw Retry("pose") }
        if shots.isEmpty { frontalOffset = face.noseOffset }
        if shots.contains(where: { $0.vector.similarity(shot.vector) < p.consistency }) {
            throw Retry("inconsistent")
        }
        shots.append(shot)
        return count == 3 ? shots : nil
    }
}
