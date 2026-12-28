import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif


/// Foreground-only diagnostics. No name, image, vector, similarity score or wall time.
struct ScanTiming {
    var started: Int64 = 0
    var firstFrame: Int64?
    var firstFace: Int64?
    var matched: Int64?
    var serverWait: Int64?
    var finished: Int64?
    var confirmed = false
    var inferenceMS: [Int64] = []
    var issues: [String:Int] = [:]

    mutating func observe(face: Bool, at now: Int64) {
        if firstFrame == nil { firstFrame = now }
        if firstFace == nil && face { firstFace = now }
    }

    mutating func inference(_ duration: Int64) {
        if duration >= 0 && inferenceMS.count < 3 { inferenceMS.append(duration) }
    }

    mutating func record(_ reason: String) { issues[reason,default: 0] += 1 }

    var frequent: String? {
        guard let code = issues.max(by: { $0.value < $1.value })?.key else { return nil }
        return ["absent":"얼굴 찾기","multiple":"여러 얼굴","depth":"깊이 누락","plane":"입체감 확인",
                "format":"센서 형식","motion":"움직임","center":"얼굴 잘림","blur":"초점","light":"조명",
                "closer":"거리가 멂","farther":"거리가 가까움","landmarks":"눈·코·입 찾기",
                "unknown":"등록 정보 불일치","ambiguous":"후보 중복","changed":"대상 변경",
                "clock":"카메라 시각","camera":"카메라 연결","server":"서버 확인"][code]
    }
}

struct RecentScans {
    private(set) var entries: [ScanTiming] = []
    var latest: ScanTiming? { entries.last }
    var completedMS: [Int64] {
        entries.compactMap { scan in
            guard scan.confirmed, let end = scan.finished else { return nil }
            return end-scan.started
        }.sorted()
    }

    mutating func append(_ scan: ScanTiming) {
        guard let end = scan.finished, end >= scan.started else { return }
        if entries.count == 20 { entries.removeFirst() }
        entries.append(scan)
    }

    static func percentile95(_ sorted: [Int64]) -> Int64? {
        guard !sorted.isEmpty else { return nil }
        return sorted[(sorted.count*95+99)/100-1]
    }

    var inferenceMS: [Int64] { entries.flatMap(\.inferenceMS).sorted() }
}

enum DepthEvidence: Equatable {
    case relief, subtle, uncertain, tooSmall, sparse, flat, format

    var hint: String {
        switch self {
        case .tooSmall: return "조금 더 가까이 와 주세요"
        case .sparse: return "전면 카메라를 가리지 말아 주세요"
        case .format: return "깊이 카메라 연결을 확인해 주세요"
        case .flat: return "얼굴을 카메라에 직접 보여 주세요"
        default: return "얼굴을 확인하고 있어요. 잠시 멈춰 주세요"
        }
    }
}

/// A small but spatially consistent relief needs evidence from several
/// synchronized frames of the same track. Never accumulate a flat or noisy map.
struct DepthTrack {
    private var previous: (time: Int64, center: Point, width: Double)?
    private var began: Int64 = 0
    private var count = 0

    mutating func confirm(_ evidence: DepthEvidence, face: Face, now: Int64) -> DepthEvidence {
        guard evidence == .subtle || evidence == .relief else {
            self = DepthTrack()
            return evidence
        }
        if let last = previous, now > last.time, now - last.time <= 350,
           abs(last.width - face.width) <= last.width * 0.15,
           hypot(last.center.x-face.center.x,last.center.y-face.center.y) <= last.width * 0.18 {
            count += 1
        } else {
            count = 1
            began = now
        }
        previous = (now, face.center, face.width)
        if evidence == .subtle && (count < 3 || now - began < 160) { return .subtle }
        return .relief
    }
}

/// Upright TrueDepth image synchronized with the video frame. Work in inverse depth
/// so that a tilted plane remains affine in image coordinates.
struct DepthSurface {
    let width, height, stride: Int
    let pixels: UnsafeBufferPointer<Float>
    var absolute = true

