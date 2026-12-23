import Foundation
import CoreFoundation

func hasCurrentReceipt(_ sync: [String:Any], build: Int64, display: Int64) -> Bool {
    // JSON booleans also bridge to NSNumber. They must never suppress an update check.
    func integer(_ value: Any?) -> Int64? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              !CFNumberIsFloatType(number) else { return nil }
        return number as? Int64
    }
    guard let receipt = sync["ota_current"] as? [String:Any], build > 0, display >= 0 else { return false }
    return integer(receipt["build"]) == build && integer(receipt["display"]) == display
}

struct WelcomeEdition: Equatable {
    let revision: Int64
    let language, background: String
    let large: Bool
    let messages: [String:String]

    init() {
        revision = 0
        language = "ko"
        background = "lobby"
        large = false
        messages = [:]
    }

    init?(_ data: [String:Any]) {
        let codes = ["ko","en","ja","zh"]
        guard let revision = data["revision"] as? Int64, (1...9007199254740991).contains(revision),
              let language = data["language"] as? String, codes.contains(language),
              let background = data["background"] as? String, ["lobby","light","white"].contains(background),
              let large = data["large"] as? Bool else { return nil }
        var copy = [String:String]()
        for code in codes {
            guard let raw = data[code] as? String else { return nil }
            let text = raw.trimmingCharacters(in:.whitespacesAndNewlines)
            if !text.isEmpty {
                let pieces = text.components(separatedBy:"{기관명}")
                guard text.unicodeScalars.count <= 80, pieces.count == 2,
                      text.components(separatedBy:"\n").count <= 2,
                      pieces.joined().rangeOfCharacter(from:CharacterSet(charactersIn:"<>{}")
                        .union(.controlCharacters).subtracting(CharacterSet(charactersIn:"\n"))) == nil
                else { return nil }
                copy[code] = text
            }
        }
        self.revision = revision
        self.language = language
        self.large = large
        self.background = background
        self.messages = copy
    }

    var fields: [String:Any] {
        ["revision":revision,"background":background,"language":language,"large":large,
         "ko":messages["ko"] ?? "","en":messages["en"] ?? "","zh":messages["zh"] ?? "","ja":messages["ja"] ?? ""]
    }

    func greeting(_ code:String, name:String, fallback:String) -> String {
        (messages[code] ?? fallback).replacingOccurrences(of:"{기관명}",with:name)
    }
}

struct AppEdition: Equatable {
    let revision, build: Int64
    let version, digest: String
    let manifest: URL

    init?(_ value:[String:Any], now:Int64, installed:Int64, last:Int64) {
        guard value["platform"] as? String == "ios", value["name"] as? String == "MVPASS.ipa",
              let version = value["version"] as? String,
              version.range(of:#"^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$"#,options:.regularExpression) != nil,
              let revision = value["revision"] as? Int64, revision >= last, (1...9007199254740991).contains(revision),
              let build = value["build"] as? Int64, build > installed, build <= Int64(Int32.max),
              let size = value["size"] as? Int64, (1...536870912).contains(size),
              let until = value["until"] as? Int64, until > now, until <= now + 660,
              let expires = value["valid_until"] as? Int64, expires >= until,
              let digest = value["sha256"] as? String, let cert = value["certificate"] as? String,
              [digest,cert].allSatisfy({ $0.range(of:"^[0-9a-f]{64}$",options:.regularExpression) != nil }),
              let address = value["url"] as? String,
              let components = URLComponents(string:address),
              components.scheme == "https", components.user == nil, components.password == nil,
              components.port == nil, components.fragment == nil,
              components.host?.range(of:#"^[a-z0-9-]{1,63}\.mvpass\.kr$"#,options:.regularExpression) != nil,
              components.percentEncodedPath.range(of:"^/v1/install/updates/[A-Za-z0-9_-]{43}/\(revision)/manifest\\.plist$",
                                                   options:.regularExpression) != nil,
              components.percentEncodedQuery?.range(of:"^until=\(until)&proof=[A-Za-z0-9_-]{43}$",options:.regularExpression) != nil,
              let manifest = components.url else { return nil }
        self.revision = revision
        self.version = version
        self.build = build
        self.digest = digest
        self.manifest = manifest
    }

    func matches(_ other:AppEdition) -> Bool {
        revision == other.revision && digest == other.digest && build == other.build && version == other.version
    }

    var installer:URL? {
        var url = URLComponents()
        url.scheme = "itms-services"
        url.host = ""
        url.queryItems = [URLQueryItem(name:"action",value:"download-manifest"),
                          URLQueryItem(name:"url",value:manifest.absoluteString)]
        return url.url
    }
}
