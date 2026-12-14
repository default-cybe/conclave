import Foundation

// Settings > Browser, Sites and logins (core watches/types.ts BrowserStatusDto, browser/types.ts
// BrowserLoginDto; web settings/sitesLogins.tsx, browserLoginWords.ts). The password and 2FA key are
// write only: they go to the hub's secrets, encrypted, and never come back.

public struct BrowserLogin: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var profile = ""
    public var origin = ""
    public var host = ""
    public var username = ""
    public var subdomains = false
    public var password = false
    public var totp = false
    public var lastUsed: Int64?
    public var problem: String?

    public init(id: String, host: String, username: String = "", totp: Bool = false, lastUsed: Int64? = nil) {
        self.id = id
        self.host = host
        self.username = username
        self.totp = totp
        self.lastUsed = lastUsed
    }

    private enum K: String, CodingKey { case id, profile, origin, host, username, subdomains, password, totp, lastUsed, problem }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        profile = try c.or(.profile, "")
        origin = try c.or(.origin, "")
        host = try c.or(.host, "")
        username = try c.or(.username, "")
        subdomains = try c.or(.subdomains, false)
        password = try c.or(.password, false)
        totp = try c.or(.totp, false)
        lastUsed = try? c.opt(.lastUsed)
        problem = try? c.opt(.problem)
    }
}

public struct BrowserProfile: Sendable, Hashable, Decodable, Identifiable {
    public struct Site: Sendable, Hashable, Decodable {
        public var host: String
        public var at: Int64 = 0
    }

    public struct User: Sendable, Hashable, Decodable {
        public var name = ""
        public var watch: Bool?
    }

    public var name: String
    public var label = ""
    /// chromium or cloak
    public var engine = "chromium"
    /// It has run: a new engine would be a new identity, so a change asks first.
    public var folder = false
    public var open = false
    public var sites: [Site] = []
    public var logins: [BrowserLogin] = []
    public var isDefault = false
    public var usedBy: [User] = []
    public var id: String { name }

    public init(name: String, label: String = "", sites: [Site] = [], logins: [BrowserLogin] = []) {
        self.name = name
        self.label = label
        self.sites = sites
        self.logins = logins
    }

    private enum K: String, CodingKey { case name, label, engine, folder, open, sites, logins, isDefault, usedBy }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        label = try c.or(.label, "")
        engine = try c.or(.engine, "chromium")
        folder = try c.or(.folder, false)
        open = try c.or(.open, false)
        sites = (try? c.or(.sites, [Site]())) ?? []
        logins = (try? c.or(.logins, [BrowserLogin]())) ?? []
        isDefault = try c.or(.isDefault, false)
        usedBy = (try? c.or(.usedBy, [User]())) ?? []
    }
}

/// GET /api/browser: profiles, and for the owner the engines, missing libraries and the hub's proxy.
public struct BrowserStatus: Sendable, Hashable, Decodable {
    public var available = false
    public var reason: String?
    public var profiles: [BrowserProfile] = []
    public var engines: [BrowserEngine]?
    public var libs: BrowserLibs?
    public var proxy: BrowserProxySettings?
    public var newProfileEngine: String?
}

public enum BrowserLoginWords {
    public static let help = "The sites each profile is signed in to, and the logins the assistant may use by itself. Saved logins are kept on the hub, encrypted: the hub fills the password in on that site only, the assistant never sees it, and it is not shown here again."
    public static let formHelp = "For your own accounts. The hub keeps the password and 2FA key encrypted and fills them in only on this site, when a task of yours needs it. The assistant never sees them."
    public static let subdomainsHelp = "Also fill it in on the site's subdomains, such as m.facebook.com for www.facebook.com."
    public static let totpHelp = "The key or otpauth:// link the site shows when you set up an authenticator app. Without it, the assistant asks you for the code."

    /// One site of a profile: a saved login, a site signed in to, or both.
    public struct Row: Sendable, Hashable, Identifiable {
        public var id: String
        public var host: String
        public var login: BrowserLogin?
        public var signedIn: Int64?
        public var lastUsed: Int64?
    }

