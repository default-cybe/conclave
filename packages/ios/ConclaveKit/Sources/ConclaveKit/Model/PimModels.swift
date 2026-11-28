import Foundation

// Settings > Calendar and mail (core pim/types.ts PimSettingsDto; web settings/calmail.tsx, calmailWords.ts).
// Passwords and tokens go to the hub's secret store and never come back.

public struct PimCalendar: Sendable, Hashable, Decodable, Identifiable {
    public var remoteId: String
    public var name = ""
    public var color: String?
    public var writable = false
    public var read = false
    public var write = false
    public var id: String { remoteId }
}

public struct PimAccount: Sendable, Hashable, Decodable, Identifiable {
    public struct Check: Sendable, Hashable, Decodable {
        public var at: Int64 = 0
        public var ok = false
        public var detail = ""
    }

    public var id: String
    /// caldav, imap, google or microsoft
    public var kind = "caldav"
    public var label = ""
    public var preset: String?
    public var scopes: [String]?
    public var mail: Bool?
    public var calendar: Bool?
    public var drafts: Bool?
    public var send: Bool?
    public var autoDraft: Bool?
    public var signature: String?
    public var calendars: [PimCalendar]?
    public var lastCheck: Check?
    public var signedIn = false

    public var isOAuth: Bool { kind == "google" || kind == "microsoft" }
}

public struct PimSettings: Sendable, Hashable, Decodable {
    public struct CaldavPreset: Sendable, Hashable, Decodable, Identifiable {
        public var id: String
        public var label = ""
        public var url = ""
        public var username = ""
        public var password = ""
    }

    public struct Server: Sendable, Hashable, Decodable {
        public var host = ""
        public var port = 993
        /// tls or starttls
        public var security = "tls"
    }

    public struct MailPreset: Sendable, Hashable, Decodable, Identifiable {
        public var id: String
        public var label = ""
        public var imap = Server()
        public var smtp = Server()
        public var username = ""
        public var password = ""
        public var note: String?
    }

    public struct Presets: Sendable, Hashable, Decodable {
        public var caldav: [CaldavPreset] = []
        public var mail: [MailPreset] = []
    }

    public struct Microsoft: Sendable, Hashable, Decodable { public var ready = false }
    public struct OAuth: Sendable, Hashable, Decodable { public var microsoft = Microsoft() }

    public var accounts: [PimAccount] = []
    public var timezone = ""
    public var oauth = OAuth()
    public var presets = Presets()
}

/// A sign-in in progress: Microsoft's device code to type at microsoft.com/devicelogin.
public struct PimSignInFlow: Sendable, Hashable, Decodable {
    public var id: String
    /// waiting, done or failed
    public var state = "waiting"
    public var userCode: String?
    public var verificationUri: String?
    public var error: String?
}

public enum PimWords {
    private static let preset = ["nextcloud": "Nextcloud", "icloud": "iCloud", "fastmail": "Fastmail", "gmail": "Gmail", "yahoo": "Yahoo"]

    /// "Nextcloud calendar", "Google mail and calendar", "Outlook mail", "iCloud mail over IMAP".
    public static func kind(_ a: PimAccount) -> String {
        let p = a.preset.flatMap { preset[$0] }
        switch a.kind {
        case "caldav": return "\(p ?? "CalDAV") calendar"
        case "imap": return p.map { "\($0) mail over IMAP" } ?? "Mail over IMAP"
        case "microsoft": return "Outlook mail"
        default:
            let what = [a.mail == true ? "mail" : nil, a.calendar == true ? "calendar" : nil].compactMap { $0 }.joined(separator: " and ")
            return "Google \(what.isEmpty ? "account" : what)"
        }
    }

    private static let scope: [(String, String)] = [
        ("gmail.readonly", "read mail"), ("gmail.compose", "save drafts and send"), ("calendar.readonly", "read calendars"),
        ("calendar.events", "change events"), ("mail.read", "read mail"), ("mail.readwrite", "save drafts"), ("mail.send", "send mail"),
        ("offline_access", "stay signed in"),
    ]

    /// What the provider granted, in words, in a stable order and without repeats.
    public static func scopes(_ list: [String]?) -> [String] {
        let low = (list ?? []).map { $0.lowercased() }
        var out: [String] = []
        for (suffix, word) in scope where low.contains(where: { $0.hasSuffix(suffix) }) && !out.contains(word) { out.append(word) }
        return out
    }

    /// The check line: the word, ok or not, and its detail.
    public static func check(_ a: PimAccount) -> (String, Bool?, String?) {
        if !a.signedIn { return ("Signed out", false, "Sign in again or add the app password again.") }
        guard let c = a.lastCheck else { return ("Not checked yet", nil, nil) }
        return (c.ok ? "Works" : "Failed", c.ok, c.detail)
    }

    public static let autoDraftHelp = "The Assistant saves a draft straight into Drafts. It never sends; sending still needs your approval."

    public static func removeBody(_ a: PimAccount) -> String {
        switch a.kind {
        case "google": return "The hub revokes its access at Google and forgets the token."
        case "microsoft": return "The hub forgets the token. Microsoft has no revoke for one app; remove it in your Microsoft account too."
        default: return "The hub forgets the account and its app password. Nothing changes on the server."
        }
    }
}

extension ConclaveClient {
    public func pimSettings() async throws -> PimSettings { try await get(["api", "pim"]) }
    public func updatePimAccount(_ id: String, _ patch: JSONObject) async throws -> PimAccount { try await send("PATCH", ["api", "pim", "accounts", id], JSONValue.object(patch)) }
    public func testPimAccount(_ id: String) async throws -> PimAccount { try await call("POST", ["api", "pim", "accounts", id, "test"]) }
    public func removePimAccount(_ id: String) async throws { try await sendUnit("DELETE", ["api", "pim", "accounts", id]) }
    public func addCaldav(_ body: JSONObject) async throws -> PimAccount { try await send("POST", ["api", "pim", "accounts", "caldav"], JSONValue.object(body)) }
    public func addImap(_ body: JSONObject) async throws -> PimAccount { try await send("POST", ["api", "pim", "accounts", "imap"], JSONValue.object(body)) }
    public func startMicrosoftSignIn(drafts: Bool, send sending: Bool) async throws -> PimSignInFlow {
        try await send("POST", ["api", "pim", "oauth", "microsoft", "start"], JSONValue.object(["mail": .bool(true), "drafts": .bool(drafts || sending), "send": .bool(sending)]))
    }
    public func pimSignIn(_ id: String) async throws -> PimSignInFlow { try await get(["api", "pim", "oauth", "flows", id]) }
}
