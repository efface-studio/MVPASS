import XCTest
@testable import FacePassCore

final class AttendanceTests: XCTestCase {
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
