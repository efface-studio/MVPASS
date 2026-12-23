import XCTest
@testable import FacePassCore

final class UpdateTests:XCTestCase {
    func testOnlyRecentMatchingReceiptsSkipAnUpdateCheck() throws {
        let bytes = Data(#"{"ota_current":{"build":7,"display":0}}"#.utf8)
        let message = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String:Any])
        XCTAssertTrue(hasCurrentReceipt(message, build:7, display:0))
        XCTAssertFalse(hasCurrentReceipt(message, build:8, display:0))
        XCTAssertFalse(hasCurrentReceipt(message, build:7, display:1))
        XCTAssertFalse(hasCurrentReceipt([:], build:7, display:0))
        XCTAssertFalse(hasCurrentReceipt(["ota_current":"bad"], build:7, display:0))
        for value in ["false", "0.0", "\"0\""] {
            let bytes = Data("{\"ota_current\":{\"build\":7,\"display\":\(value)}}".utf8)
            let bad = try XCTUnwrap(JSONSerialization.jsonObject(with:bytes) as? [String:Any])
            XCTAssertFalse(hasCurrentReceipt(bad, build:7, display:0))
        }
    }

    func testFirstScreenShowsInstitutionOnLobbyPhoto() {
        let display = WelcomeEdition()
        XCTAssertEqual(display.background, "lobby")
        XCTAssertEqual(display.greeting("ko",name:"문화원",fallback:"{기관명}에\n방문하신 것을 환영합니다!"),
                       "문화원에\n방문하신 것을 환영합니다!")
    }

    func testLocalizedDefaultAndPersonalization() throws {
        var fields = WelcomeEdition().fields
        fields["revision"] = Int64(3)
        fields["language"] = "ja"
        fields["ja"] = "{기관명}へ\nようこそ！"
        let edition = try XCTUnwrap(WelcomeEdition(fields))
        XCTAssertEqual(edition.greeting("ja",name:"A$1",fallback:""),"A$1へ\nようこそ！")
        XCTAssertEqual(edition.greeting("en",name:"Test",fallback:"Welcome to {기관명}"),"Welcome to Test")
        let cached = try JSONSerialization.data(withJSONObject:edition.fields)
        let roundtrip = try XCTUnwrap(JSONSerialization.jsonObject(with:cached) as? [String:Any])
        XCTAssertEqual(WelcomeEdition(roundtrip),edition)
        for message in ["기관명 없음","{기관명}{기관명}","<b>{기관명}</b>","{기관명}\nA\nB"] {
            fields["ko"] = message
            XCTAssertNil(WelcomeEdition(fields))
        }
    }

    func testAppleRequiresFreshBoundManifestAndHigherBuild() throws {
        let token = String(repeating:"A",count:43)
        let digest = String(repeating:"0",count:64)
        let address = "https://test.mvpass.kr/v1/install/updates/"+token+"/5/manifest.plist?until=1600&proof="+token
        var fields:[String:Any] = [
            "platform":"ios", "name":"MVPASS.ipa", "version":"1.0.0",
            "revision":Int64(5), "build":Int64(12), "size":Int64(89),
            "valid_until":Int64(1800), "until":Int64(1600), "url":address, "sha256":digest, "certificate":digest
        ]
        let update = try XCTUnwrap(AppEdition(fields,now:1000,installed:11,last:0))
        let link = try XCTUnwrap(update.installer)
        XCTAssertEqual(link.scheme,"itms-services")
        XCTAssertEqual(URLComponents(url:link,resolvingAgainstBaseURL:false)?.queryItems?.last?.value,address)
        XCTAssertNil(AppEdition(fields,now:1600,installed:11,last:0))
        XCTAssertNil(AppEdition(fields,now:1000,installed:12,last:0))
        XCTAssertNil(AppEdition(fields,now:1000,installed:11,last:6))
        for change in [("https:","http:"),(".kr/",".kr.example/"),("/5/","/4/"),("https://","https://a@")] {
            fields["url"] = address.replacingOccurrences(of:change.0,with:change.1)
            XCTAssertNil(AppEdition(fields,now:1000,installed:11,last:0))
        }
    }
}
