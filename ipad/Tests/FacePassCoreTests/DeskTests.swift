import XCTest
@testable import FacePassCore

final class DeskTests: XCTestCase {
    func testInstitutionKiosk() {
        let join = AttendanceOptions(["center_signup":true,"titles":["signup":"등록하기"]])
        XCTAssertEqual(join.shortcuts,[.signup])
        XCTAssertTrue(join.available)
        XCTAssertFalse(join.guestDesk)
        XCTAssertEqual(join.display(.signup),"등록하기")
        var config: [String:Any] = ["kinds":["room"],"facility_visit":true,"login":true]
        XCTAssertEqual(AttendanceOptions(config).methods(for:.room),[.login])
        config["center_lookup"] = true
        XCTAssertEqual(AttendanceOptions(config).methods(for:.room),[.login,.guest])
        let field = DeskPage.Field(key:"center_password",label:"password",type:"secret",
                                   hint:"",initial:"",options:[],required:true)
        var pad = MemberPad(field:field.keyboard,initial:"",korean:true)
        ["x","A","!","9"].forEach { pad.press($0) }
        XCTAssertEqual(pad.display,"••••")
        var digits = MemberPad(field:"eight_digits",initial:"",korean:true)
        ["0","1","2","3",".","4","5","6","7","8"].forEach { digits.press($0) }
        XCTAssertEqual(digits.response,"01234567")
        let action = DeskPage.Action(label:"회원가입",detail:"",command:"next",submit:false)
        let page = DeskPage(title:"test",detail:"",fields:[],actions:[action],finished:false,ticket:nil)
        XCTAssertEqual(DeskShortcut.signup.command(on:page,member:false),"next")
        XCTAssertNil(DeskShortcut.signup.command(on:page,member:true))
    }

    func testTouchCalendar() {
        var page: [String:Any] = ["title":"Hall","detail":"","stage":"schedule","finished":false,
            "fields":[["key":"day","label":"Date","type":"date","hint":"","initial":"","options":[],"required":true] as [String:Any]],
            "actions":[["label":"book","detail":"","command":"choose","submit":true] as [String:Any]]]
        func read() -> DeskPage? { DeskPage.read(["action":"desk","page":page]) }
        XCTAssertEqual(read()?.fields.count,1)
        page["picker"] = "month"
        XCTAssertEqual(read()?.fields.count,0)
        XCTAssertEqual(read()?.actions.first?.command,"month")
        XCTAssertEqual(KioskLoading.destination(service:true,shortcut:nil,page:read(),command:"month"),.calendar)
        XCTAssertEqual(KioskLoading.destination(service:false,shortcut:nil,page:nil,command:""),.result)
        page["picker"] = nil
        page["stage"] = "slots"
        page["fields"] = []
        page["actions"] = []
        var data: [String:Any] = ["year":2026,"month":12,"weekday":2,"today":1,"quantity":1,
            "minutes":60,"interval":30,"previous":"","next":"next","refresh":"refresh","confirm":"yes",
            "offsets":Array(repeating:690,count:31),"slots":Array(repeating:"01",count:31)]
        page["calendar"] = data
        XCTAssertEqual(KioskLoading.destination(service:true,shortcut:nil,page:read(),command:"yes"),.form)
        XCTAssertEqual(KioskLoading.destination(service:true,shortcut:nil,page:read(),command:"next"),.calendar)
        let times = read()?.calendar?.times(1)
        XCTAssertEqual(times?.first?.enabled,false)
        XCTAssertEqual(times?.last?.title,"12:00")
        XCTAssertEqual(times?.last?.period,1)
        data["slots"] = Array(repeating:"001X",count:31)
        page["calendar"] = data
        XCTAssertNil(read())
    }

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