    func supports(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> Bool {
        evidence(face,videoWidth: videoWidth,videoHeight: videoHeight,sideView: sideView) == .relief
    }

    // At a small inter-ocular span, interpolating to a larger image would
    // invent evidence. Fit an arc to native, disjoint pixels instead. Remove
    // the plane through the cheeks in inverse depth and require two genuine
    // shoulders on either side of the nose across at least five sections.
    // This path is never sufficient without a temporal confirmation.
    private func compactEvidence(nose: Point, scale: Double, dx: Double, dy: Double,
                                 shift: Double) -> DepthEvidence {
        let span = hypot(dx,dy)
        let x = nose.x*scale, y = nose.y*scale
        guard x.isFinite, y.isFinite, x >= 0, y >= 0, x < Double(width), y < Double(height) else { return .format }
        // Select seven distinct sensor rows for each column. Rounding two
        // coordinates independently after a rotation could otherwise assign
        // neighbouring sections to the very same pixel.
        guard dx >= 0.8*span else { return .uncertain }
        let asymmetry = max(-0.16,min(0.16,shift))
        let left = Int(((0.66 + min(0,asymmetry))*span).rounded())
        let right = Int(((0.66 - max(0,asymmetry))*span).rounded())
        let xs = [-left,-(left/2),0,right/2,right]
        // Keep the nearest cells for a column unless two rows actually
        // collide. In that case project the same column onto integer rows.
        let projected = xs.map { i in
            var rows = Set<Int>()
            for j in -3...3 {
                let u = Int((x+(Double(i)*dx-Double(j)*dy)/span).rounded())
                let v = Int((y+(Double(i)*dy+Double(j)*dx)/span).rounded())
                if !rows.insert(v*stride+u).inserted { return true }
            }
            return false
        }
        var observed = 0, heights = [Double]()
        var seen = Set<Int>()
        for j in -3...3 {
            var section = [Double]()
            var positions = [Double]()
            for (n,i) in xs.enumerated() {
                let u, v: Int
                if projected[n] {
                    v = Int((y+Double(i)*dy/span).rounded()) + j
                    u = Int((x+(Double(i)*span-(Double(v)-y)*dy)/dx).rounded())
                } else {
                    u = Int((x+(Double(i)*dx-Double(j)*dy)/span).rounded())
                    v = Int((y+(Double(i)*dy+Double(j)*dx)/span).rounded())
                }
                guard u >= 0, v >= 0, u < width, v < height else { break }
                // An isolated missing IR return does not invalidate its
                // entire scan line. Take the next *observed* cell outwards,
                // never substitute an interpolated depth or move the tip.
                let step = i < 0 ? -1 : 1
                let shifted = !pixels[v*stride+u].isFinite && i != 0
                let col = shifted ? u+step : u
                guard col >= 0, col < width, seen.insert(v*stride+col).inserted else { break }
                let z = Double(pixels[v*stride+col])
                guard (0.15...2.5).contains(z) else { break }
                // The support points are indexed on the eye axis. Preserve
                // the original lattice on intact rows. Only an actual move
                // to a neighbouring cell changes the interpolation weight.
                positions.append(Double(i) + (shifted ? Double(step)*dx/span : 0))
                section.append(1/z)
            }
            guard section.count == 5, positions[4]-positions[0] >= span else { continue }
            observed += 1
            guard abs(1/section[0]-1/section[4]) < 0.080 else { continue }
            func rise(_ i: Int) -> Double {
                let fraction = (positions[i]-positions[0])/(positions[4]-positions[0])
                let expected = section[0]*(1-fraction)+section[4]*fraction
                return 1/expected-1/section[i]
            }
            let peak = rise(2), l = rise(1), r = rise(3)
            guard (0.008...0.060).contains(peak), min(l,r) >= peak*0.15,
                  max(l,r) <= peak*0.96, abs(l-r) < 0.6*peak else { continue }
            heights.append(peak)
        }
        guard observed >= 5 else { return .sparse }
        guard heights.count >= 5 else { return heights.isEmpty ? .flat : .uncertain }
        heights.sort()
        let mid = heights[heights.count/2]
        guard heights.filter({ abs($0-mid) <= mid*0.35 }).count >= 5 else { return .uncertain }
        // Extra side samples must not let a one-axis curve substitute for
        // a nose. Check opposing pairs around the tip in eight directions.
        // Inverse depth cancels a sloping plane across each pair.
        guard compactCrown(x:Int(x.rounded()),y:Int(y.rounded()),span:span) else { return .uncertain }
        return .subtle
    }

    private func compactCrown(x: Int, y: Int, span: Double) -> Bool {
        func point(_ u: Int,_ v: Int) -> Double? {
            let i = x+u, j = y+v
            guard i >= 0, j >= 0, i < width, j < height else { return nil }
            let z = Double(pixels[j*stride+i])
            return (0.15...2.5).contains(z) ? 1/z : nil
        }
        func pair(_ u: Int,_ v: Int) -> Double? {
            guard let a = point(u,v), let b = point(-u,-v) else { return nil }
            return (a+b)/2
        }
        let center = [(1,0),(0,1),(1,1),(1,-1)].compactMap(pair)
        guard center.count >= 3 else { return false }
        let crown = Double(center.count)/center.reduce(0,+)
        var heights = [Double]()
        for axis in 0..<8 {
            let angle = Double(axis) * .pi/8
            let dx = cos(angle), dy = sin(angle)
            var seen = Set<Int>()
            var sum = 0.0, count = 0
            for d in -1...1 {
                for offset in -1...1 {
                    let r = span*0.5+Double(d)
                    let i = Int((r*dx-Double(offset)*dy).rounded())
                    let j = Int((r*dy+Double(offset)*dx).rounded())
                    if seen.insert(j*stride+i).inserted, let z = pair(i,j) { sum += z; count += 1 }
                }
            }
            guard count >= 4 else { return false }
            heights.append(Double(count)/sum-crown)
        }
        heights.sort()
        return heights[0] >= 0.22*heights[4] && heights[4] >= 0.004
    }

    func evidence(_ face: Face, videoWidth: Int, videoHeight: Int, sideView: Bool = false) -> DepthEvidence {
        guard width > 0, height > 0, stride >= width, pixels.count >= stride * height,
              videoWidth > 0, videoHeight > 0, width * videoHeight == height * videoWidth,
              let offset = face.noseOffset else { return .format }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let scale = Double(width)/Double(videoWidth)
        let dx = (b.x-a.x)*scale, dy = (b.y-a.y)*scale
        let span = hypot(dx,dy)
        guard span.isFinite else { return .format }
        // Enough independent sensor samples for the nose and both cheeks.
        // When the depth map is smaller than RGB, enlarging RGB cannot help.
        let original = face.originalEyeSpan.map { $0*scale } ?? span
        guard span >= 10, original >= 10 else { return .tooSmall }
        guard (span < 14) == (original < 14) else { return .uncertain }
        if span < 14 {
            return compactEvidence(nose:nose,scale:scale,dx:dx,dy:dy,shift:sideView ? offset : 0)
        }
        // Follow the size of the face, not the depth camera resolution. At least
        // half of every patch must be actual finite samples from this same frame.
        let radius = Int(min(8,max(1,(span*0.065).rounded())))
        let diameter = 2*radius + 1
        let area = diameter*diameter
        var values: [Double] = []
        values.reserveCapacity(area)
        func patch(_ u: Double, _ v: Double) -> (value: Double, noise: Double)? {
            let x = (nose.x*scale+u*dx-v*dy).rounded()
            let y = (nose.y*scale+u*dy+v*dx).rounded()
            guard x >= Double(radius), y >= Double(radius),
                  x < Double(width-radius), y < Double(height-radius) else { return nil }
            values.removeAll(keepingCapacity: true)
            for j in (Int(y)-radius)...(Int(y)+radius) {
                for i in (Int(x)-radius)...(Int(x)+radius) {
                    let z = Double(pixels[j*stride+i])
                    if z.isFinite && z > 0 { values.append(1/z) }
                }
            }
            guard values.count > area/2 else { return nil }
            let mid = values.count/2
            values.sort()
            let median = values[mid]
            for index in values.indices { values[index] = abs(values[index]-median) }
            values.sort()
            return (median,values[mid])
        }
        // On a turned face, avoid sampling beyond the contour on the far side.
        let shift = sideView ? max(-0.18,min(0.18,offset)) : 0
        let l = 0.48 + min(0,shift), r = 0.48 - max(0,shift)
        let mix = l / (l + r)
        var curved = 0, observed = 0
        // Cover the bridge and tip even if one narrow band has no IR return.
        // A single spike cannot supply the three required supporting rows.
        for v in [-0.24,-0.12,0.0,0.12,0.24] {
            guard let left = patch(-l,v), let tip = patch(0,v), let right = patch(r,v) else { continue }
            observed += 1
            let relief = tip.value - (left.value*(1-mix) + right.value*mix)
            let noise = tip.noise + left.noise*(1-mix) + right.noise*mix
            let precision = Double(Float16.ulpOfOne)*tip.value
            let metres = 1/(tip.value-relief) - 1/tip.value
            if relief > max(3*noise,8*precision), metres < 0.065,
               abs(1/left.value - 1/right.value) < 0.100 { curved += 1 }
        }
        guard observed >= 3 else { return .sparse }
        if curved >= 3 { return .relief }

        // At distance the inverse-depth contrast of a real nose decreases.
        // Check a second, wider section across the cheeks in metres. Both
        // intermediate patches must support a broad contour, not a single
        // raised point. A slanted print is still a plane in inverse depth.
        let outerL = l + 0.18, outerR = r + 0.18
        let weight = outerL / (outerL + outerR)
        var contours = 0, valid = 0, uncertain = false
        for v in [-0.30, -0.15, 0.0, 0.15, 0.30] {
            guard let left = patch(-outerL,v), let right = patch(outerR,v),
                  let innerL = patch(-outerL/2,v), let innerR = patch(outerR/2,v),
                  let tip = patch(0,v) else { continue }
            valid += 1
            let base = left.value * (1-weight) + right.value * weight
            let center = 1/tip.value
            let height = 1/base - center
            let noise = (tip.noise + left.noise*(1-weight) + right.noise*weight) * center * center
            let precision = Double(Float16(center).ulp)
            if height > 0.002 || noise > 0.003 { uncertain = true }
            guard height > max(0.004, 3*precision, 1.2*noise), height < 0.065,
                  abs(1/left.value - 1/right.value) < 0.080 else { continue }
            let riseL = 2/(left.value + base) - 1/innerL.value
            let riseR = 2/(right.value + base) - 1/innerR.value
            let floor = max(0.001,precision)
            if min(riseL,riseR) > floor && (riseL+riseR)/2 < height-floor { contours += 1 }
        }
        guard valid >= 3 else { return .sparse }
        if contours >= 3 { return .subtle }
        return uncertain || curved > 0 ? .uncertain : .flat
    }
}

/// Resolve the subject before evaluating credentials, face quality or
/// liveness. A rejected foreground visitor never promotes a bystander.
struct ForegroundFace {
    let face: Face
    let detectionIndex: Int
    let distance: Double?
    private let crowded: Bool

    init?(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?) {
        guard let first = faces.first else { return nil }
        crowded = faces.count > 1
        guard crowded else {
            face = first
            detectionIndex = 0
            distance = surface?.range(of:first,in:rgb)?.median
            return
        }
        guard let surface else { return nil }
        // One pass over all detections. Even a face without landmarks
        // must be accounted for. Never resolve ties using detection order.
        var nearest = 0, runnerUp = Double.infinity
        var best = (near: Double.infinity, median: Double.infinity, far: Double.infinity)
        for (index,candidate) in faces.enumerated() {
            guard let band = surface.range(of:candidate,in:rgb) else { return nil }
            if band.median < best.median {
                runnerUp = min(runnerUp,best.near)
                nearest = index
                best = band
            } else {
                runnerUp = min(runnerUp,band.near)
            }
        }
        guard runnerUp - best.far >= 0.035 else { return nil }
        detectionIndex = nearest
        face = faces[nearest]
        distance = best.median
    }

