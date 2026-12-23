import XCTest
@testable import FacePassCore

final class AttendanceTests: XCTestCase {
    func testEventListKeepsKoreanTimeAcrossLanguagesAndDayBoundaries() {
        for locale in ["ko-KR","en-US","zh-CN","ja-JP"] {
            let format = KioskTime.Schedule(locale:locale)
            let same = format.label(start:0,end:3600)
            XCTAssertTrue(same.hasSuffix("09:00 – 10:00"))
            let overnight = format.label(start:53000,end:55000)
            XCTAssertTrue(overnight.contains("1.1 ") && overnight.contains("1.2 "))
            XCTAssertEqual(format.label(start:0,end:3600),same)
        }
    }

    private var verified: [String:Any] {
        ["action":"verified","grant":String(repeating:"a",count:64),
         "issued_at":Int64(1000),"seconds":Int64(300)]
    }

    func testMemberDeadlineCountsTransitAndEarlyExpiryEvenAfterClockChanges() throws {
        var reply = verified
        reply["expires_at"] = Int64(1299)
        let grant = try XCTUnwrap(DeskGrant(reply,sent:100,uptime:2100,wall:1000500))
        XCTAssertEqual(grant.remaining(uptime:2100,wall:1000500),297000)
        XCTAssertEqual(grant.remaining(uptime:298100,wall:900000),1000)
        XCTAssertEqual(grant.remaining(uptime:299100,wall:900000),0)
        XCTAssertEqual(grant.remaining(uptime:2100,wall:1299000),0)
        XCTAssertEqual(grant.remaining(uptime:2000,wall:1000000),0)
        let raw = try JSONSerialization.data(withJSONObject:verified)
        let decoded = try JSONSerialization.jsonObject(with:raw) as? [String:Any]
        let old = try XCTUnwrap(DeskGrant(decoded,sent:0,uptime:100,wall:1004000))
        XCTAssertEqual(old.remaining(uptime:100,wall:1000000),296000)
    }

    func testMemberRejectsMalformedExpiredOrUnexpectedReplies() {
        let bad: [(String, Any)] = [
            ("action","attended"), ("grant",String(repeating:"x",count:64)),
            ("grant",String(repeating:"a",count:63)), ("seconds",Int64(301)), ("seconds",Int64(0)),
            ("issued_at",Int64.max), ("expires_at",Int64(999)), ("expires_at",Int64(1301)), ("expires_at","1300")
        ]
        for (key,value) in bad {
            var reply = verified
            reply[key] = value
            XCTAssertNil(DeskGrant(reply,sent:0,uptime:10,wall:1000000))
        }
        XCTAssertNil(DeskGrant(verified,sent:0,uptime:300000,wall:1000000))
        XCTAssertNil(DeskGrant(verified,sent:0,uptime:0,wall:1300000))
        XCTAssertNil(DeskGrant(nil,sent:0,uptime:0,wall:1000000))
    }

    func testCameraRequiresConsecutiveMatchingQRsInOneVisit() {
        let a = "MVP1." + String(repeating:"a",count:43)
        let b = "MVP1." + String(repeating:"b",count:43)
        var check = QRConfirmation()
        XCTAssertNil(check.confirm(a,at:0))
        XCTAssertNil(check.confirm(nil,at:120))
        XCTAssertNil(check.confirm(a,at:240))
        XCTAssertNil(check.confirm(b,at:360))
        XCTAssertEqual(check.confirm(b,at:480), b)
        XCTAssertNil(check.confirm(b,at:600))
        XCTAssertNil(check.confirm(b,at:600))
        XCTAssertNil(check.confirm(b,at:720))
        XCTAssertNil(check.confirm(b,at:1221))
        XCTAssertNil(check.confirm("invalid",at:1341))
        XCTAssertNil(check.confirm(b,at:1461))
        check = QRConfirmation()
        XCTAssertNil(check.confirm(b,at:1581))
        XCTAssertEqual(check.confirm(b,at:2081), b)
    }

    func testEnhancedQRCanBeConfirmedButDoesNotTriggerAChainOfRetries() {
        let a = "MVP1." + String(repeating:"a",count:43)
        let b = "MVP1." + String(repeating:"b",count:43)
        var check = QRConfirmation()
        XCTAssertNil(check.confirm(a,at:0,regularRetry:true))
        XCTAssertTrue(check.retryNext)
        XCTAssertNil(check.confirm(b,at:120))
        XCTAssertFalse(check.retryNext)
        XCTAssertNil(check.confirm(a,at:360,regularRetry:true))
        XCTAssertTrue(check.retryNext)
        XCTAssertEqual(check.confirm(a,at:480), a)
        XCTAssertFalse(check.retryNext)
    }

    func testUntestedCameraDoesNotReportAWorkingCameraOrFault() {
        for state in [CameraCheck.standby, .ready, .failed] {
            XCTAssertEqual(state.health(overheating:true,memoryPressure:true), "thermal")
            XCTAssertEqual(state.health(overheating:false,memoryPressure:true), "memory")
        }
        XCTAssertEqual(CameraCheck.standby.health(overheating:false,memoryPressure:false), "standby")
        XCTAssertEqual(CameraCheck.ready.health(overheating:false,memoryPressure:false), "ok")
        XCTAssertEqual(CameraCheck.ready.afterStop, .standby)
        XCTAssertEqual(CameraCheck.failed.afterStop.health(overheating:false,memoryPressure:false), "camera")
    }

