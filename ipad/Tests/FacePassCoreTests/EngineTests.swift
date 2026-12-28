import XCTest
@testable import FacePassCore

private struct Fixture: Decodable {
    struct Case: Decodable { let a, b: Double; let time: Int64; let reason: String }
    let model: Profile
    let cases: [Case]
}

private final class TestModels: Models {
    var score = 0.2
    var calls = 0
    func live(_ frames: [[Float]]) -> Double { XCTAssertEqual(frames.count, 3); return score }
    func extract(_ rgb: [Float]) throws -> Vector { calls += 1; return try vector() }
}

private func vector(_ a: Double = 1) throws -> Vector {
    var v = [Float](repeating: 0, count: dim)
    v[0] = Float(a)
    v[1] = Float(sqrt(1-a*a))
    return try Vector(v)
}

final class EngineTests: XCTestCase {
    private func fixture() throws -> Fixture {
        let base = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Fixture.self, from: Data(contentsOf: base.appendingPathComponent("common/synthetic.json")))
    }

    func testSharedCases() throws {
        let f = try fixture()
        for c in f.cases {
            let people = [
                Person(id: "a", start: 10, end: 20, vectors: Array(repeating: try vector(c.a), count: 3)),
                Person(id: "b", start: 1, end: 30, vectors: Array(repeating: try vector(c.b), count: 3))
            ]
            let gallery = try Gallery(workplace: "site", profile: f.model, people: people)
            XCTAssertEqual(gallery.identify(try vector(), now: c.time).reason, c.reason)
            XCTAssertThrowsError(try Gallery(workplace: "site", profile: f.model, people: people+people))
        }
        let gallery = try Gallery(workplace: "site", profile: f.model, people: [])
        XCTAssertEqual(gallery.identify(try vector(), now: 1).reason,"unknown")
    }

    func testEncoding() throws {
        XCTAssertThrowsError(try Vector([]))
        XCTAssertThrowsError(try Vector(Array(repeating: 0, count: dim)))
        XCTAssertThrowsError(try Vector(Array(repeating: .nan, count: dim)))
        XCTAssertThrowsError(try Vector(encoded: "AAAA"))
        let v = try vector(0.6)
        XCTAssertEqual(v.similarity(try Vector(encoded: v.encoded)), 1, accuracy: 1e-6)
        XCTAssertTrue(try vector().encoded.hasPrefix("AACAPw"))
    }

    func testGeometryQualityAndContinuity() throws {
        let p = try fixture().model
        let model = TestModels()
        let capture = try Capture(p,model)
        let face = Face(center: Point(x: 60,y: 60),width: 80,yaw: 0,marks: p.points)
        let bytes = Array(repeating: [UInt8](arrayLiteral: 0,0,255,255,255,255,0,255),count: 7200).flatMap { $0 }
        try bytes.withUnsafeBufferPointer { buf in
            let rgb = RgbFrame(width: 120,height: 120,stride: 480,pixels: buf)
            let aligned = try rgb.align(face,p)
            XCTAssertEqual(Array(aligned.prefix(6)), [1,-1,-1,-1,1,1])
            let close = Face(center: face.center, width: 10, yaw: 0, marks: face.marks)
            XCTAssertThrowsError(try rgb.align(close,p))
            func add(_ t: Int64) throws -> Scan? { try capture.accept([face],frame: rgb,ms: t) }
            XCTAssertEqual(capture.progress,0)
            XCTAssertNil(try add(1))
            XCTAssertEqual(capture.progress,33)
            XCTAssertThrowsError(try capture.accept([face,face],frame: rgb,ms: 2))
            XCTAssertEqual(capture.progress,0)
            for t: Int64 in [101,201,501,601] { XCTAssertNil(try add(t)) }
            XCTAssertThrowsError(try add(701)) { XCTAssertEqual(($0 as? Retry)?.reason,"spoof") }
            XCTAssertEqual(model.calls,0)
            model.score = 1
            for t: Int64 in [801,850,901] { XCTAssertNil(try add(t)) }
            XCTAssertEqual(capture.progress,66)
            XCTAssertEqual(try add(1001)?.spanMs,200)
            XCTAssertEqual(capture.progress,0)
            XCTAssertEqual(model.calls,1)
        }
        for color: UInt8 in [0,119] {
            try Array(repeating: color, count: 57600).withUnsafeBufferPointer { buf in
                let rgb = RgbFrame(width: 120,height: 120,stride: 480,pixels: buf)
                XCTAssertThrowsError(try rgb.align(face,p))
            }
        }
    }

    func testProductionDistanceKeepsProfileRatios() throws {
        let profile = try fixture().model
        let width = 1280
        func issue(_ ratio: Double) -> String? {
            let face = Face(center:Point(x:600,y:450),width:ratio * Double(width),yaw:0,marks:[])
            return profile.distance(face,width:width)
        }
        XCTAssertEqual(issue(profile.minFace - 0.001),"closer")
        XCTAssertNil(issue(profile.minFace))
        XCTAssertNil(issue(profile.maxFace))
        XCTAssertEqual(issue(profile.maxFace + 0.001),"farther")
        XCTAssertEqual(issue(.nan),"closer")
    }

    func testRestoresMirroredObservationsBeforeSampling() throws {
        // Use asymmetric points, tilt and a face well away from the center.
        let points = [Point(x:84,y:92),Point(x:119,y:99),Point(x:107,y:117),
                      Point(x:86,y:127),Point(x:113,y:132)]
        let retry = Face(center:Point(x:102,y:110),width:80,yaw:15,marks:points,height:96)
        let partial = Face(center:Point(x:217,y:110),width:79,yaw:.nan,marks:[])
        for first in [[],[partial]] {
            let matches = Face.recoveringLandmarks(first,imageWidth:320) { [retry] }
            XCTAssertEqual(matches.count,1)
            let face = try XCTUnwrap(matches.first)
            XCTAssertEqual(face.center.x,218)
            XCTAssertEqual(face.center.y,110)
            XCTAssertEqual(face.width,80)
            XCTAssertEqual(face.height,96)
            XCTAssertEqual(face.yaw,-15)
            XCTAssertEqual(face.marks.map(\.x),[201,236,213,207,234])
            XCTAssertEqual(face.marks.map(\.y),[99,92,117,132,127])
            XCTAssertEqual(try XCTUnwrap(face.noseOffset), -(try XCTUnwrap(retry.noseOffset)),accuracy:1e-10)
        }
    }

    func testMirroredRetryCannotChooseAnotherFace() {
        let landmarks = [Point(x:20,y:25),Point(x:60,y:25),Point(x:45,y:40),
                         Point(x:26,y:55),Point(x:54,y:55)]
        let one = Face(center:Point(x:40,y:40),width:70,yaw:12,marks:landmarks)
        let partial = Face(center:one.center,width:70,yaw:.nan,marks:[])
        for detected in [[one],[partial,one]] {
            let result = Face.recoveringLandmarks(detected,imageWidth:320) {
                XCTFail("Only an absent face or unusable landmarks permit a retry")
                return []
            }
            XCTAssertEqual(result.count,detected.count)
        }
        XCTAssertTrue(Face.recoveringLandmarks([],imageWidth:320) { [] }.isEmpty)
        XCTAssertNil(Face.recoveringLandmarks([partial],imageWidth:320) { [] }.first?.noseOffset)
        XCTAssertEqual(Face.recoveringLandmarks([],imageWidth:320) { [one,one] }.count,2)
        // x = 40 in the mirrored frame restores to x = 280, a different location.
        XCTAssertEqual(Face.recoveringLandmarks([partial],imageWidth:320) { [one] }.count,2)
    }

    func testMirroredGroupUsesRawDepthCoordinatesAndRetainsMissingFaces() throws {
        let points = [Point(x:20,y:25),Point(x:60,y:25),Point(x:45,y:40),
                      Point(x:26,y:55),Point(x:54,y:55)]
        let right = Face(center:Point(x:40,y:40),width:70,yaw:12,marks:points,originalEyeSpan:40)
        let left = Face(center:Point(x:245,y:45),width:65,yaw:-5,marks:[],originalEyeSpan:24)
        let original = Face(center:Point(x:281,y:40),width:71,yaw:.nan,marks:[],originalEyeSpan:36)
        for first in [[],[original]] {
            let found = Face.recoveringLandmarks(first,imageWidth:320) { [left,right] }
            XCTAssertEqual(found.count,2)
            let a = try XCTUnwrap(found.first { $0.center.x == 280 })
            let b = try XCTUnwrap(found.first { $0.center.x == 75 })
            XCTAssertEqual(a.marks.map(\.x),[260,300,275,266,294])
            XCTAssertEqual(a.yaw,-12)
            XCTAssertEqual(a.originalEyeSpan,first.isEmpty ? 40 : 36)
            XCTAssertEqual(b.originalEyeSpan,24)
            XCTAssertNil(b.noseOffset)
        }
        let missing = Face(center:Point(x:160,y:40),width:72,yaw:0,marks:[])
        let all = Face.recoveringLandmarks([missing],imageWidth:320) { [right,left] }
        XCTAssertEqual(all.map(\.center.x).sorted(),[75,160,280])
    }

    func testPoseRetryKeepsOriginalLandmarksAndDistinctBystanders() {
        let primary = Face(center:Point(x:65,y:90),width:74,yaw:5,marks:[],confidence:0.9)
        let same = Face(center:Point(x:66,y:89),width:74,yaw:4,marks:[],confidence:0.8)
        let far = Face(center:Point(x:214,y:94),width:58,yaw:-3,marks:[])
        let group = primary.addingOtherDetections([far,same])
        XCTAssertEqual(group.map(\.center.x),[214,65])
        XCTAssertEqual(group.last?.confidence,primary.confidence)
        XCTAssertEqual(primary.addingOtherDetections([same,same]).count,3)
        XCTAssertEqual(primary.addingOtherDetections([far]).count,2)
    }

    func testNativeRecoveryRestoresEdgesWithoutChangingPoseOrDistance() throws {
        let rules = try fixture().model
        for x in [130.0,190.0] {
            for y in [180.0,300.0] {
                let points = rules.points.map { Point(x:$0.x+x-56,y:$0.y+y-56) }
                let center = Point(x:x,y:y)
                let first = Face(center:center,width:80,yaw:-20,marks:Array(points.prefix(4)),
                                 height:96,pitch:5,confidence:0.8)
                var calls = 0, stage = DetailOutcome.primary
                let recovered = FaceWindow.refine([first],width:320,height:480,rules:rules,report:{ stage = $0 }) { region in
                    calls += 1
                    XCTAssertEqual(region.side,260)
                    XCTAssertEqual(region.left,Int(x)-130)
                    XCTAssertEqual(region.top,Int(y)-130)
                    func local(_ p: Point) -> Point {
                        Point(x:p.x-Double(region.left),y:p.y-Double(region.top))
                    }
                    return [Face(center:local(center),width:83,yaw:-25,marks:points.map(local),
                                 height:94,pitch:3,confidence:0.9)]
                }
                let face = try XCTUnwrap(recovered.first)
                XCTAssertEqual(calls,1)
                XCTAssertEqual(stage,.recovered)
                XCTAssertEqual(face.marks.map(\.x),points.map(\.x))
                XCTAssertEqual(face.marks.map(\.y),points.map(\.y))
                XCTAssertEqual(face.width,80)
                XCTAssertEqual(face.height,96)
                XCTAssertEqual(face.yaw,-20)
                XCTAssertEqual(face.pitch,5)
                XCTAssertNoThrow(try RgbFrame.transform(face,rules))
                for good in [[face],[first,face],[]] {
                    let skipped = FaceWindow.refine(good,width:320,height:480,rules:rules) { _ in
                        XCTFail("Unexpected second look")
                        return []
                    }
                    XCTAssertEqual(skipped.count,good.count)
                }
            }
        }
    }

    func testNativeDetailRejectsConflictsAndInvalidGeometry() throws {
        let rules = try fixture().model
        let marks = rules.points.map { Point(x:$0.x+74,y:$0.y+74) }
        let first = Face(center:Point(x:130,y:130),width:80,yaw:20,marks:Array(marks.prefix(4)),confidence:1)
        var second = Face(center:first.center,width:80,yaw:20,marks:marks,confidence:1)
        func check(_ candidates: [Face]) -> DetailOutcome {
            var stage = DetailOutcome.primary
            let result = FaceWindow.refine([first],width:320,height:320,rules:rules,report:{ stage = $0 }) { _ in candidates }
            if stage == .conflict { XCTAssertGreaterThan(result.count,1) }
            else { XCTAssertNil(result.first?.noseOffset) }
            return stage
        }
        XCTAssertEqual(check([]),.unresolved)
        XCTAssertEqual(check([second,second]),.conflict)
        XCTAssertEqual(check([Face(center:Point(x:168,y:130),width:80,yaw:20,marks:marks)]),.conflict)
        second.confidence = 0.5
        XCTAssertEqual(check([second]),.unresolved)
        second.confidence = 1
        second.yaw = -25
        XCTAssertEqual(check([second]),.unresolved)
        XCTAssertNil(FaceWindow(first,width:450,height:320,rules:rules))
        let outside = Face(center:Point(x:12,y:130),width:80,yaw:20,marks:first.marks)
        XCTAssertNil(FaceWindow(outside,width:320,height:320,rules:rules))
        let partial = Face.recoveringLandmarks([],imageWidth:320) { [first] }
        XCTAssertEqual(partial.first?.center.x,190)
        XCTAssertEqual(partial.first?.yaw,-20)
        XCTAssertNil(partial.first?.noseOffset)
    }

    func testEnrollment() throws {
        let p = try fixture().model
        let flow = Enrollment(p)
        func pose(_ angle: Double, _ offset: Double) -> Face {
            var points = p.points
            points[2] = Point(x: points[2].x+offset,y: points[2].y)
            return Face(center: Point(x: 60,y: 60),width: 80,yaw: angle,marks: points)
        }
        func take(_ face: Face, _ a: Double = 1) throws -> [Scan]? {
            let yaw = try flow.oriented(face).yaw
            let shot = Scan(vector: try vector(a),live: 1,yaw: yaw,spanMs: 200)
            return try flow.add(shot,face: face)
        }
        XCTAssertFalse(flow.accepts(.nan))
        XCTAssertTrue(flow.accepts(0))
        XCTAssertNil(try take(pose(0,1)))
        XCTAssertEqual(try flow.oriented(pose(20,4)).yaw,-20)
        XCTAssertEqual(try flow.oriented(pose(-20,-2)).yaw,20)
        XCTAssertThrowsError(try take(pose(20,1)))
        XCTAssertThrowsError(try take(pose(20,-2)))
        XCTAssertThrowsError(try take(pose(20,4),0))
        XCTAssertEqual(flow.count,1)
        XCTAssertNil(try take(pose(20,4)))
        XCTAssertThrowsError(try take(pose(-20,4)))
        XCTAssertThrowsError(try take(pose(-20,-2),0))
        XCTAssertEqual(flow.count,2)
        XCTAssertEqual(try take(pose(-20,-2))?.count,3)
    }
}