    func changed(from prior: ForegroundFace, singleMotion: Double) -> Bool {
        let previous = prior.face
        let limit = crowded || prior.crowded ? min(previous.width,face.width)*0.24 : previous.width*singleMotion
        guard hypot(previous.center.x-face.center.x,previous.center.y-face.center.y) <= limit,
              abs(previous.width-face.width) <= limit else { return true }
        guard crowded || prior.crowded else { return false }
        guard let distance, let old = prior.distance else { return true }
        return abs(distance-old) > max(0.05,min(distance,old)*0.12)
    }
}

extension DepthSurface {
    // Use the central facial region, never the size of the head box or
    // distance from the image centre. A relative map has no scale.
    fileprivate func range(of face: Face, in rgb: RgbFrame) -> (near: Double, median: Double, far: Double)? {
        guard absolute, width > 0, height > 0, stride >= width,
              height <= pixels.count/stride, rgb.width > 0, rgb.height > 0,
              face.width.isFinite, face.width > 0,
              width*rgb.height == height*rgb.width else { return nil }
        let scale = Double(width)/Double(rgb.width)
        let p = face.marks.count == 5 ? face.marks[2] : face.center
        let step = max(1,face.width*scale/16)
        var readings: [Float] = []
        for j in -2...2 {
            for i in -2...2 {
                let x = (p.x*scale+Double(i)*step).rounded(), y = (p.y*scale+Double(j)*step).rounded()
                guard x >= 0, y >= 0, x < Double(width), y < Double(height) else { continue }
                let z = pixels[Int(y)*stride+Int(x)]
                if (0.08...2.5).contains(z) { readings.append(z) }
            }
        }
        guard readings.count >= 13 else { return nil }
        readings.sort()
        guard readings[readings.count*3/4]-readings[readings.count/4] < 0.065 else { return nil }
        return (Double(readings[readings.count/4]), Double(readings[readings.count/2]),
                Double(readings[readings.count*3/4]))
    }

    // A cylindrical surface may look convex across several parallel rows.
    // Estimate the two principal curvatures independently of in-plane tilt.
    // Keep the quadratic fit local and bounded even at very close range.
    private func roundedInTwoDirections(x: Double, y: Double, span: Double) -> Bool {
        guard span.isFinite, span > 0, span <= Double(max(width,height)) else { return false }
        let radius = 0.56*span
        let step = max(1,Int(span/21))
        let limit = Int(radius)/step
        guard limit >= 4, x >= radius, y >= radius,
              x+radius < Double(width), y+radius < Double(height) else { return false }
        let origin = Int(y)*stride+Int(x)
        var system = Array(repeating:SIMD8<Double>.zero,count:6)
        var seen = 0, expected = 0
        for j in -limit...limit {
            for i in -limit...limit {
                let u = Double(i*step)/radius, v = Double(j*step)/radius
                let squared = u*u+v*v
                if squared > 1 { continue }
                expected += 1
                let z = Double(pixels[origin+(i+j*stride)*step])
                guard (0.15...2.5).contains(z) else { continue }
                let row = SIMD8<Double>(1,u,v,squared,u*u-v*v,2*u*v,1/z,0)
                for k in 0..<6 { system[k] += row*row[k] }
                seen += 1
            }
        }
        guard seen >= 36, seen*2 >= expected else { return false }
        // Eliminate the constant and linear terms before comparing the two
        // principal curvatures of the measured inverse-depth surface.
        for k in 0..<6 {
            let pivot = system[k][k]
            guard pivot > 1e-6 else { return false }
            let row = system[k]/pivot
            for j in 0..<6 where j != k { system[j] -= row*system[j][k] }
            system[k] = row
        }
        let curve = -system[3][6]
        let directional = hypot(system[4][6],system[5][6])
        return curve > 0 && directional < 0.75*curve
    }

    // Vision's last nose-crest landmark moves toward the nostrils on a
    // nod. Locate a single physical tip within a small region around it.
    // Compare symmetric patches in reciprocal metres to cancel plane tilt.
    // Never use this translation to alter the RGB crop or identity score.
    private func measuredTip(x: Double, y: Double, span: Double) -> (x: Double,y: Double)? {
        guard (14...120).contains(span) else { return nil }
        let step = max(1,Int((span/11).rounded()))
        let r = min(3,(step-1)/2)
        let extent = 6*step+r
        guard x >= Double(extent), x < Double(width-extent),
              y >= Double(extent), y < Double(height-extent) else { return nil }
        let center = Int(y)*stride+Int(x)
        var z = [Double](repeating:.nan,count:13*13)
        var patch = [Float]()
        patch.reserveCapacity((2*r+1)*(2*r+1))
        for j in -6...6 {
            for i in -6...6 {
                patch.removeAll(keepingCapacity:true)
                let at = center+(j*stride+i)*step
                for v in -r...r {
                    for u in -r...r {
                        let d = pixels[at+u+v*stride]
                        if (0.15...2.5).contains(d) { patch.append(d) }
                    }
                }
                if patch.count*2 > (2*r+1)*(2*r+1) {
                    patch.sort()
                    z[(j+6)*13+i+6] = 1/Double(patch[patch.count/2])
                }
            }
        }
        var best = 0.0, tip: (Double,Double)?
        for j in -3...3 {
            for i in -3...3 where Double(i*i+j*j)*Double(step*step) <= 0.27*0.27*span*span {
                let k = (j+6)*13+i+6
                guard z[k].isFinite else { continue }
                var total = 0.0, pairs = 0, shoulders = 0
                for delta in [3,39,24,28] {
                    let mean = (z[k-delta]+z[k+delta])/2
                    guard mean.isFinite else { continue }
                    let rise = 1/mean-1/z[k]
                    total += rise
                    pairs += 1
                    let offset = delta == 3 ? 1 : delta == 39 ? 13 : delta/2
                    let inside = (z[k-offset]+z[k+offset])/2
                    if inside > mean, 1/mean-1/inside > 0.0015 { shoulders += 1 }
                }
                guard pairs >= 3, shoulders >= 3 else { continue }
                let mean = total/Double(pairs)
                if mean > best {
                    best = mean
                    tip = (x+Double(i*step),y+Double(j*step))
                }
            }
        }
        guard (0.005...0.042).contains(best) else { return nil }
        return tip
    }

    func captureEvidence(_ face: Face, rgb: RgbFrame, sideView: Bool) -> DepthEvidence {
        let value = observedEvidence(face,rgb:rgb,sideView:sideView)
        guard value == .relief || value == .subtle || value == .uncertain || value == .sparse else { return value }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let scale = Double(width)/Double(rgb.width)
        let x = ((nose.x+0.08*(b.y-a.y))*scale).rounded()
        let y = ((nose.y-0.08*(b.x-a.x))*scale).rounded()
        let span = hypot(b.x-a.x,b.y-a.y)*scale
        if (value == .relief || value == .subtle), roundedInTwoDirections(x:x,y:y,span:span) { return value }
        let original = face.originalEyeSpan.map { $0*scale } ?? span
        guard original >= 14, abs(span-original) <= span*0.10,
              let tip = measuredTip(x:x,y:y,span:span),
              roundedInTwoDirections(x:tip.x,y:tip.y,span:span*0.63) else {
            return value == .sparse ? .sparse : .uncertain
        }
        var marks = face.marks
        marks[2] = Point(x:tip.x/scale,y:tip.y/scale)
        let aligned = Face(center:face.center,width:face.width,yaw:face.yaw,
                           marks:marks,originalEyeSpan:face.originalEyeSpan)
        let local = evidence(aligned,videoWidth:rgb.width,videoHeight:rgb.height,sideView:sideView)
        if local == .relief && value == .relief { return .relief }
        if value == .relief || value == .subtle || local == .relief || local == .subtle { return .subtle }
        return .uncertain
    }

    // Missing IR returns can erase entire horizontal strips, particularly
    // near glasses. Check the measured area around the bridge instead.
    // Only supply weak evidence, which still requires multiple timed frames.
    private func observedEvidence(_ face: Face, rgb: RgbFrame, sideView: Bool) -> DepthEvidence {
        let raw = evidence(face,videoWidth:rgb.width,videoHeight:rgb.height,sideView:sideView)
        guard raw == .uncertain || raw == .sparse else { return raw }
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let scale = Double(width)/Double(rgb.width)
        let dx = (b.x-a.x)*scale, dy = (b.y-a.y)*scale
        let span = hypot(dx,dy)
        let original = face.originalEyeSpan.map { $0*scale } ?? span
        guard (10...120).contains(span), original >= 10, abs(span-original) <= span*0.10,
              (span < 14) == (original < 14) else { return raw }
        // With the chin up the lowest RGB point of the nose crest can
        // project below the raised part. Test one anatomically bounded
        // strip towards the bridge. Keep RGB alignment entirely unchanged.
        if span >= 14 {
            var marks = face.marks
            marks[2] = Point(x:nose.x+0.17*(b.y-a.y),y:nose.y-0.17*(b.x-a.x))
            let bridge = Face(center:face.center,width:face.width,yaw:face.yaw,
                              marks:marks,originalEyeSpan:face.originalEyeSpan)
            let upper = evidence(bridge,videoWidth:rgb.width,videoHeight:rgb.height,sideView:sideView)
            if upper == .relief { return .subtle }
        }
        // The landmark can fall just below the tip, especially on a nod.
        // Fix the sampling centre relative to the eyes before reading the
        // map. Use distinct native sensor cells, never resized depth.
        let px = (nose.x*scale+0.10*dy).rounded(), py = (nose.y*scale-0.10*dx).rounded()
        return hasContour(px:px,py:py,span:span,recenter:span <= 26) ? .subtle : raw
    }

