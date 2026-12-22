import XCTest
@testable import FacePassCore

final class SignupTests: XCTestCase {
    func testRevisionAndQuestionKinds() throws {
        let items: [[String:Any]] = ["text","long","check","select","date","number","email","phone"].map { kind in
            ["key":"f_"+kind,"kind":kind,"label":"질문","required":kind == "select",
             "hint":"","visible":kind != "text","options":kind == "select" ? ["초등","중등"] : []]
        }
        let form = try XCTUnwrap(SignupForm.read(["fields":items,"revision":7,"instructions":"안내"]))
        XCTAssertEqual(form.fields.count,7)
        XCTAssertEqual(form.instructions,"안내")
        XCTAssertNotNil(form.problem([:]))
        let answers = ["f_select":"초등","f_long":"1\n2","f_check":"확인","f_date":"2028-02-29",
                       "f_phone":"010-0000-0000","f_number":"-2.45","f_email":"example@example.org","f_text":"hidden"]
        let payload = try XCTUnwrap(form.submission(answers))
        XCTAssertEqual(payload["revision"] as? Int,7)
        XCTAssertNil((payload["answers"] as? [String:String])?["f_text"])
        for (key,bad) in ["check":"true","select":"고등","date":"2026-02-29","number":"-2.12345",
                          "phone":"123-456","email":"abc","long":String(repeating:"a",count:501)] {
            XCTAssertNil(form.submission(answers.merging(["f_"+key:bad]) { _,b in b }))
        }
        XCTAssertNil(SignupForm.read(["fields":items+items,"revision":7]))
        XCTAssertNotNil(SignupForm.read(nil)?.submission([:]))
        XCTAssertNil(SignupForm.read(["revision":-1,"fields":[]]))
    }
}
