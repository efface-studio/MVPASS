import Foundation
import XCTest
@testable import FacePassCore

final class ResponseBufferTests: XCTestCase {
    func testRefusesAnOversizedDeclaredLengthAndNonSuccessBeforeReading() {
        var body = ResponseBuffer(limit: 8)
        XCTAssertFalse(body.begin(status: 200, length: Int64.max))
        XCTAssertFalse(body.begin(status: 302, length: 0))
        XCTAssertFalse(body.begin(status: 401, length: -1))
        XCTAssertFalse(body.append(Data([1])))
        XCTAssertNil(body.bytes)
    }

    func testUnknownLengthStopsAtLimitAndDiscardsPartialData() {
        var body = ResponseBuffer(limit: 3)
        XCTAssertTrue(body.begin(status: 200, length: -1))
        XCTAssertTrue(body.append(Data([1, 2])))
        XCTAssertTrue(body.append(Data([3])))
        XCTAssertEqual(body.bytes, Data([1, 2, 3]))
        XCTAssertFalse(body.append(Data([4])))
        XCTAssertNil(body.bytes)
        XCTAssertFalse(body.append(Data()))
    }
}