    private func hasContour(px: Double, py: Double, span: Double, recenter: Bool) -> Bool {
        let step = max(1,Int(span/18))
        let radius = Int(0.65*span)/step
        guard px >= Double(radius*step), py >= Double(radius*step),
              px < Double(width-radius*step), py < Double(self.height-radius*step) else { return false }
        struct Cell {
            let x,y,z: Double
            var side: Int { abs(x) > abs(y) ? (x < 0 ? 0:1) : (y < 0 ? 2:3) }
        }
        let center = Int(py)*stride+Int(px)
        var core = [Cell](), band = [Cell](), rim = [Cell]()
        var rimCount = [0,0,0,0], expected = 0, central = 0
        for j in -radius...radius {
            for i in -radius...radius {
                let x = Double(i*step)/span, y = Double(j*step)/span
                let rr = x*x+y*y
                guard rr <= 0.65*0.65 else { continue }
                if rr >= 0.47*0.47 { expected += 1 }
                if rr <= 0.16*0.16 { central += 1 }
                let z = Double(pixels[center+(i+j*stride)*step])
                guard (0.15...2.5).contains(z) else { continue }
                let cell = Cell(x:x,y:y,z:1/z)
                if rr >= 0.47*0.47 {
                    rim.append(cell)
                    rimCount[cell.side] += 1
                } else if rr <= 0.16*0.16 { core.append(cell) }
                else if (0.20*0.20...0.38*0.38).contains(rr) { band.append(cell) }
            }
        }
        guard rim.count*2 >= expected, rimCount.allSatisfy({ $0 >= 3 }),
              core.count >= 4, core.count*2 >= central else { return false }

        // A tilted plane remains affine in inverse depth. Fit the reference
        // only to the outer ring; no point used to prove relief is in the fit.
        let n = Double(rim.count)
        let mx = rim.reduce(0){$0+$1.x}/n, my = rim.reduce(0){$0+$1.y}/n, mz = rim.reduce(0){$0+$1.z}/n
        var xx = 0.0, xy = 0.0, yy = 0.0, xz = 0.0, yz = 0.0
        for p in rim {
            let x = p.x-mx, y = p.y-my, z = p.z-mz
            xx += x*x; yy += y*y; xy += x*y; xz += x*z; yz += y*z
        }
        let det = xx*yy-xy*xy
        guard det > 0, abs(mx) < 0.20, abs(my) < 0.20 else { return false }
        let gx = (xz*yy-yz*xy)/det, gy = (yz*xx-xz*xy)/det
        let origin = mz-mx*gx-my*gy
        guard origin > 0, hypot(gx,gy) < 0.075*origin*origin else { return false }
        func height(_ p: Cell) -> Double { 1/(origin+p.x*gx+p.y*gy)-1/p.z }
        func supported() -> Bool {
            let noise = rim.map { abs(height($0)) }.sorted()[rim.count/2]
            let tip = core.map(height).sorted()[core.count/2]
            guard (0.008...0.055).contains(tip), tip > max(3*noise,6*Double(Float16(1/origin).ulp)),
                  core.filter({ height($0) >= tip*0.5 }).count*3 >= core.count*2 else { return false }
            // Require a shoulder in all four sectors, including above and below
            // the tip. A hole, single spike or a one-axis roll is not a nose.
            for side in 0..<4 {
                let values = band.filter { $0.side == side }.map(height).sorted()
                guard values.count >= 3 else { return false }
                let rise = values[values.count/2]
                guard rise > max(0.0015,tip*0.09), rise < tip*0.92 else { return false }
            }
            return true
        }
        if supported() { return true }
        // A colour landmark can land below the depth peak during a nod.
        // Estimate one bounded offset from the inner region after removing
        // tilt. Check both curvatures, then repeat every support test once
        // on the native map. The original RGB alignment never changes.
        guard recenter else { return false }
        var dx = 0.0, dy = 0.0, total = 0.0
        for region in [core,band] {
            for cell in region {
                let weight = min(0.055,max(0,height(cell)))
                dx += cell.x*weight
                dy += cell.y*weight
                total += weight
            }
        }
        guard total > 0 else { return false }
        let x = (2*span*dx/total).rounded(), y = (2*span*dy/total).rounded()
        guard (1...0.16*span).contains(hypot(x,y)),
              roundedInTwoDirections(x:px+x,y:py+y,span:span) else { return false }
        return hasContour(px:px+x,py:py+y,span:span,recenter:false)
    }
}

/// Local, low-risk attendance only. OpenCV Zoo's published SFace reference
/// is a 1:1 operating point. Do not copy it into signed production profiles.
struct LocalMatch {
    enum Reason: Equatable { case match, unknown, ambiguous, changed }
    let reason: Reason
    let index: Int?
    static let reference = 0.363

    // A rejection-only guard for the trial. It never admits anyone below the
    // reference. Calibrate the joint operating point using independent people.
    static let separation = 0.05

    static func validCount(_ count: Int) -> Bool { count == 3 || count == 5 }

    static func consistent(_ views: [Vector]) -> Bool {
        guard validCount(views.count), let front = views.first else { return false }
        guard views.dropFirst().allSatisfy({ front.similarity($0) >= reference }) else { return false }
        return views.count == 3 || unsupported(views).isEmpty
    }

    static func unsupported(_ views: [Vector]) -> [Int] {
        // Reject a side view that only resembles the anchor. Each real
        // direction must be backed by two other views in the final set.
        views.indices.filter { i in
            views.indices.filter { i != $0 && views[i].similarity(views[$0]) >= reference }.count < 2
        }
    }

    static func overlaps(_ views: [Vector], gallery: [[Vector]]) -> Bool {
        // Registration must also catch a conflict in a later view. A negative
        // result on the first orientation does not clear the rest of the set.
        gallery.contains { records in
            !validCount(records.count) || views.contains { probe in
                records.contains { probe.similarity($0) >= reference }
            }
        }
    }

    // Same majority requirement for three legacy views and five new ones.
    // Never turn an extra angle into an additional independent chance to pass.
    static func support(_ probe: Vector, against views: [Vector]) -> (majority: Double, peak: Double) {
        guard validCount(views.count) else { return (-1,-1) }
        // Only the median and maximum are used. Keep the top three values
        // without allocating or sorting a new array for each gallery entry.
        var best = -1.0, second = -1.0, third = -1.0
        for view in views {
            let value = probe.similarity(view)
            if value > best { third = second; second = best; best = value }
            else if value > second { third = second; second = value }
            else { third = max(third,value) }
        }
        return (views.count == 3 ? second : third, best)
    }

