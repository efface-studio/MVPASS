import CryptoKit
import Foundation
import Security
import ImageIO

extension Data {
    var sha256: String {
        let alphabet = Array("0123456789abcdef".utf8)
        var encoded = [UInt8]()
        encoded.reserveCapacity(64)
        for byte in SHA256.hash(data: self) {
            encoded.append(alphabet[Int(byte >> 4)])
            encoded.append(alphabet[Int(byte & 15)])
        }
        return String(decoding: encoded, as: UTF8.self)
    }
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

private final class Transport: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    // The station and OTA queues share a session. URLSession serializes delegate
    // callbacks, but task registration can happen on either caller's queue.
    private let lock = NSLock()
    private var replies: [Int: Reply] = [:]

    func track(_ task: URLSessionDataTask, reply: Reply) {
        lock.withLock { replies[task.taskIdentifier] = reply }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse,
              let reply = lock.withLock({ replies[dataTask.taskIdentifier] })
        else { completionHandler(.cancel); return }
        reply.status = http.statusCode
        completionHandler(reply.body.begin(status: http.statusCode, length: http.expectedContentLength) ? .allow : .cancel)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let reply = lock.withLock({ replies[dataTask.taskIdentifier] }),
              reply.body.append(data) else { dataTask.cancel(); return }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let reply = lock.withLock({ replies.removeValue(forKey: task.taskIdentifier) }) else { return }
        if let issue = error as? URLError {
            reply.networkUnavailable = [.notConnectedToInternet,.timedOut,.networkConnectionLost,
                                         .cannotFindHost,.cannotConnectToHost].contains(issue.code)
        }
        if error == nil { reply.data = reply.body.bytes }
        reply.done.signal()
    }

    func makeSession() -> URLSession {
        let options = URLSessionConfiguration.ephemeral
        options.urlCache = nil
        options.urlCredentialStorage = nil
        options.httpCookieStorage = nil
        options.httpShouldSetCookies = false
        options.tlsMinimumSupportedProtocolVersion = .TLSv12
        return URLSession(configuration: options, delegate: self, delegateQueue: nil)
    }

    private let root: SecCertificate?
    private let host: String

