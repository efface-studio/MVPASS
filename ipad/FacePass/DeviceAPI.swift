import CryptoKit
import Foundation
import Security

extension Data {
    var sha256: String { SHA256.hash(data: self).map { String(format: "%02x", $0) }.joined() }
}

func epoch() -> Int64 { Int64(Date().timeIntervalSince1970) }
func uuid() -> String { UUID().uuidString.lowercased() }
func uptime() -> Int64 { Int64(ProcessInfo.processInfo.systemUptime * 1000) }
typealias JSON = [String: Any]

func object(_ data: Data) throws -> JSON {
    guard let result = try JSONSerialization.jsonObject(with: data) as? JSON else { throw Retry("format") }
    return result
}

func encode(_ data: JSON) throws -> Data { try JSONSerialization.data(withJSONObject: data) }

private final class Transport: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let root: SecCertificate?
    private let host: String

    init(host: String, der: String?) throws {
        self.host = host
        if let der {
            guard let data = Data(base64Encoded: der), let ca = SecCertificateCreateWithData(nil,data as CFData)
            else { throw Retry("tls") }
            root = ca
        } else { root = nil }
        super.init()
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard let root else { completionHandler(.performDefaultHandling,nil); return }
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust, space.host == host,
              let trust = space.serverTrust,
              SecTrustSetPolicies(trust,SecPolicyCreateSSL(true,host as CFString)) == errSecSuccess,
              SecTrustSetAnchorCertificates(trust,[root] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust,true) == errSecSuccess,
              SecTrustSetNetworkFetchAllowed(trust,false) == errSecSuccess,
              SecTrustEvaluateWithError(trust,nil) else {
            completionHandler(.cancelAuthenticationChallenge,nil)
            return
        }
        completionHandler(.useCredential,URLCredential(trust: trust))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class Reply: @unchecked Sendable {
    let done = DispatchSemaphore(value: 0)
    var data: Data?
    var networkUnavailable = false
}

// Called only on the station's serial worker. No cookie jar, redirect or response cache.
struct KioskBrand: Equatable {
    var revision: Int = 0
    var logo: Data?
    var accent: String?
}

final class DeviceAPI {
    private(set) var branding = KioskBrand()
    private let base: URL
    private let device, org: String
    private let pinnedKey: P256.Signing.PublicKey
    private let store: DeviceStore
    private let session: URLSession

    init(_ config: JSON, store: DeviceStore) throws {
        guard let address = config["url"] as? String, let url = URL(string: address),
              url.scheme == "https", let host = url.host, url.user == nil, url.password == nil,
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
        session = URLSession(configuration: options, delegate: try Transport(host: host,der: config["tls_ca"] as? String), delegateQueue: nil)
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
            if let issue = error as? URLError {
                reply.networkUnavailable = [.notConnectedToInternet,.timedOut,.networkConnectionLost,
                                            .cannotFindHost,.cannotConnectToHost].contains(issue.code)
            }
            if error == nil, let http = response as? HTTPURLResponse, http.statusCode == 200,
               let bytes = data, bytes.count <= limit { reply.data = bytes }
            reply.done.signal()
        }
        task.resume()
        guard reply.done.wait(timeout: .now()+request.timeoutInterval+1) == .success
        else { task.cancel(); throw Retry("offline") }
        guard let data = reply.data else { throw Retry(reply.networkUnavailable ? "offline" : "sync_error") }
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
        // Only a verified sync reply can request a tenant logo refresh.
        if operation == "sync" || operation == "local-sync" {
            if let version = result["brand_revision"] as? Int {
                if version != branding.revision,
                   let value = try? post("branding", ["revision":branding.revision]),
                   value["action"] as? String == "branding",
                   let revision = value["revision"] as? Int {
                    let logo = (value["logo"] as? String).flatMap { Data(base64Encoded:$0) }
                    branding = KioskBrand(revision:revision,logo:logo,accent:value["accent"] as? String)
                }
            } else { branding = KioskBrand() }
        }
        return result
    }
}