    static func identify(_ probes: [Vector], gallery: [[Vector]]) -> LocalMatch {
        guard probes.count == 3, consistent(probes), probes[1].similarity(probes[2]) >= reference
        else { return .init(reason: .changed,index: nil) }
        guard !gallery.isEmpty, gallery.allSatisfy({ validCount($0.count) })
        else { return .init(reason: .unknown,index: nil) }
        var selected: Int?
        for probe in probes {
            var winner: Int?
            var evidence = -1.0, competitor = -1.0
            for (i,records) in gallery.enumerated() {
                let score = support(probe,against:records)
                if score.peak < reference {
                    competitor = max(competitor,score.peak)
                    continue
                }
                guard score.majority >= reference, winner == nil else {
                    return .init(reason: .ambiguous,index: nil)
                }
                winner = i
                evidence = score.majority
            }
            guard let winner else { return .init(reason: .unknown,index: nil) }
            guard evidence-competitor >= separation else { return .init(reason: .ambiguous,index: nil) }
            guard selected == nil || selected == winner else { return .init(reason: .changed,index: nil) }
            selected = winner
        }
        return .init(reason: .match,index: selected)
    }
}

/// With fewer than ten depth pixels between the eyes, one
/// scan line cannot establish a contour. Require independent native sections
/// in both axes, both diagonals and a coherent translation over multiple maps.
/// Do not resize depth or retain any image, patch or model output here.
struct NarrowTrack {
    private struct Profile {
        let time: Int64
        let center, anchor, peak, tip, slope: Point
        let width, range, rise: Double
        let pose: TrialPose
        let cell: Int
    }
    private var history: [Profile] = []
    private var skipped = false
    var active: Bool { !history.isEmpty }
    var waitingForMovement: Bool { history.count >= 4 }

    private static func profile(_ surface: DepthSurface, face: Face, pose: TrialPose,
                                videoWidth: Int, time: Int64, continuityOnly: Bool = false) -> Profile? {
        // Called only after evidence() checked map dimensions and landmarks.
        // Both the original and the refined eye spans must cover the full
        // 26 native RGB pixels. Check the sensor footprint itself so that a
        // higher-res colour stream cannot disqualify an identical depth map.
        let a = face.marks[0], b = face.marks[1], nose = face.marks[2]
        let scale = Double(surface.width) / Double(videoWidth)
        let span = hypot(b.x-a.x,b.y-a.y)*scale
        let first = face.originalEyeSpan.map { $0*scale } ?? span
        // The small overlap above ten is only used to pre-track an
        // approaching boundary, not to bypass regular depth decisions.
        let required = TrialAlignment.minimumEyeSpan - (continuityOnly ? 1 : 0)
        guard min(span,first) >= max(required*scale,required/3), max(span,first) < 12,
              abs(span-first) <= span*0.10, time >= 0 else { return nil }
        let x = (nose.x*scale).rounded(), y = (nose.y*scale).rounded()
        guard x >= 6, y >= 6, x+6 < Double(surface.width), y+6 < Double(surface.height) else { return nil }
        let cell = Int(y)*surface.stride + Int(x)
        func depth(_ u: Int, _ v: Int) -> Double? {
            let z = Double(surface.pixels[cell + v*surface.stride + u])
            return (0.15...2.5).contains(z) ? z : nil
        }
        guard let range = depth(0,0) else { return nil }

        // Partition the 13x13 neighbourhood into a core and two concentric
        // rings. Use opposite pairs of native cells only. A hole drops both
        // samples, so uneven coverage cannot create relief on a tilted plane.
        struct Pair {
            let u, v, positive, negative: Double
        }
        func pairs(_ offsets: [(Int,Int)], rotate: Bool, spare: [(Int,Int)] = []) -> [Pair] {
            func observed(_ offset: (Int,Int)) -> Pair? {
                let (a,b) = offset
                let u = rotate ? -b : a, v = rotate ? a : b
                guard let p = depth(u,v), let n = depth(-u,-v) else { return nil }
                return Pair(u:Double(u),v:Double(v),positive:1/p,negative:1/n)
            }
            var result = offsets.compactMap(observed)
            // Only compensate for a missing cell by taking another whole
            // pair in the same sector. Never select pairs by their height.
            if result.count < 6 {
                for offset in spare where result.count < 6 {
                    if let pair = observed(offset) { result.append(pair) }
                }
            }
            return result
        }
        let center = pairs([(1,0),(0,1),(1,1),(-1,1)],rotate:false)
        guard center.count >= 3 else { return nil }
        let crown = 1 / ((1/range + center.reduce(0) { $0+$1.positive+$1.negative }) / Double(1+2*center.count))
        let axisRim = [(5,-2),(5,2),(6,-2),(6,-1),(6,0),(6,1),(6,2)]
        let diagonalRim = [(3,5),(3,6),(4,4),(4,5),(5,3),(5,4),(6,3)]
        let axisMid = [(2,0),(3,-1),(3,0),(3,1),(4,-1),(4,0),(4,1)]
        let diagonalMid = [(1,2),(2,1),(2,2),(2,3),(2,4),(3,2),(3,3),(4,2)]
        var rims = [[Pair]](), shoulders = [[Pair]]()
        for rotate in [false,true] {
            rims.append(pairs(axisRim,rotate:rotate,spare:[(5,-1),(5,1),(5,0)]))
            rims.append(pairs(diagonalRim,rotate:rotate,spare:[(5,5),(3,4),(4,3)]))
            shoulders.append(pairs(axisMid,rotate:rotate))
            shoulders.append(pairs(diagonalMid,rotate:rotate))
        }
        guard rims.allSatisfy({ $0.count >= 6 }), shoulders.allSatisfy({ $0.count >= 6 }) else { return nil }

        // Fit inverse range = base + x*gx + y*gy outside the peak. Requiring
        // comparable positive curvature along all four diameters excludes
        // the principal flat direction of a rolled sheet.
        var xx = 0.0, xy = 0.0, yy = 0.0, xz = 0.0, yz = 0.0
        var base = 0.0, heights: [Double] = []
        for rim in rims {
            var level = 0.0
            for p in rim {
                let dz = (p.positive-p.negative)/2
                xx += p.u*p.u; xy += p.u*p.v; yy += p.v*p.v
                xz += p.u*dz; yz += p.v*dz
                level += (p.positive+p.negative)/2
            }
            level /= Double(rim.count)
            heights.append(1/level-crown)
            base += level/4
        }
        let det = xx*yy-xy*xy
        guard det > 0, let low = heights.min(), let high = heights.max(),
              low >= 0.008, high <= 0.060, low >= 0.48*high else { return nil }
        let gx = (xz*yy-yz*xy)/det, gy = (yz*xx-xz*xy)/det
        let h = 1/base-crown
        guard abs(crown-range) < h*0.65 else { return nil }
        var residuals = [Double]()
        for rim in rims {
            for p in rim {
                let slope = gx*p.u+gy*p.v
                guard abs(1/p.positive-1/p.negative) < 0.080, abs(slope) < base else { return nil }
                residuals.append(abs(1/(base+slope)-1/p.positive))
                residuals.append(abs(1/(base-slope)-1/p.negative))
            }
        }
        let noise = residuals.sorted()[residuals.count/2]
        guard h > max(3*noise,4*Double(Float16(crown).ulp)) else { return nil }

        // Both shoulders must lie between the fitted plane and the crown.
        // Their moments provide an independent location of the depth peak.
        var weight = 0.0, mx = 0.0, my = 0.0
        for section in shoulders {
            var a = 0.0, b = 0.0, support = 0
            for p in section {
                let slope = gx*p.u+gy*p.v
                let l = 1/(base+slope)-1/p.positive
                let r = 1/(base-slope)-1/p.negative
                if min(l,r) > 0 && max(l,r) < h*1.4 { support += 1 }
                a += l; b += r
                weight += l+r
                mx += (l-r)*p.u; my += (l-r)*p.v
            }
            a /= Double(section.count)
            b /= Double(section.count)
            guard support >= 5, min(a,b) >= h*0.15, max(a,b) < h*0.96,
                  abs(a-b) < h*0.6 else { return nil }
        }
        guard weight > 0, hypot(mx,my) < 1.5*weight else { return nil }
        // The edges of a small bounding box move with detector rounding.
        // Check translation against the five tracked landmarks, in depth pixels.
        let anchor = Point(x:face.marks.reduce(0) { $0+$1.x } * scale/5,
                           y:face.marks.reduce(0) { $0+$1.y } * scale/5)
        // Project the fitted peripheral plane onto the two facial axes.
        // The displacement of the nose is larger than the landmark centroid
        // in a real turn. A flat or frozen map cannot supply this correction.
        let dx = (b.x-a.x)*scale, dy = (b.y-a.y)*scale
        let slope = Point(x:-(gx*dx+gy*dy)/(base*base),y:(gx*dy-gy*dx)/(base*base))
        return Profile(time:time,center:face.center,anchor:anchor,
                       peak:Point(x:x+mx/weight,y:y+my/weight),
                       tip:Point(x:nose.x*scale,y:nose.y*scale),slope:slope,
                       width:face.width,range:crown,rise:h,pose:pose,cell:cell)
    }

