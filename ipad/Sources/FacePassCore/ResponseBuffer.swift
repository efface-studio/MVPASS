import Foundation

/// Only accept one successful, bounded HTTP body. A missing Content-Length is normal
/// with compressed or chunked transfers, so enforce the limit again on every chunk.
struct ResponseBuffer {
    private let limit: Int
    private(set) var bytes: Data?

    init(limit: Int) { self.limit = limit }

    mutating func begin(status: Int, length: Int64) -> Bool {
        guard status == 200, length >= -1, length <= limit, bytes == nil else {
            bytes = nil
            return false
        }
        bytes = Data(capacity: length > 0 ? min(Int(length), 65536) : 0)
        return true
    }

    mutating func append(_ chunk: Data) -> Bool {
        guard let received = bytes?.count, chunk.count <= limit - received else {
            bytes = nil
            return false
        }
        bytes?.append(chunk)
        return true
    }
}