    func testContractAloneCannotAuthorizeCameraAccess() {
        for mask in 0..<8 {
            let contracted = mask & 4 != 0
            let fields = ["qr":mask & 1 != 0, "login":mask & 2 != 0, "face":false]
            let legacy = AttendanceOptions(fields, includesFace:contracted)
            XCTAssertEqual(legacy.showsFace, contracted)
            XCTAssertEqual(legacy.available, mask != 0)
            XCTAssertFalse(legacy.face)
        }
        let pending = AttendanceOptions(["face_status":"model", "face":false])
        XCTAssertTrue(pending.showsFace && !pending.face)
        XCTAssertTrue(pending.faceNotice.contains("설정"))
        let approved = AttendanceOptions(["face_status":"ready","face":true])
        XCTAssertTrue(approved.showsFace && approved.face)
    }

    func testClubCombinationsRequireAMember() {
        for mask in 0..<16 {
            let login = mask & 1 != 0, qr = mask & 2 != 0
            let room = mask & 4 != 0, allowed = mask & 8 != 0
            let options = AttendanceOptions(["login":login,"qr":qr,"clubs":allowed,"kinds":room ? ["room"] : []])
            XCTAssertEqual(options.shortcuts.contains(.clubs),allowed && (login || qr))
            XCTAssertEqual(options.guestDesk,room)
            XCTAssertFalse(options.methods(for:.clubs).contains(.guest))
            if room { XCTAssertTrue(options.methods(for:.room).contains(.guest)) }
        }
    }

    func testKoreanDayBoundary() {
        // 2026-12-31 15:00 UTC is midnight of January 1 in Korea.
        let midnight: Int64 = 1_798_729_200
        XCTAssertEqual(KioskTime.checkIn(midnight - 1), "12월 31일 23:59:59")
        XCTAssertEqual(KioskTime.checkIn(midnight), "1월 1일 00:00:00")
        XCTAssertEqual(KioskTime.validUntil(midnight), "2027년 1월 1일 00:00")
        let date = Date(timeIntervalSince1970: Double(midnight + 62))
        XCTAssertEqual(KioskTime.clock(date), "00:01")
        XCTAssertEqual(KioskTime.clock(date, seconds: true), "00:01:02")
    }

    func testAccessOptionsAndInput() {
        XCTAssertFalse(AttendanceOptions().available)
        let options = AttendanceOptions(["login":true,"site":"센터","organization":"센터"])
        XCTAssertEqual(options.heading, "센터")
        XCTAssertTrue(options.login)
        XCTAssertFalse(options.qr)
        XCTAssertTrue(AttendanceOptions.validLogin("member.12_3-4"))
        XCTAssertFalse(AttendanceOptions.validLogin("abc\n"))
        XCTAssertFalse(AttendanceOptions.validLogin(String(repeating: "a",count: 65)))
        let code = "MVP1." + String(repeating: "-",count: 43)
        XCTAssertTrue(AttendanceOptions.isCode(code))
        XCTAssertFalse(AttendanceOptions.isCode(code + "\n"))
        XCTAssertFalse(AttendanceOptions.isCode("https://mvpass.kr"))
    }

    func testApplicationMethodsMatchFeatureCombinations() {
        let kinds = ["room", "visitor", "item"]
        for mask in 0..<64 {
            let selected = kinds.enumerated().compactMap { mask & (1 << $0.offset) != 0 ? $0.element : nil }
            let login = mask & 8 != 0
            let qr = mask & 16 != 0
            let options = AttendanceOptions(["login":login,"qr":qr,"face":mask & 32 != 0,
                                             "kinds":selected + selected + ["unknown","history"]])
            XCTAssertEqual(options.shortcuts.map(\.rawValue),selected)
            XCTAssertEqual(options.entryMethods.contains(.guest),!selected.isEmpty)
            XCTAssertEqual(options.entryMethods.contains(.login),login && !selected.isEmpty)
            XCTAssertEqual(options.entryMethods.contains(.qr),qr && !selected.isEmpty)
            XCTAssertEqual(options.face,mask & 32 != 0)
            XCTAssertEqual(options.available,login || qr || options.face || !selected.isEmpty)
        }
    }

    func testWelcomeUsesInstitutionAndMenuTimesOut() {
        XCTAssertEqual(AttendanceOptions(["organization":"이페이스","site":"테스트"]).welcomeName,"이페이스")
        XCTAssertEqual(AttendanceOptions(["site":"센터"]).welcomeName,"센터")
        XCTAssertEqual(AttendanceOptions().welcomeName,"MovePass")
        XCTAssertEqual(AttendanceStep.home.interval,0)
        XCTAssertEqual(AttendanceStep.menu.interval,60)
    }

    func testResultAndTimeout() {
        XCTAssertEqual(AttendanceStep.login.interval,60)
        XCTAssertEqual(AttendanceStep.qr.interval,60)
        let data: [String:Any] = ["action":"attended","moment":Int64(5),"name":"홍길동","affiliation":"정기 회원"]
        let answer = AttendanceStep.answer(data,qr:false)
        XCTAssertEqual(answer,.done("출석 완료","홍길동님 (정기 회원)",5))
        XCTAssertEqual(answer.interval,5)
        XCTAssertEqual(AttendanceStep.answer(["action":"invalid","name":"홍길동"],qr:false),
                       .error("아이디 또는 비밀번호를 확인해 주세요."))
        XCTAssertNotEqual(AttendanceStep.answer(nil,qr:true),answer)
    }
}
