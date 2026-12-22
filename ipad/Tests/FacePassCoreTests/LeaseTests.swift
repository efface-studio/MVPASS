import XCTest
@testable import FacePassCore

final class LeaseTests: XCTestCase {
    func testExpiryAndClockErrors() throws {
        let lease = Lease(issued: 1000, uptime: 5000, until: 1120, offlineUntil: 1060)
        XCTAssertEqual(try lease.now(wall: 1059,monotonic: 64000,online: false),1059)
        XCTAssertThrowsError(try lease.now(wall: 1060,monotonic: 65000,online: false))
        XCTAssertThrowsError(try lease.now(wall: 960,monotonic: 64000,online: true))
        XCTAssertThrowsError(try lease.now(wall: 1000,monotonic: 4000,online: false))
        XCTAssertThrowsError(try lease.now(wall: 1120,monotonic: 125000,online: true))
    }
}