    init(host: String, der: String?) throws {
        self.host = host
        if let der {
            guard let data = Data(base64Encoded: der), data.count <= 16384,
                  let ca = SecCertificateCreateWithData(nil,data as CFData)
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
    var status = 0
    var body: ResponseBuffer
    var networkUnavailable = false

    init(limit: Int) { body = ResponseBuffer(limit: limit) }
}

// Decode only the pixels the kiosk can show. ImageIO is shared by macOS and iOS.
func kioskThumbnail(_ source: CGImageSource?, maxPixels: Int) -> CGImage? {
    guard let source else { return nil }
    let options: [CFString:Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        kCGImageSourceShouldCacheImmediately: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
}

struct KioskBrand: Equatable {
    var revision: Int = 0
    var logo: CGImage?
    var accent: String?
}

final class DeviceAPI {
    private(set) var branding = KioskBrand()
    private let base: URL
    private let device, org: String
    private let pinnedKey: P256.Signing.PublicKey
    private let store: DeviceStore
    private let session: URLSession
    private let transport: Transport

    init(_ config: JSON, store: DeviceStore) throws {
        guard let address = config["url"] as? String, let url = URL(string: address),
              url.scheme == "https", let host = url.host, !host.isEmpty, url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil, ["","/"].contains(url.path),
              let d = config["device_id"] as? String, UUID(uuidString: d) != nil,
              let o = config["org_id"] as? String, UUID(uuidString: o) != nil,
              let key = config["server_key"] as? String, let bytes = Data(base64Encoded: key)
        else { throw Retry("pair_error") }
        #if MVPASS_FACE_CHECK
        guard address == Self.kioskOrigin, config["tls_ca"] == nil else { throw Retry("pair_error") }
        #endif
        base = url
        device = d.lowercased()
        org = o.lowercased()
        pinnedKey = try P256.Signing.PublicKey(x963Representation: bytes)
        self.store = store
        transport = try Transport(host: host, der: config["tls_ca"] as? String)
        session = transport.makeSession()
    }

    deinit { session.invalidateAndCancel() }

    static let kioskOrigin = "https://devices.mvpass.kr"

    static func validateInvitation(_ data: Data) throws -> JSON {
        let invite = try object(data)
        guard Set(invite.keys) == ["url","device_id","org_id","server_key","code"],
              invite["url"] as? String == kioskOrigin else { throw Retry("pair_error") }
        return invite
    }

    // Login cannot use a custom root, redirect, cached credential or a tenant URL.
    static func kioskLogin(_ id: String, password: String, platform: String) throws -> JSON {
        dispatchPrecondition(condition: .notOnQueue(.main))
        guard let url = URL(string:kioskOrigin + "/v1/device/kiosk-login"),
              let host = url.host, ["ios","ipados"].contains(platform),
              (8...256).contains(password.unicodeScalars.count) else { throw Retry("account_invalid") }
        let transport = try Transport(host:host,der:nil)
        let session = transport.makeSession()
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url:url)
        request.httpMethod = "POST"
        request.timeoutInterval = 8
        request.setValue("application/json", forHTTPHeaderField:"Content-Type")
        #if MVPASS_FACE_CHECK
        guard platform == "ios" else { throw Retry("account_platform") }
        request.httpBody = try encode(["client":"moveface","login":id.lowercased(),"password":password,"platform":platform])
        #else
        request.httpBody = try encode(["login":id.lowercased(),"password":password,"platform":platform])
        #endif
        let reply = Reply(limit:8192)
        let task = session.dataTask(with:request)
        transport.track(task,reply:reply)
        task.resume()
        guard reply.done.wait(timeout:.now()+9) == .success else { throw Retry("account_network") }
        switch reply.status {
        case 200:
            guard let data = reply.data else { throw Retry("account_network") }
            return try validateInvitation(data)
        #if MVPASS_FACE_CHECK
        case 404,405,422: throw Retry("upgrade")
        case 401: throw Retry("account_invalid")
        #else
        case 401,422: throw Retry("account_invalid")
        #endif
        case 403: throw Retry("account_disabled")
        case 409: throw Retry("account_in_use")
        case 412: throw Retry("account_platform")
        case 429: throw Retry("account_wait")
        default: throw Retry("account_network")
        }
    }

    #if MVPASS_FACE_CHECK
    static func permits(_ operation: String, body: JSON) -> Bool {
        switch operation {
        case "pair": return body["client"] as? String == "moveface"
        case "moveface-ready","operator","moveface-member","moveface-read","moveface-end","trial-enroll","wipe":
            return true
        default: return false
        }
    }
    #endif

    func post(_ operation: String, _ body: JSON) throws -> JSON {
        dispatchPrecondition(condition: .notOnQueue(.main))
        #if MVPASS_FACE_CHECK
        // Only these signed operations exist in MoveFace. In particular, never
        // fall back to member-login, sync, trial-gallery or an offline queue.
        guard Self.permits(operation,body:body) else { throw Retry("scope") }
        #endif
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
        #if MVPASS_FACE_CHECK
        let limit = (operation == "moveface-read" ? 256 : 16)*1024
        #else
        let limit = ["model","sync"].contains(operation) ? 48*1024*1024 : (operation == "trial-gallery" ? 256 : 128)*1024
        #endif
        let reply = Reply(limit: limit)
        let task = session.dataTask(with: request)
        transport.track(task, reply: reply)
        task.resume()
        guard reply.done.wait(timeout: .now()+request.timeoutInterval+1) == .success
        else { task.cancel(); throw Retry("offline") }
        #if MVPASS_FACE_CHECK
        switch reply.status {
        case 401: throw Retry("unpaired")
        case 403: throw Retry("scope")
        case 404,405: throw Retry("upgrade")
        case 409: throw Retry("changed")
        case 422: throw Retry(operation == "moveface-member" ? "credentials" : "upgrade")
        case 429: throw Retry("account_wait")
        default: break
        }
        #endif
        guard let data = reply.data else { throw Retry(reply.networkUnavailable ? "offline" : "sync_error") }
        let envelope = try object(data)
        guard let base64 = envelope["payload"] as? String, let payload = Data(base64Encoded: base64),
              let signature = envelope["signature"] as? String, let der = Data(base64Encoded: signature),
              pinnedKey.isValidSignature(try P256.Signing.ECDSASignature(derRepresentation: der), for: payload)
        else { throw Retry("signature") }
        let result = try object(payload)
        let received = epoch()
        guard result["nonce"] as? String == nonce, result["device_id"] as? String == device,
              result["org_id"] as? String == org, result["operation"] as? String == operation,
              let issued = result["issued_at"] as? Int64, (received-30...received+30).contains(issued)
        else { throw Retry("signature") }
        #if !MVPASS_FACE_CHECK
        // Only a verified sync reply can request a tenant logo refresh.
        if operation == "sync" || operation == "local-sync" {
            if let version = result["brand_revision"] as? Int {
                if version != branding.revision,
                   let value = try? post("branding", ["revision":branding.revision]),
                   value["action"] as? String == "branding",
                   let revision = value["revision"] as? Int {
                    let logo = (value["logo"] as? String).flatMap { Data(base64Encoded:$0) }
                        .flatMap { kioskThumbnail(CGImageSourceCreateWithData($0 as CFData, nil), maxPixels:512) }
                    branding = KioskBrand(revision:revision,logo:logo,accent:value["accent"] as? String)
                }
            } else { branding = KioskBrand() }
        }
        #endif
        return result
    }
}