    // An isolated sub-pixel shift near the 26-pixel limit can invalidate
    // an otherwise continuous track. Check the full native contour without
    // ever counting this frame as depth evidence, a probe, or a stored view.
    // No gap may extend the clock. The next good frame must still pass all
    // comparisons to the last good frame, including the original time bound.
    mutating func skipJitter(_ surface: DepthSurface?, face: Face, rgb: RgbFrame, now: Int64) -> Bool {
        guard !skipped, let last = history.last, (1...160).contains(now-last.time),
              face.width >= 64, face.originalEyeSpan == nil, let pose = try? TrialPose(face),
              let surface, surface.evidence(face,videoWidth:rgb.width,videoHeight:rgb.height) == .tooSmall,
              let next = Self.profile(surface,face:face,pose:pose,videoWidth:rgb.width,time:now,continuityOnly:true),
              pose.stable(since:last.pose),
              abs(last.range-next.range) <= 0.05, abs(last.rise-next.rise) <= last.rise*0.25,
              hypot(last.center.x-next.center.x,last.center.y-next.center.y) <= last.width*0.10,
              abs(last.width-next.width) <= last.width*0.10 else { return false }
        skipped = true
        return true
    }

    mutating func observe(_ surface: DepthSurface, face: Face, pose: TrialPose,
                          videoWidth: Int, now: Int64, enrolling: Bool = false) -> DepthEvidence {
        // Enrollment receives up to 30 synchronized pairs/s. Only count
        // independent maps, without treating the frames in between as gaps.
        if enrolling, let last = history.last, now > last.time, now-last.time < 65 {
            return .subtle
        }
        guard let next = Self.profile(surface,face:face,pose:pose,videoWidth:videoWidth,time:now)
        else { return .tooSmall }
        if let last = history.last {
            guard now > last.time, (65...300).contains(now-last.time),
                  hypot(last.center.x-next.center.x,last.center.y-next.center.y) <= last.width*0.18,
                  abs(last.width-next.width) <= last.width*0.15, pose.stable(since:last.pose),
                  abs(last.range-next.range) <= 0.12,
                  abs(last.rise-next.rise) <= last.rise*0.35 else { return .uncertain }
        }
        skipped = false
        history.append(next)
        // A gentle movement can cover the required distance in about a
        // second. Keep the same geometric and translation tests over that
        // interval. Never infer motion from elapsed time or sensor jitter.
        history.removeAll { now - $0.time > 1050 }
        guard let first = history.first, history.count >= 4, now-first.time >= 250,
              Set(history.map(\.cell)).count >= 3 else { return .subtle }
        // Use the nose trajectory only when multiple independent colour
        // and depth observations agree that this is a rotating head.
        let turning = enrolling && history.filter {
            let x = $0.pose.offset-first.pose.offset, y = $0.pose.vertical-first.pose.vertical
            let u = $0.slope.x-first.slope.x, v = $0.slope.y-first.slope.y
            return (abs(x) >= 0.06 && abs(u) >= 0.010 && x*u > 0)
                || (abs(y) >= 0.03 && abs(v) >= 0.007 && y*v > 0)
        }.count >= 2
        func position(_ sample: Profile) -> Point { turning ? sample.tip : sample.anchor }
        // The measured relief must follow the detected face. Repeated copies
        // of a map or landmarks sliding over stationary relief are insufficient.
        var travel = 0.0, tracked = 0.0
        for sample in history {
            let dx = sample.peak.x-first.peak.x, dy = sample.peak.y-first.peak.y
            let current = position(sample)
            guard hypot(dx - (current.x-position(first).x),
                        dy - (current.y-position(first).y)) <= 1.25,
                  abs(sample.rise-first.rise) <= first.rise*0.4 else { return .uncertain }
            for other in history where other.time < sample.time {
                let x = current.x-position(other).x, y = current.y-position(other).y
                let distance = hypot(x,y)
                if distance <= travel { continue }
                travel = distance
                // Project the depth peak's displacement on the landmark path.
                // Magnitude alone would also count uncorrelated sensor noise.
                tracked = (x*(sample.peak.x-other.peak.x)+y*(sample.peak.y-other.peak.y))/distance
            }
        }
        return travel >= 2.5 && tracked >= 0.8*travel ? .relief : .subtle
    }

    // A turn naturally foreshortens the eyes. Verify the narrow profile in
    // parallel on the way in so the first edge-on frame has real history.
    // Neither an invalid map nor a gap can start or extend this evidence.
    mutating func enrollment(_ evidence: DepthEvidence, surface: DepthSurface?, face: Face,
                             pose: TrialPose, videoWidth: Int, now: Int64) -> DepthEvidence {
        guard let surface, evidence == .tooSmall || evidence == .subtle || evidence == .relief else {
            self = NarrowTrack()
            return evidence
        }
        let value = observe(surface,face:face,pose:pose,videoWidth:videoWidth,now:now,enrolling:true)
        if value != .subtle && value != .relief { self = NarrowTrack() }
        return evidence == .tooSmall ? value : evidence
    }
}

/// Display coordinates in this frame only. A detection index is not a gallery index.
struct FaceBox: Equatable {
    enum State { case detected, verified, rejected }
    let rect: CGRect
    fileprivate(set) var state: State

    init?(_ face: Face, within image: CGRect, state: State) {
        let height = face.height ?? face.width
        guard face.width.isFinite, height.isFinite, face.width > 0, height > 0,
              face.center.x.isFinite, face.center.y.isFinite else { return nil }
        let detected = CGRect(x:face.center.x-face.width/2,y:face.center.y-height/2,
                              width:face.width,height:height)
        let clipped = detected.intersection(image)
        guard !clipped.isEmpty else { return nil }
        self.rect = clipped
        self.state = state
    }

    static func detections(_ faces: [Face], in image: CGRect, subject: Int?, state: State) -> [FaceBox] {
        faces.enumerated().compactMap { index, face in
            FaceBox(face,within:image,state:subject == index ? state : .detected)
        }
    }

    static func outline(_ rect: CGRect, in bounds: CGRect) -> CGRect? {
        guard !rect.isEmpty, !rect.isInfinite, bounds.width > 8, bounds.height > 8 else { return nil }
        let margin = min(rect.width,rect.height)*0.035
        let box = rect.insetBy(dx:-margin,dy:-margin).intersection(bounds.insetBy(dx:3,dy:3))
        // A sliver of a face entering the frame must not become a horizontal bar.
        // Only suppress drawing. Matching and feedback continuity use the original detection.
        guard !box.isNull, box.width > 8, box.height > 8,
              box.width <= box.height * 1.12, box.height <= box.width * 2.2 else { return nil }
        return box
    }

    // The front preview uses resizeAspect and is mirrored. Use one scale even
    // during layout changes when its aspect differs from the capture buffer.
    func mirrored(from image: CGSize, into preview: CGRect) -> CGRect {
        guard image.width > 0, image.height > 0, image.width.isFinite, image.height.isFinite,
              !preview.isInfinite, !preview.isEmpty else { return .null }
        let scale = min(preview.width/image.width, preview.height/image.height)
        return CGRect(x:preview.midX + (image.width/2-rect.maxX)*scale,
                      y:preview.midY + (rect.minY-image.height/2)*scale,
                      width:rect.width*scale,height:rect.height*scale)
    }
}

/// Geometry and pixel dimensions always come from the same captured frame.
struct FaceOverlay: Equatable {
    let size: CGSize
    let boxes: [FaceBox]

    func outline(at index: Int, in bounds: CGRect) -> CGRect? {
        let rect = boxes[index].mirrored(from:size,into:bounds)
        return FaceBox.outline(rect,in:bounds)
    }
}

/// Presentation only. A result owns geometry, never an image or an
/// identity. Once continuity is lost no later face inherits its color.
struct FaceFeedback {
    static let duration = 0.75
    let size: CGSize
    let verified: Bool
    private(set) var boxes: [FaceBox]

    init?(size: CGSize, boxes: [FaceBox]) {
        let decisions = boxes.filter { $0.state != .detected }
        guard decisions.count == 1, size.width > 0, size.height > 0 else { return nil }
        self.size = size
        self.verified = decisions[0].state == .verified
        self.boxes = boxes
    }