    /// One row per saved login, and one per signed-in site without a login, most recent first (web siteRows).
    public static func rows(_ p: BrowserProfile) -> [Row] {
        let signed = Dictionary(p.sites.map { ($0.host, $0.at) }, uniquingKeysWith: { a, _ in a })
        var covered = Set<String>()
        var out: [Row] = []
        for l in p.logins {
            let at = signed[l.host]
            if at != nil { covered.insert(l.host) }
            let used = max(l.lastUsed ?? 0, at ?? 0)
            out.append(Row(id: l.id, host: l.host, login: l, signedIn: at, lastUsed: used > 0 ? used : nil))
        }
        for s in p.sites where !covered.contains(s.host) { out.append(Row(id: "site:\(s.host)", host: s.host, signedIn: s.at, lastUsed: s.at)) }
        return out.sorted { a, b in
            let (x, y) = (a.lastUsed ?? 0, b.lastUsed ?? 0)
            return x != y ? x > y : a.host < b.host
        }
    }

    /// "kai@example.com. Signed in, login saved with a 2FA key, last used 2h ago."
    public static func line(_ r: Row, now: Int64) -> String {
        let has = [r.signedIn != nil ? "signed in" : nil, r.login.map { "login saved" + ($0.totp ? " with a 2FA key" : "") }].compactMap { $0 }.joined(separator: ", ")
        let state = has.prefix(1).uppercased() + has.dropFirst()
        let used = r.lastUsed.map { "last used \(AppWords.ago($0, now: now))" } ?? "not used yet"
        return "\(r.login?.username ?? "Account not saved"). \(state), \(used)."
    }

    /// The line under a profile's name.
    public static func profileLine(_ p: BrowserProfile) -> String {
        ["\(p.label) profile", p.isDefault ? "used when a chat picks none" : nil, p.open ? "open now" : nil].compactMap { $0 }.joined(separator: ", ")
    }

    /// The confirm before Delete profile: what goes, and who used it.
    public static func deleteProfile(_ p: BrowserProfile) -> String {
        var parts = ["Its folder goes, with every cookie in it, so its sites are signed out."]
        let n = p.logins.count
        if n > 0 { parts.append(n == 1 ? "Its saved login goes too." : "Its \(n) saved logins go too.") }
        if !p.usedBy.isEmpty {
            let names = p.usedBy.map { "\($0.watch == true ? "watch" : "routine") \($0.name)" }.joined(separator: ", ")
            parts.append("Used by \(names). \(p.usedBy.count == 1 ? "It runs" : "They run") in a new, empty profile of this name until you pick another one.")
        }
        if p.open { parts.append("Its browser is open now and closes first.") }
        return parts.joined(separator: " ")
    }
}

extension ConclaveClient {
    public func browserStatus() async throws -> BrowserStatus { try await get(["api", "browser"]) }
    /// Add a login, or change one (id): a password or 2FA key given replaces the saved one; left out keeps it.
    public func saveBrowserLogin(id: String?, _ body: JSONObject) async throws -> BrowserStatus {
        if let id { return try await send("PUT", ["api", "browser", "logins", id], JSONValue.object(body)) }
        return try await send("POST", ["api", "browser", "logins"], JSONValue.object(body))
    }
    public func deleteBrowserLogin(_ id: String) async throws -> BrowserStatus { try await call("DELETE", ["api", "browser", "logins", id]) }
    public func forgetBrowserSite(_ profile: String, host: String) async throws -> BrowserStatus {
        try await send("POST", ["api", "browser", "profiles", profile, "forget"], JSONValue.object(["host": .string(host)]))
    }
    /// close: close it first when a session has it open; without, the hub answers 409.
    public func deleteBrowserProfile(_ name: String, close: Bool) async throws -> BrowserStatus {
        try await call("DELETE", ["api", "browser", "profiles", name], query: [("close", close ? "1" : nil)])
    }
}
