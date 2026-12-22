import Foundation

struct Lease {
    let issued, uptime, until, offlineUntil: Int64

    func now(wall: Int64, monotonic: Int64, online: Bool) throws -> Int64 {
        guard monotonic >= uptime else { throw Retry("expired") }
        let projected = issued+(monotonic-uptime)/1000
        guard abs(projected-wall) <= 30, projected < until, online || projected < offlineUntil
        else { throw Retry("expired") }
        return projected
    }
}