    mutating func follow(_ faces: [Face]) {
        let image = CGRect(origin:.zero,size:size)
        let next = FaceBox.detections(faces,in:image,subject:nil,state:.detected)
        guard let prior = boxes.first(where:{ $0.state != .detected }) else {
            boxes = next
            return
        }
        // Match by overlap in both directions. A crossing, a lost track or
        // an abrupt change of scale ends the highlight, not the live feed.
        func overlaps(_ a: CGRect, _ b: CGRect) -> Bool {
            let common = a.intersection(b)
            return !common.isNull && common.width*common.height >= 0.55*max(a.width*a.height,b.width*b.height)
        }
        let candidates = next.indices.filter { overlaps(prior.rect,next[$0].rect) }
        guard candidates.count == 1, let i = candidates.first,
              !boxes.contains(where:{ $0.state == .detected && overlaps($0.rect,next[i].rect) }) else {
            boxes = next
            return
        }
        boxes = next
        boxes[i].state = prior.state
    }
}

/// A decision always needs three complete, independently timed, depth-supported
/// probes. An ambiguous foreground, a new visitor, a planar sample or a
/// time discontinuity invalidates the track.
struct AttendanceScan {
    let gallery: [[Vector]]
    private(set) var status = TrialStatus(step: .compare,instruction: "카메라를 바라봐 주세요")
    private(set) var issue: String?
    private(set) var depthCheck: DepthEvidence?
    // Display only. Pixel bounds on the upright, unmirrored video output.
    // Never use the preview to choose a visitor or decide a match.
    private(set) var boxes: [FaceBox] = []
    #if MVPASS_FACE_CHECK
    private(set) var reading = CaptureReading()
    #endif
    private var previousFace: ForegroundFace?
    private var firstProbe: Int64?
    private var lastProbe: Int64?
    private var previous: Int64?
    private var probes: [Vector] = []
    private var depthTrack = DepthTrack()
    private var narrow = NarrowTrack()
    private let quality = TrialAlignment()

    init(gallery: [[Vector]]) { self.gallery = gallery }

    // Keep the empty-scene cadence. Once tracking, don't skip the first
    // independent map at a probe deadline just because the previous
    // tracking update arrived a little late.
    static let probeSpacing: Int64 = 180
    static func shouldProcess(elapsed: Int64, sinceProbe: Int64?, collectingDepth: Bool) -> Bool {
        if elapsed >= 90 { return true }
        guard elapsed >= 65 else { return false }
        if let sinceProbe { return sinceProbe >= probeSpacing }
        return collectingDepth
    }

    func shouldProcess(elapsed: Int64, captured: Int64) -> Bool {
        Self.shouldProcess(elapsed:elapsed,sinceProbe:lastProbe.map { captured-$0 },
                           collectingDepth:narrow.active || depthCheck == .subtle)
    }

    mutating func reset(_ text: String) {
        boxes.removeAll(keepingCapacity:true)
        previousFace = nil
        firstProbe = nil
        narrow = NarrowTrack()
        depthTrack = DepthTrack()
        lastProbe = nil
        previous = nil
        probes.removeAll(keepingCapacity: true)
        status = TrialStatus(step: .compare,instruction: text)
    }

    private mutating func reject(_ reason: String, _ text: String, preserve: Bool = false) {
        issue = reason
        if preserve && !narrow.active {
            depthTrack = DepthTrack()
            status.holding = false
            status.instruction = text
        } else { reset(text) }
    }

    mutating func frame(_ faces: [Face], rgb: RgbFrame, surface: DepthSurface?,
                        now: Int64, extract: ([Float]) throws -> Vector) throws -> LocalMatch? {
        issue = nil
        depthCheck = nil
        let selected = ForegroundFace(faces,rgb:rgb,surface:surface)
        var decision = FaceBox.State.detected
        // A retry or a distance tie is not a final decision. Never reuse an
        // index after Vision returns a different detection order.
        defer {
            let image = CGRect(x:0,y:0,width:rgb.width,height:rgb.height)
            boxes = FaceBox.detections(faces,in:image,subject:selected?.detectionIndex,state:decision)
        }
        #if MVPASS_FACE_CHECK
        reading = CaptureReading(selected, count:faces.count)
        defer {
            reading.issue = issue
            reading.depth = depthCheck
            reading.probes = max(reading.probes, probes.count)
        }
        #endif
        guard let subject = selected else {
            if faces.isEmpty { reject("absent","카메라를 바라봐 주세요") }
            else { reject("multiple","인증할 분만 한 걸음 앞으로 와 주세요") }
            return nil
        }
        var face = subject.face
        if let previous, now <= previous {
            reject("clock","잠시 멈춰 주세요")
            return nil
        }
        if let lastProbe, now-lastProbe > 550 { reset("카메라를 바라봐 주세요") }
        previous = now
        // Follow a continuous walk with a bounded inter-frame displacement.
        // A gap, an ambiguous selection or a sudden scale change breaks the track.
        if let firstProbe, now-firstProbe > 1200 { reset("카메라를 바라봐 주세요") }
        if let previousFace, subject.changed(from:previousFace,singleMotion:0.28) {
            reject("motion","잠시 움직이지 말아 주세요")
            return nil
        }
        if let problem = quality.distance(face, width: rgb.width) {
            if problem == "closer", narrow.skipJitter(surface,face:face,rgb:rgb,now:now) {
                issue = problem
                status.holding = false
                return nil
            }
            reject(problem,quality.hint(problem))
            return nil
        }
        guard let pose = try? TrialPose(face) else {
            reject("landmarks","두 눈과 코가 보이도록 해 주세요",preserve: true)
            return nil
        }
        if !face.yaw.isFinite { face.yaw = 0 }
        let sampleDepth = surface?.captureEvidence(face,rgb:rgb,sideView:abs(pose.offset) >= 0.055) ?? .sparse
        let depth: DepthEvidence
        if sampleDepth == .tooSmall, let surface {
            if !narrow.active {
                // Never combine probes taken under different support requirements.
                reset("카메라를 바라봐 주세요")
                previous = now
            }
            depth = narrow.observe(surface,face:face,pose:pose,videoWidth:rgb.width,now:now)
        } else {
            if narrow.active {
                reset("카메라를 바라봐 주세요")
                previous = now
            }
            depth = depthTrack.confirm(sampleDepth,face:face,now:now)
        }
        depthCheck = depth
        switch depth {
        case .relief: break
        case .subtle:
            status.holding = false
            status.instruction = narrow.waitingForMovement ? "얼굴을 옆으로 살짝 움직여 주세요" : depth.hint
            return nil
        case .uncertain, .sparse: reject("depth",depth.hint,preserve:true); return nil
        case .tooSmall: reject("closer",depth.hint); return nil
        case .flat: reject("plane",depth.hint); return nil
        case .format: reject("format",depth.hint); return nil
        }
        previousFace = subject
        if let lastProbe, now-lastProbe < Self.probeSpacing { return nil }
        var aligned: [Float]
        do { aligned = try rgb.align(face,quality,border: .sfaceContext) }
        catch let issue as Retry {
            reject(issue.reason,quality.hint(issue.reason),preserve: ["blur","light","landmarks"].contains(issue.reason))
            return nil
        }
        defer { _ = aligned.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self,repeating: 0) } }
        do {
            #if MVPASS_FACE_CHECK
            reading.score = try TrialQuality.score(aligned)
            #else
            _ = try TrialQuality.score(aligned)
            #endif
        }
        catch let issue as Retry {
            reject(issue.reason,quality.hint(issue.reason))
            return nil
        }
        let sample = try extract(aligned)
        if firstProbe == nil { firstProbe = now }
        lastProbe = now
        probes.append(sample)
        #if MVPASS_FACE_CHECK
        reading.probes = probes.count
        #endif
        status.holding = true
        status.percent = probes.count * 100 / 3
        status.instruction = "얼굴을 확인하고 있습니다"
        guard probes.count == 3 else { return nil }
        let match = LocalMatch.identify(probes,gallery: gallery)
        decision = match.reason == .match && match.index != nil ? .verified : .rejected
        reset("카메라를 바라봐 주세요")
        return match
    }
}

/// Prefer a detailed, matched pair over a larger color frame with less depth.
struct TrialResolution: Equatable {
    let videoWidth, videoHeight, depthWidth, depthHeight: Int
    var horizontalFOV: Double = 0
    var videoFPS: Int = 0

