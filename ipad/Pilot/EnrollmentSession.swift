import Foundation

/// A long capture is not an extension of either server credential.
/// Only the next operation is remembered. Never retain a PIN or password.
enum EnrollmentSession {
    enum Action { case login, capture, save }
    enum Requirement { case manager, member, proceed }

    static func retryAction(hasMember: Bool, personal: Bool, biometric: Bool) -> Action {
        hasMember && personal && biometric ? .capture : .login
    }

    // Leave room for the signed request and response before the grant expires.
    static func requirement(for action: Action, managerUntil: Int64?, memberUntil: Int64?,
                            now: Int64) -> Requirement {
        guard let managerUntil, managerUntil > now + 10 else { return .manager }
        guard action != .login else { return .proceed }
        guard let memberUntil, memberUntil > now + 10 else { return .member }
        return .proceed
    }

    static func sameMember(originalLogin: String, originalName: String,
                           login: String, name: String) -> Bool {
        !originalLogin.isEmpty && originalLogin.lowercased() == login.lowercased() && originalName == name
    }

    /// While someone is trying to enroll, turning, missed landmarks and a
    /// slow sweep are all activity. Only an unattended camera should lock.
    struct Presence {
        private var lastSeen: Int64
        init(started: Int64) { lastSeen = started }
        mutating func observe(faces: Int, at now: Int64) {
            if faces == 1 { lastSeen = max(lastSeen,now) }
        }
        func unattended(at now: Int64) -> Bool { now - lastSeen >= 90_000 }
    }

    /// Monotonic timestamps for one attempt, held only while the panel is
    /// visible. Total includes camera teardown and any re-authorization.
    struct Timing {
        private(set) var detected: Int64?
        private(set) var frontal: Int64?
        private(set) var captured: Int64?

        mutating func observe(faces: Int, at now: Int64) {
            if faces == 1 && detected == nil { detected = now }
        }

        mutating func progress(ready: Bool, complete: Bool, at now: Int64) {
            guard let detected, now >= detected else { return }
            if !ready { frontal = nil; return }
            if frontal == nil { frontal = now }
            if complete && captured == nil { captured = now }
        }

        struct Durations {
            let front, turn, save, total: Int64
        }

        func durations(saving: Int64, finished: Int64) -> Durations? {
            guard let detected, let frontal, let captured, detected <= frontal,
                  frontal <= captured, captured <= saving, saving <= finished else { return nil }
            return Durations(front:frontal-detected,turn:captured-frontal,
                             save:finished-saving,total:finished-detected)
        }
    }
}
