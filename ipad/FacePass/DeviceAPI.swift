import CryptoKit
import Foundation

func epoch() -> Int64 { Int64(Date().timeIntervalSince1970) }
func uuid() -> String { UUID().uuidString.lowercased() }
func uptime() -> Int64 { Int64(ProcessInfo.processInfo.systemUptime * 1000) }
typealias JSON = [String: Any]

func object(_ data: Data) throws -> JSON {
    guard let result = try JSONSerialization.jsonObject(with: data) as? JSON else { throw Retry("format") }
    return result
}

func encode(_ data: JSON) throws -> Data { try JSONSerialization.data(withJSONObject: data) }

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class Reply: @unchecked Sendable {
    let done = DispatchSemaphore(value: 0)
    var data: Data?
}

// Called only on the station's serial worker. No cookie jar, redirect or response cache.
final class DeviceAPI {
    private let base: URL
    private let device, org: String
    private let pinnedKey: P256.Signing.PublicKey
    private let store: DeviceStore
    private let session: URLSession

    init(_ config: JSON, store: DeviceStore) throws {
        guard let address = config["url"] as? String, let url = URL(string: address),
              url.scheme == "https", url.host != nil, url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil, ["","/"].contains(url.path),
              let d = config["device_id"] as? String, UUID(uuidString: d) != nil,
              let o = config["org_id"] as? String, UUID(uuidString: o) != nil,
              let key = config["server_key"] as? String, let bytes = Data(base64Encoded: key)
        else { throw Retry("pair_error") }
        base = url
        device = d.lowercased()
        org = o.lowercased()
        pinnedKey = try P256.Signing.PublicKey(x963Representation: bytes)
        self.store = store
        let options = URLSessionConfiguration.ephemeral
        options.urlCache = nil
        options.httpCookieStorage = nil
        options.httpShouldSetCookies = false
        options.tlsMinimumSupportedProtocolVersion = .TLSv12
        session = URLSession(configuration: options, delegate: NoRedirect(), delegateQueue: nil)
    }

    deinit { session.invalidateAndCancel() }

    func post(_ operation: String, _ body: JSON) throws -> JSON {
        dispatchPrecondition(condition: .notOnQueue(.main))
        let path = "/v1/device/" + operation
        let timestamp = String(epoch()), nonce = uuid()
        let raw = try encode(body)
        let text = ["FP1","POST",path,org,device,timestamp,nonce,raw.sha256].joined(separator: "\n")
        guard let url = URL(string: path, relativeTo: base) else { throw Retry("format") }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = operation == "model" ? 30 : 6
        request.httpBody = raw
        request.allHTTPHeaderFields = [
            "Content-Type": "application/json", "X-Org": org, "X-Device": device, "X-Time": timestamp,
            "X-Nonce": nonce, "X-Signature": try store.sign(Data(text.utf8))
        ]
        let reply = Reply()
        let limit = ["model","sync"].contains(operation) ? 48*1024*1024 : 128*1024
        let task = session.dataTask(with: request) { data, response, error in
            if error == nil, let http = response as? HTTPURLResponse, http.statusCode == 200,
               let bytes = data, bytes.count <= limit { reply.data = bytes }
            reply.done.signal()
        }
        task.resume()
        guard reply.done.wait(timeout: .now()+request.timeoutInterval+1) == .success, let data = reply.data
        else { task.cancel(); throw Retry("sync_error") }
        let envelope = try object(data)
        guard let base64 = envelope["payload"] as? String, let payload = Data(base64Encoded: base64),
              let signature = envelope["signature"] as? String, let der = Data(base64Encoded: signature),
              pinnedKey.isValidSignature(try P256.Signing.ECDSASignature(derRepresentation: der), for: payload)
        else { throw Retry("signature") }
        let result = try object(payload)
        guard result["nonce"] as? String == nonce, result["device_id"] as? String == device,
              result["org_id"] as? String == org, result["operation"] as? String == operation,
              let issued = result["issued_at"] as? Int64, abs(epoch()-issued) <= 30
        else { throw Retry("signature") }
        return result
    }
}
