import XCTest
@testable import FacePassCore

final class MemberPadTests: XCTestCase {
    func testApplicationFieldsAreSeparateFromLogin() {
        var name = MemberPad(field:"text",initial:"",korean:true)
        XCTAssertEqual(name.layout,.hangul)
        for key in "ㅎㅗㅇㄱㅣㄹㄷㅗㅇ" { name.press(String(key)) }
        XCTAssertEqual(name.response,"홍길동")
        name.press("⌫")
        XCTAssertEqual(name.response,"홍길도")
        XCTAssertFalse(name.ready)
        XCTAssertNil(MemberPad().response)
        var phone = MemberPad(field:"phone",initial:"",korean:false)
        for key in "010-1234-56789가" { phone.press(String(key)) }
        XCTAssertEqual(phone.response,"01012345678")
        XCTAssertFalse(phone.rows.joined().contains("ABC"))
        var ticket = MemberPad(field:"secret",initial:"",korean:false)
        for _ in 0..<13 { ticket.press("1") }
        XCTAssertEqual(ticket.display,String(repeating:"•",count:12))
        ticket.press("지우기")
        XCTAssertEqual(ticket.response,"")
        var number = MemberPad(field:"number",initial:"",korean:false)
        for key in "-2.5." { number.press(String(key)) }
        XCTAssertEqual(number.response,"-2.5")
        var quantity = MemberPad(field:"integer",initial:"12",korean:true)
        quantity.press("3")
        XCTAssertEqual(quantity.response,"3")
        XCTAssertEqual(MemberPad(field:"email",initial:"",korean:true).layout,.letters)
    }

    func testStepsMaskAndExit() {
        var pad = MemberPad()
        func enter(_ text: String) { for c in text { pad.press(String(c)) } }
        enter("!ㄱ ")
        pad.advance()
        XCTAssertFalse(pad.secret)
        pad.press("⇧")
        enter("K")
        XCTAssertFalse(pad.shifted)
        pad.press("123")
        XCTAssertEqual(pad.rows.count,4)
        enter("001")
        pad.advance()
        XCTAssertTrue(pad.secret)
        XCTAssertFalse(pad.ready)
        pad.consume { _,_ in XCTFail("empty password") }
        enter("7!")
        XCTAssertEqual(pad.display,"••")
        pad.back()
        XCTAssertEqual(pad.display,"K001")
        pad.press("⌫")
        pad.advance()
        XCTAssertFalse(pad.ready)
        enter("ㅂㅣㅁㅣㄹ")
        pad.press("공백")
        enter("ㄱㅏㅂㅅㅇㅣㄱㅘㅏ")
        pad.press("⌫")
        var count = 0
        pad.consume { id, password in
            XCTAssertEqual(id,"K00")
            XCTAssertEqual(password,"비밀 값이과")
            count += 1
        }
        pad.consume { _,_ in XCTFail("repeated submit") }
        XCTAssertEqual(count,1)
        XCTAssertFalse(pad.secret)
        XCTAssertEqual(pad.display,"")
    }

    func testLimitsAndLayouts() {
        var pad = MemberPad()
        for _ in 0..<66 { pad.press("a") }
        XCTAssertEqual(pad.display.count,64)
        pad.advance()
        var symbols = Set<String>()
        for key in ["ABC","⇧","123","#+=","한글"] {
            pad.press(key)
            symbols.formUnion(pad.rows.flatMap { $0 })
        }
        for c in 33...126 { XCTAssertTrue(symbols.contains(String(UnicodeScalar(c)!))) }
        XCTAssertTrue(symbols.contains("공백"))
        for _ in 0..<260 { pad.press("a") }
        XCTAssertEqual(pad.display,String(repeating:"•",count:256))
        pad = MemberPad()
        XCTAssertFalse(pad.secret)
        XCTAssertFalse(pad.ready)
        XCTAssertEqual(pad.layout,.letters)
        XCTAssertEqual(pad.display,"")
    }
}
