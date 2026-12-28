import Foundation
#if os(iOS)
import AVFAudio
#endif

enum FaceSound: String, CaseIterable {
    case confirmed, retry, saved, unsaved, duplicate
    case attended, recordFailed, crowd, unavailable, timeout

    static func failure(_ reason: String?, enrolling: Bool, recording: Bool = false) -> Self {
        switch reason {
        case "camera", "depth", "permission": return .unavailable
        case "unattended", "timeout": return .timeout
        case "enrolled", "linked": return enrolling ? .duplicate : .retry
        default: break
        }
        if recording { return .recordFailed }
        return enrolling ? .unsaved : .retry
    }

    // A short overlap is common when visitors pass one another. Notify only
    // once per visit, after sustained ambiguity, never once per camera frame.
    struct CrowdNotice {
        private var since: Int64?
        private var played = false

        mutating func observe(ambiguous: Bool, now: Int64) -> Bool {
            guard !played else { return false }
            guard ambiguous else { since = nil; return false }
            guard let since else { self.since = now; return false }
            guard now - since >= 600 else { return false }
            played = true
            return true
        }
    }

    #if os(iOS)
    @MainActor private static var active: AVAudioPlayer?

    @MainActor func play() {
        guard let url = Bundle.main.url(forResource:rawValue,withExtension:"wav"),
              let player = try? AVAudioPlayer(contentsOf:url) else { return }
        Self.active?.stop()
        Self.active = player
        player.play()
    }
    #endif
}
