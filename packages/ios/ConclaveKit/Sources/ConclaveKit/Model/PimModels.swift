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

    public struct Microsoft: Sendable, Hashable, Decodable {
        public var ready = false
        public var hubClientId: String?
    }

    /// core pim/types.ts GoogleOAuthStatus; optionals, so an older hub without it still decodes
    public struct Google: Sendable, Hashable, Decodable {
        public struct Builtin: Sendable, Hashable, Decodable { public var desktop: Bool?; public var web: Bool? }
        public struct Hub: Sendable, Hashable, Decodable {
            public var webClientId: String?
            public var webSecret: Bool?
            public var desktopClientId: String?
            public var desktopSecret: Bool?
        }
        public struct Redirect: Sendable, Hashable, Decodable { public var web: String?; public var loopback: String? }
        public var builtin: Builtin?
        public var hub: Hub?
        public var redirect: Redirect?
        public var relay: String?
        public var how: String?
        public var ready: Bool?
        public init() {}
    }

    public struct OAuth: Sendable, Hashable, Decodable { public var microsoft = Microsoft(); public var google: Google? }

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
    /// Google: the page to open
    public var url: String?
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
    public func cancelPimSignIn(_ id: String) async throws { try await sendUnit("DELETE", ["api", "pim", "oauth", "flows", id]) }
    /// client web, relay or desktop; origin is the hub address the relay sends the browser back to.
    public func startGoogleSignIn(client: String, origin: String?, mail: Bool, drafts: Bool, calendar: Bool, calendarWrite: Bool) async throws -> PimSignInFlow {
        var b: JSONObject = ["client": .string(client), "mail": .bool(mail), "drafts": .bool(mail && drafts), "calendar": .bool(calendar), "calendarWrite": .bool(calendar && calendarWrite)]
        if let origin { b["origin"] = .string(origin) }
        return try await send("POST", ["api", "pim", "oauth", "google", "start"], JSONValue.object(b))
    }
    public func finishGoogleSignIn(_ cb: GoogleCallback) async throws -> PimSignInFlow {
        var b: JSONObject = ["state": .string(cb.state)]
        if let c = cb.code { b["code"] = .string(c) }
        if let e = cb.error { b["error"] = .string(e) }
        return try await send("POST", ["api", "pim", "oauth", "google", "finish"], JSONValue.object(b))
    }
    /// Owner: googleWebClientId, googleWebSecret, googleDesktopClientId, googleDesktopSecret, microsoftClientId.
    public func setOAuthClients(_ body: JSONObject) async throws -> PimSettings { try await send("PUT", ["api", "pim", "oauth", "clients"], JSONValue.object(body)) }
}

/// The state and code (or error) from the address Google sent the browser to, pasted back.
public struct GoogleCallback: Sendable, Hashable {
    public var state: String
    public var code: String?
    public var error: String?
}

/// Which Google sign-in this app starts (web settings/calmailWords.ts googleChoice). The app is never on the
/// hub machine, so a loopback (desktop) sign-in always needs the 127.0.0.1 address pasted back.
public enum GoogleSignIn {
    public enum Choice: Sendable, Hashable { case client(String, paste: Bool), missing(String) }

    public static let scopes = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose",
                                "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"]

    public static func choice(_ g: PimSettings.Google) -> Choice {
        if g.redirect?.web != nil, g.hub?.webClientId != nil, g.hub?.webSecret == true { return .client("web", paste: false) }
        if g.relay != nil { return .client("relay", paste: false) }
        if g.builtin?.desktop == true || g.hub?.desktopClientId != nil { return .client("desktop", paste: true) }
        return .missing("No Google client is set up on this hub yet. Follow the steps below once.")
    }

    public static func waitWords(_ c: Choice) -> String {
        if case .client(let k, let paste) = c {
            if paste { return "Allow it at Google, then paste the address above." }
            if k == "relay" { return "Allow it at Google, then press Continue on the Conclave page it opens. This page updates when it is done." }
        }
        return "Finish the sign-in at Google. This page updates when it is done."
    }

    /// The hub address the relay sends the browser back to: the API address's origin.
    public static func origin(_ base: String) -> String? {
        guard let u = URLComponents(string: base), let s = u.scheme, s == "http" || s == "https", let h = u.host else { return nil }
        return "\(s)://\(h)" + (u.port.map { ":\($0)" } ?? "")
    }

    public static func pasted(_ text: String) -> GoogleCallback? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let at = t.firstIndex(of: "?") else { return nil }
        let query = t[t.index(after: at)...].split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
        let items = URLComponents(string: "http://x/?" + query)?.queryItems ?? []
        func v(_ k: String) -> String? { items.first { $0.name == k }?.value.flatMap { $0.isEmpty ? nil : $0 } }
        guard let state = v("state"), v("code") != nil || v("error") != nil else { return nil }
        return GoogleCallback(state: state, code: v("code"), error: v("error"))
    }
}
