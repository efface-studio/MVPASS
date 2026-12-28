import CryptoKit
import Foundation
import Security

final class DeviceStore {
    private let manager = FileManager.default
    #if MVPASS_FACE_CHECK
    private let service = "kr.mvpass.face.device.keys"
    private var directory: URL {
        manager.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("moveface")
    }
    #else
    private let service = "studio.efface.facepass.keys"
    private var directory: URL {
        manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("station")
    }

    #endif

    private func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: account,
         kSecAttrService as String: service, kSecAttrSynchronizable as String: false]
    }

    private func lookup(_ account: String) throws -> Data? {
        var q = query(account)
        q[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = item as? Data else { throw Retry("keys") }
        return bytes
    }

    private func save(_ account: String, data: Data) throws {
        var q = query(account)
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw Retry("keys") }
    }

    private func signingKey() throws -> SecureEnclave.P256.Signing.PrivateKey {
        guard let bytes = try lookup("sign") else { throw Retry("keys") }
        return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: bytes)
    }

    private func key() throws -> SymmetricKey {
        guard let bytes = try lookup("store") else { throw Retry("keys") }
        return SymmetricKey(data: bytes)
    }

    func provision() throws -> String {
        guard SecureEnclave.isAvailable else { throw Retry("hardware_key") }
        if try lookup("sign") == nil {
            let signer = try SecureEnclave.P256.Signing.PrivateKey()
            try save("sign", data: signer.dataRepresentation)
        }
        if try lookup("store") == nil {
            try save("store", data: SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
        }
        return try signingKey().publicKey.x963Representation.base64EncodedString()
    }

    func sign(_ bytes: Data) throws -> String {
        try signingKey().signature(for: bytes).derRepresentation.base64EncodedString()
    }

    private func file(_ name: String) throws -> URL {
        #if MVPASS_FACE_CHECK
        guard name == "connection" || name == "pending-link" else { throw Retry("store") }
        #endif
        guard !name.isEmpty, name.count <= 90, name.utf8.allSatisfy({
            (97...122).contains($0) || (48...57).contains($0) || $0 == 45
        }) else { throw Retry("store") }
        return directory.appendingPathComponent(name)
    }

    func write(_ name: String, bytes: Data) throws {
        var root = directory
        try manager.createDirectory(at: root, withIntermediateDirectories: true)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try root.setResourceValues(flags)
        let box = try AES.GCM.seal(bytes,using: key(),authenticating: Data(name.utf8))
        guard let combined = box.combined else { throw Retry("store") }
        try combined.write(to: file(name),options: [.atomic, .completeFileProtection])
    }

    // Confined to one station worker. Resolve the device-only key once while
    // opening a set of templates, never across a camera session or backgrounding.
    private var batchKey: SymmetricKey?
    func withReadBatch<T>(_ operation: () throws -> T) throws -> T {
        guard batchKey == nil else { throw Retry("store") }
        batchKey = try key()
        defer { batchKey = nil }
        return try operation()
    }

    func read(_ name: String) throws -> Data? {
        let url = try file(name)
        guard manager.fileExists(atPath: url.path) else { return nil }
        let box = try AES.GCM.SealedBox(combined: Data(contentsOf: url))
        return try AES.GCM.open(box,using: batchKey ?? key(),authenticating: Data(name.utf8))
    }

    #if !MVPASS_FACE_CHECK
    func pending() throws -> [String] {
        if !manager.fileExists(atPath: directory.path) { return [] }
        return try manager.contentsOfDirectory(atPath: directory.path).filter { $0.hasPrefix("event-") }.sorted()
    }

    #endif

    func remove(_ name: String) throws {
        let url = try file(name)
        if manager.fileExists(atPath: url.path) { try manager.removeItem(at: url) }
    }

    func destroy() throws {
        for name in ["store","sign"] {
            let result = SecItemDelete(query(name) as CFDictionary)
            guard result == errSecSuccess || result == errSecItemNotFound else { throw Retry("keys") }
        }
        if manager.fileExists(atPath: directory.path) { try manager.removeItem(at: directory) }
    }
}
