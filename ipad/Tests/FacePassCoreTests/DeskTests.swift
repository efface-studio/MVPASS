import XCTest
@testable import FacePassCore

final class DeskTests: XCTestCase {
    func testNativeFormAndExpiry() throws {
        let field: [String:Any] = ["key":"consent","label":"동의","hint":"","initial":"","type":"check","options":[],"required":true]
        var page: [String:Any] = ["title":"접수","detail":"","fields":[field],"actions":[],"finished":false]
        func read() -> DeskPage? { DeskPage.read(["action":"desk","page":page]) }
        let form = try XCTUnwrap(read())
        XCTAssertEqual(form.missing(form.defaults),"동의")
        XCTAssertNil(form.missing(["consent":"확인"]))
        page["fields"] = [field,field]
        XCTAssertNil(read())
        page["fields"] = []
        page["ticket"] = "123456789012"
        XCTAssertNil(read())
        page["finished"] = true
        XCTAssertNotNil(read())
        XCTAssertEqual(AttendanceStep.desk.interval,60)
        XCTAssertEqual(AttendanceStep.receipt(true).interval,25)
        XCTAssertTrue(AttendanceOptions(["kinds":["room"]]).available)
        XCTAssertFalse(AttendanceOptions(["kinds":["unrecognized"]]).available)
    }
}
