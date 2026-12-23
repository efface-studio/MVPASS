import XCTest
@testable import FacePassCore

final class DeskTests: XCTestCase {
    func testShortcutsUseOnlyOfferedNavigation() {
        let options = AttendanceOptions(["kinds":["item","unknown","visitor","item","room"]])
        XCTAssertEqual(options.shortcuts,[.room,.visitor,.item])
        func option(_ name: String, _ id: String, submit: Bool = false) -> DeskPage.Action {
            DeskPage.Action(label:name,detail:"",command:id,submit:submit)
        }
        func home(_ actions: [DeskPage.Action]) -> DeskPage {
            DeskPage(title:"현장 접수",detail:"",fields:[],actions:actions,finished:false,ticket:nil)
        }
        let menu = home([option("행사 신청","event"),option("장소 대관","room"),option("접수번호로 조회","find")])
        XCTAssertEqual(DeskShortcut.visitor.command(on:menu,member:false),"event")
        XCTAssertEqual(DeskShortcut.room.command(on:menu,member:true),"room")
        XCTAssertNil(DeskShortcut.item.command(on:menu,member:false))
        XCTAssertNil(DeskShortcut.history.command(on:menu,member:true))
        XCTAssertEqual(DeskShortcut.history.command(on:menu,member:false),"find")
        XCTAssertEqual(DeskShortcut.history.command(on:home([option("내 신청 내역","mine")]),member:true),"mine")
        XCTAssertNil(DeskShortcut.item.command(on:home([option("물품 대여","create",submit:true)]),member:false))
        XCTAssertNil(DeskShortcut.room.command(on:home([option("장소 대관","1"),option("장소 대관","2")]),member:true))
    }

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

    func testPhotoAndNavigationNeverKeepContactDetails() throws {
        let field: [String:Any] = ["key":"quantity","label":"인원","hint":"","initial":"1","type":"number",
            "options":[],"required":true,"minimum":1,"maximum":8,"increment":1]
        let data: [String:Any] = ["title":"소회의실","kind":"room","stage":"schedule","photo":"meeting-room",
            "detail":"","fields":[field],"actions":[],"finished":false]
        let page = try XCTUnwrap(DeskPage.read(["action":"desk","page":data]))
        XCTAssertEqual(page.fields.first?.maximum,8)
        XCTAssertEqual(page.photo,"meeting-room")
        var nav = DeskTrail()
        nav.push(page,values:["quantity":"3","day":"2027-01-16","ticket":"secret","name":"회원"])
        XCTAssertEqual(nav.back()?.choices,["quantity":"3","day":"2027-01-16"])
        XCTAssertFalse(nav.available)
        nav.push(page,values:[:])
        nav.clear()
        XCTAssertNil(nav.back())
    }
}