    var isCompatible: Bool {
        videoWidth > 0 && videoHeight > 0 && depthWidth > 0 && depthHeight > 0 &&
        videoWidth * depthHeight == videoHeight * depthWidth
    }

    // Limit full BGRA processing on a kiosk. A 4K color image does not add
    // depth samples, and can starve the synchronized frames used for matching.
    var priority: (Int, Int, Int) {
        let pixels = videoWidth * videoHeight
        let detail = min(min(videoWidth,videoHeight), 2 * min(depthWidth,depthHeight))
        return (detail, depthWidth * depthHeight, pixels)
    }

    var fitsCaptureBudget: Bool {
        // Include recent square front sensors, but avoid 4K BGRA buffers.
        max(videoWidth,videoHeight) <= 2048 && videoWidth*videoHeight <= 4_194_304
    }

    // At a fixed distance apparent size depends on both the native samples
    // and the lens. Prefer a pair that resolves both planes, not digital zoom.
    var angularDetail: Double? {
        guard (45...125).contains(horizontalFOV) else { return nil }
        let span = 2*tan(horizontalFOV * .pi/360)
        return min(Double(videoWidth)/26,Double(depthWidth)/14)/span
    }

    func preferred(over other: TrialResolution) -> Bool {
        if fitsCaptureBudget != other.fitsCaptureBudget { return fitsCaptureBudget }
        if let a = angularDetail, let b = other.angularDetail, abs(a-b) > 0.0001 { return a > b }
        // Never discard measured depth detail to run a faster colour stream.
        if priority.0 == other.priority.0 && priority.1 == other.priority.1 &&
            min(videoWidth,other.videoWidth) >= 1920 && videoFPS != other.videoFPS {
            return videoFPS > other.videoFPS
        }
        return priority > other.priority
    }
}

#if os(iOS) || MVPASS_DEVICE_BENCH
import AVFoundation

func withTrialFrame(_ image: CVPixelBuffer, enrollment: Bool, motionCheck: Bool = false,
                    detail: (DetailOutcome) -> Void = { _ in },
                    _ body: ([Face],RgbFrame) throws -> Void) throws {
    try withVisionFrame(image,retryMirrored:true,enrollment:enrollment,alignToEyes:true,motionCheck:motionCheck,
                        retryGeometry:TrialAlignment().retryGeometry,rules:TrialAlignment(),detail:detail,body)
}
#endif

#if os(iOS)

private typealias TrialFormats = (video: AVCaptureDevice.Format, depth: AVCaptureDevice.Format,
                                 resolution: TrialResolution)

// Use the capture pipeline's exact requirements for the signed iPad sync.
// Enumerating formats does not start a session, capture frames or prompt for access.
func supportsTrialDepth() -> Bool {
    guard let camera = AVCaptureDevice.default(.builtInTrueDepthCamera, for: .video, position: .front)
    else { return false }
    return trialFormats(camera) != nil
}

private func trialFormats(_ camera: AVCaptureDevice) -> TrialFormats? {
    var selected: TrialFormats?
    let current = camera.activeFormat
    for image in camera.formats {
        let size = CMVideoFormatDescriptionGetDimensions(image.formatDescription)
        let type = CMFormatDescriptionGetMediaSubType(image.formatDescription)
        // Prefer common camera formats that support full-size BGRA output.
        guard image == current || ((type == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ||
            type == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange) &&
            FaceVideo.duration(image) != nil)
        else { continue }
        for depth in image.supportedDepthDataFormats {
            let sub = CMFormatDescriptionGetMediaSubType(depth.formatDescription)
            guard sub == kCVPixelFormatType_DepthFloat16 || sub == kCVPixelFormatType_DepthFloat32 else { continue }
            let map = CMVideoFormatDescriptionGetDimensions(depth.formatDescription)
            let pair = TrialResolution(videoWidth:Int(size.width),videoHeight:Int(size.height),
                                       depthWidth:Int(map.width),depthHeight:Int(map.height),
                                       horizontalFOV:Double(image.videoFieldOfView),videoFPS:FaceVideo.fps(image))
            guard pair.isCompatible, pair.fitsCaptureBudget || image == current else { continue }
            if let best = selected, !pair.preferred(over:best.resolution) { continue }
            selected = (image,depth,pair)
        }
    }
    return selected
}

private func configureTrialFormats(_ camera: AVCaptureDevice) throws {
    guard let selected = trialFormats(camera) else { throw Retry("depth") }
    try camera.lockForConfiguration()
    defer { camera.unlockForConfiguration() }
    camera.activeFormat = selected.video
    guard camera.activeFormat.supportedDepthDataFormats.contains(selected.depth) else { throw Retry("depth") }
    camera.activeDepthDataFormat = selected.depth
    FaceVideo.setRate(camera)
}

/// The kiosk pilot and standalone camera use the same synchronized TrueDepth
/// format and orientation. Neither accepts unsynchronized color-only frames.
func trialSynchronizer(session: AVCaptureSession, video: AVCaptureVideoDataOutput,
                       depth: AVCaptureDepthDataOutput) throws -> AVCaptureDataOutputSynchronizer {
    guard let camera = AVCaptureDevice.default(.builtInTrueDepthCamera, for: .video, position: .front)
    else { throw Retry("depth") }
    let input = try AVCaptureDeviceInput(device: camera)
    video.alwaysDiscardsLateVideoFrames = true
    depth.alwaysDiscardsLateDepthData = true
    depth.isFilteringEnabled = false
    session.beginConfiguration()
    defer { session.commitConfiguration() }
    guard session.canAddInput(input) else { throw Retry("camera") }
    session.addInput(input)
    do { try configureTrialFormats(camera) }
    catch { session.removeInput(input); throw error }
    video.automaticallyConfiguresOutputBufferDimensions = false
    video.deliversPreviewSizedOutputBuffers = false
    guard session.canAddOutput(video) else { session.removeInput(input); throw Retry("camera") }
    session.addOutput(video)
    video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    guard session.canAddOutput(depth) else {
        session.removeOutput(video); session.removeInput(input); throw Retry("depth")
    }
    session.addOutput(depth)
    do {
        guard let imageLink = video.connection(with: .video), let depthLink = depth.connection(with: .depthData)
        else { throw Retry("depth") }
        guard camera.activeDepthDataFormat != nil else { throw Retry("depth") }
        // Both outputs must sample the same orientation, even when the
        // device moves while the session is being configured.
        let angle: CGFloat
        if #available(iOS 17, *) {
            let rotation = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
            angle = rotation.videoRotationAngleForHorizonLevelCapture
        } else { angle = 0 }
        for link in [imageLink, depthLink] {
            link.isEnabled = true
            if link.isVideoMirroringSupported {
                link.automaticallyAdjustsVideoMirroring = false
                link.isVideoMirrored = false
            }
            if #available(iOS 17, *) {
                guard link.isVideoRotationAngleSupported(angle) else { throw Retry("depth") }
                link.videoRotationAngle = angle
            } else if link.isVideoOrientationSupported { link.videoOrientation = .portrait }
            else { throw Retry("depth") }
        }
        return AVCaptureDataOutputSynchronizer(dataOutputs: [video,depth])
    } catch {
        session.removeOutput(depth)
        session.removeOutput(video)
        session.removeInput(input)
        throw error
    }
}

func withDepthSurface(_ depth: AVDepthData, body: (DepthSurface?) throws -> Void) rethrows {
    let converted = depth.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
    let buffer = converted.depthDataMap
    guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_DepthFloat32,
          CVPixelBufferLockBaseAddress(buffer,.readOnly) == kCVReturnSuccess else { try body(nil); return }
    defer { CVPixelBufferUnlockBaseAddress(buffer,.readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(buffer) else { try body(nil); return }
    let height = CVPixelBufferGetHeight(buffer)
    let stride = CVPixelBufferGetBytesPerRow(buffer) / MemoryLayout<Float>.stride
    let pixels = UnsafeBufferPointer(start: base.assumingMemoryBound(to: Float.self),count: height*stride)
    try body(DepthSurface(width: CVPixelBufferGetWidth(buffer),height: height,stride: stride,pixels: pixels,
                          absolute:converted.depthDataAccuracy == .absolute))
}
#endif
