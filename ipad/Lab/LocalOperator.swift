import Foundation
import CryptoKit

struct OperatorLock: Codable, Equatable {
    private let tag: Data
    private(set) var failures = 0
    var locked: Bool { failures >= 5 }

    init(key: String, secret: SymmetricKey) throws {
        guard key.count == 6, key.utf8.allSatisfy({ (48...57).contains($0) }) else { throw Retry("key") }
        tag = Data(HMAC<SHA256>.authenticationCode(for: Data(key.utf8), using: secret))
    }

    mutating func verify(_ key: String, secret: SymmetricKey) -> Bool {
        guard !locked else { return false }
        let valid = HMAC<SHA256>.isValidAuthenticationCode(tag, authenticating: Data(key.utf8), using: secret)
        failures = valid ? 0 : failures + 1
        return valid
    }
}

#if os(iOS)
import Combine
import LocalAuthentication
import Security

extension DeviceStore: TrialFiles {}

// The local administrator and the server-issued operator credential are independent.
// No LocalAuthentication result can act as a face match or record attendance.
@MainActor
final class LocalOperator: ObservableObject {
    @Published private(set) var configured = false
    @Published private(set) var locked = false
    @Published private(set) var authorized = false
    @Published private(set) var busy = false
    @Published private(set) var error: String?
    private var auth: LAContext?
    private var expiry: TimeInterval = 0
    private var generation = UUID()

    private func query(_ account: String) -> [String:Any] {
        [kSecClass as String:kSecClassGenericPassword, kSecAttrAccount as String:account,
         kSecAttrService as String:"studio.efface.facepass.lab.operator",
         kSecAttrSynchronizable as String:false]
    }

    private func read(_ account: String) throws -> Data? {
        var request = query(account)
        request[kSecReturnData as String] = true
        var raw: CFTypeRef?
        let result = SecItemCopyMatching(request as CFDictionary, &raw)
        if result == errSecItemNotFound { return nil }
        guard result == errSecSuccess, let data = raw as? Data else { throw Retry("keychain") }
        return data
    }

    private func write(_ account: String, _ data: Data) throws {
        let values = [kSecValueData as String:data]
        let status = SecItemUpdate(query(account) as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            var entry = query(account)
            entry[kSecValueData as String] = data
            entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
            guard SecItemAdd(entry as CFDictionary,nil) == errSecSuccess else { throw Retry("keychain") }
        } else if status != errSecSuccess { throw Retry("keychain") }
    }

    private func state() throws -> OperatorLock? {
        guard let data = try read("operator") else { return nil }
        return try JSONDecoder().decode(OperatorLock.self, from: data)
    }

    func refresh() {
        do {
            let value = try state()
            configured = value != nil
            locked = value?.locked == true
        } catch { self.error = "키를 확인할 수 없습니다. 기기 잠금을 확인하세요." }
    }

    func issue(_ reveal: @escaping (String) -> Void) {
        guard !busy else { return }
        close()
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else {
            error = "먼저 이 기기에 잠금 암호를 설정해 주세요."
            return
        }
        auth = context
        let request = generation
        busy = true
        context.evaluatePolicy(.deviceOwnerAuthentication,
                               localizedReason: "이 기기의 MovePass 관리자 키를 새로 발급합니다.") { valid, _ in
            DispatchQueue.main.async {
                guard self.generation == request, self.auth != nil else { return }
                self.auth = nil
                self.busy = false
                guard valid else { self.error = "기기 소유자 확인을 마치지 못했습니다."; return }
                do {
                    let key = (0..<6).map { _ in String(Int.random(in: 0...9)) }.joined()
                    let secret: SymmetricKey
                    if let data = try self.read("secret") { secret = SymmetricKey(data: data) }
                    else {
                        secret = SymmetricKey(size: .bits256)
                        try self.write("secret",secret.withUnsafeBytes { Data($0) })
                    }
                    let value = try OperatorLock(key: key, secret: secret)
                    try self.write("operator",JSONEncoder().encode(value))
                    self.refresh()
                    reveal(key)
                } catch { self.error = "키를 저장하지 못했습니다. 기기 보안 설정을 확인하세요." }
            }
        }
    }

    func unlock(_ raw: String) {
        guard !busy, !authorized else { return }
        do {
            guard var value = try state(), let data = try read("secret") else { throw Retry("missing") }
            let verified = value.verify(raw, secret: SymmetricKey(data: data))
            try write("operator", JSONEncoder().encode(value))
            locked = value.locked
            guard verified else {
                error = locked ? "5회 실패했습니다. 기기 소유자가 키를 재발급해야 합니다."
                               : "관리자 키가 맞지 않습니다. 남은 시도 \(5 - value.failures)회"
                return
            }
            error = nil
            expiry = ProcessInfo.processInfo.systemUptime + 90
            authorized = true
            let id = UUID()
            generation = id
            DispatchQueue.main.asyncAfter(deadline: .now()+90) { [weak self] in
                if self?.generation == id { self?.close() }
            }
        } catch { self.error = "관리자 키를 확인하지 못했습니다." }
    }

    func consume() -> Bool {
        let allowed = authorized && ProcessInfo.processInfo.systemUptime < expiry
        close()
        return allowed
    }

    func close() {
        auth?.invalidate()
        auth = nil
        authorized = false
        busy = false
        expiry = 0
        generation = UUID()
        error = nil
    }
}
#endif
