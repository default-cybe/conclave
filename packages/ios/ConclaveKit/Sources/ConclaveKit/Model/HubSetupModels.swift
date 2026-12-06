import Foundation

// Settings > Browser engines and proxy (web settings/browserParts.tsx, browserWords.ts), cookie import
// (sitesLogins.tsx), a member's own search proxy (websearch.tsx), and the stable address and Tailscale
// lookup of Remote access (remote.tsx).

/// What Install on the hub would run for an engine, or why nothing runs.
public struct BrowserSetupOffer: Sendable, Hashable, Decodable {
    public struct Step: Sendable, Hashable, Decodable {
        public var say = ""
        public var kind: String?
        private enum K: String, CodingKey { case say, kind }
        public init(say: String, kind: String? = nil) { self.say = say; self.kind = kind }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            say = try c.or(.say, "")
            kind = try? c.opt(.kind)
        }
    }

    public var user = ""
    public var dir = ""
    public var steps: [Step] = []
    public var lines: [String] = []
    public var needBytes: Double = 0
    public var refused = false
    public var why: String?

    /// web canRunBrowserSetup: steps to run and no refusal.
    public var canRun: Bool { !steps.isEmpty && !refused }

    public init(user: String = "", dir: String = "", steps: [Step] = [], lines: [String] = [], needBytes: Double = 0, refused: Bool = false, why: String? = nil) {
        (self.user, self.dir, self.steps, self.lines, self.needBytes, self.refused, self.why) = (user, dir, steps, lines, needBytes, refused, why)
    }

    private enum K: String, CodingKey { case user, dir, steps, lines, needBytes, refusal, why }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        user = try c.or(.user, "")
        dir = try c.or(.dir, "")
        steps = (try? c.or(.steps, [Step]())) ?? []
        lines = (try? c.or(.lines, [String]())) ?? []
        needBytes = (try? c.or(.needBytes, 0.0)) ?? 0
        refused = c.contains(.refusal) && (try? c.decodeNil(forKey: .refusal)) == false
        why = try? c.opt(.why)
    }
}

public struct BrowserEngine: Sendable, Hashable, Decodable, Identifiable {
    /// chromium or cloak
    public var engine: String
    public var label = ""
    public var installed = false
    public var version: String?
    /// hub, config, playwright or system
    public var where_: String?
    public var setup = BrowserSetupOffer()
    public var id: String { engine }

    public init(engine: String, label: String = "", installed: Bool = false, version: String? = nil, where_: String? = nil, setup: BrowserSetupOffer = .init()) {
        (self.engine, self.label, self.installed, self.version, self.where_, self.setup) = (engine, label, installed, version, where_, setup)
    }

    private enum K: String, CodingKey { case engine, label, installed, version, where_ = "where", setup }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        engine = try c.decode(String.self, forKey: .engine)
        label = try c.or(.label, engine)
        installed = try c.or(.installed, false)
        version = try? c.opt(.version)
        where_ = try? c.opt(.where_)
        setup = (try? c.or(.setup, BrowserSetupOffer())) ?? BrowserSetupOffer()
    }
}

/// System libraries the browsers miss, and what fixes it.
public struct BrowserLibs: Sendable, Hashable, Decodable {
    public struct Place: Sendable, Hashable, Decodable { public var kind = "bare"; public var ctid: String? }
    public struct Helper: Sendable, Hashable, Decodable {
        public var installed = false
        public var install = ""
        public var problem: String?
        public var asRoot: Bool?
    }
    public struct Setup: Sendable, Hashable, Decodable { public var say = ""; public var lines: [String] = [] }

    public var missing: [String] = []
    public var noFonts = false
    public var command: String?
    public var docker: Bool?
    public var place: Place?
    public var helper: Helper?
    public var setup: Setup?

    public init(missing: [String] = [], noFonts: Bool = false, command: String? = nil, docker: Bool? = nil, helper: Helper? = nil, setup: Setup? = nil) {
        (self.missing, self.noFonts, self.command, self.docker, self.helper, self.setup) = (missing, noFonts, command, docker, helper, setup)
    }

    private enum K: String, CodingKey { case missing, noFonts, command, docker, place, helper, setup }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        missing = (try? c.or(.missing, [String]())) ?? []
        noFonts = try c.or(.noFonts, false)
        command = try? c.opt(.command)
        docker = try? c.opt(.docker)
        place = try? c.opt(.place)
        helper = try? c.opt(.helper)
        setup = try? c.opt(.setup)
    }
}

/// The hub's proxy as Settings > Browser shows it: whether a login or password is saved, never what it is.
public struct BrowserProxySettings: Sendable, Hashable, Decodable {
    public struct DataImpulse: Sendable, Hashable, Decodable {
        public var host = "gw.dataimpulse.com"
        public var port = 823
        public var login = false
        public var password = false
        public var country: String?
    }
    public struct Custom: Sendable, Hashable, Decodable { public var url: String?; public var password = false }

    /// none, dataimpulse or custom
    public var provider = "none"
    public var dataimpulse = DataImpulse()
    public var custom = Custom()
    public var problem: String?
}

public struct BrowserProxyTest: Sendable, Hashable, Decodable {
    public var ok = false
    public var proxy = ""
    public var ip: String?
    public var country: String?
    public var ms = 0
    public var error: String?
}

public struct BrowserSetupResult: Sendable, Hashable, Decodable {
    public var ok = false
    public var tail = ""
    public var failed: String?
    /// Install system libraries only: every library is there now.
    public var ready: Bool?
    public var libs: BrowserLibs?
}

public struct CookieImportResult: Sendable, Hashable, Decodable {
    public struct Site: Sendable, Hashable, Decodable { public var domain: String; public var cookies: Int }
    public var added = 0
    public var expired = 0
    public var invalid = 0
    public var sites: [Site] = []
    public init(added: Int, expired: Int = 0, invalid: Int = 0, sites: [Site]) { (self.added, self.expired, self.invalid, self.sites) = (added, expired, invalid, sites) }
}

/// A member's own proxy for blocked WebFetch and WebSearch requests.
public struct MemberProxy: Sendable, Hashable, Decodable {
    public var provider = "none"
    public var country: String?
    public var url: String?
    public var loginSet = false
    public var passwordSet = false
}

public struct CloudflareZone: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name: String
    public var accountName: String?
}

public struct TailscaleInfo: Sendable, Hashable, Decodable {
    public var installed = false
    public var running = false
    public var dnsName: String?
    public var url: String?
    public var command = ""
}

public enum BrowserSetupWords {
    public static let enginesHelp = "Each profile runs on one of these. Install them here: the hub downloads pinned builds into its own folder, checks each against its hash, and needs no root."
    public static let proxyHelp = "Pages load from the hub's own address. When a site blocks that address (Reddit, a captcha, a Cloudflare check), the hub retries that request once through this proxy, in the hub's own country, and tells the assistant. You can also ask for it in a chat (\"open it through the proxy\", \"open it from Japan\"). Only your own chats use it, never another person's. A proxied page opens in a separate browser with no saved logins."
    public static let cookiesHelp = "Export cookies from your own browser (Cookie-Editor: Export, JSON) and pick the file. JSON from Cookie-Editor or EditThisCookie, a Playwright storage state and cookies.txt all work, up to 5 MB. The hub adds them to this profile and does not keep the file."
    public static let cookiesWarning = "The file holds your sign-ins to those sites. Delete it after the import."
    public static let memberProxyHelp = "When a site blocks the hub's address, WebFetch and WebSearch retry once through your own proxy. The hub owner's proxy is never used for you. Your login and password stay in your account."
    public static let moveEngine = "The profile keeps its cookies, but the sites see a different browser and may ask you to sign in again or check you. Its open browser closes. A new profile is the cleaner way to start on another engine."

    /// "Installed, 146.0, in the hub's browser folder" or "Not installed".
    public static func status(_ e: BrowserEngine) -> String {
        guard e.installed else { return "Not installed" }
        let place: String? = switch e.where_ {
        case "hub": "in the hub's browser folder"
        case "config": "at the path in the config"
        case "system": "on the machine"
        case "playwright": "in Playwright's folder"
        default: nil
        }
        return (["Installed", e.version, place].compactMap { $0 }).joined(separator: ", ")
    }

    public static func help(_ e: BrowserEngine) -> String {
        e.engine == "cloak"
            ? "Chromium with fingerprint patches, for sites that block automated browsers. One identity per profile."
            : "Plain Chrome for Testing. For sites that do not mind automation, and for screenshots."
    }

    public static func engineName(_ engine: String) -> String { engine == "cloak" ? "CloakBrowser" : "Chromium" }

    public static func newProfile(_ engine: String?) -> String {
        engine == "cloak" ? "New profiles run on CloakBrowser." : "New profiles run on Chromium. Install CloakBrowser and new ones run on it."
    }

    public static func confirm(_ o: BrowserSetupOffer) -> String {
        let mb = Int((o.needBytes / 1e6).rounded())
        let size = mb >= 1000 ? String(format: "%.1f GB", Double(mb) / 1000) : "\(mb) MB"
        return "These run on the hub as \(o.user), in \(o.dir), without root. It needs about \(size) free while it runs."
    }

    public static func result(_ r: BrowserSetupResult, label: String) -> String {
        if r.ok { return "\(label) is installed. Profiles that use it start with it from now on." }
        let f = r.failed.map { $0.count > 90 ? String($0.prefix(90)) + "..." : $0 }
        return "The install stopped" + (f.map { " at: \($0)" } ?? "") + ". Nothing after that step ran. The output is below."
    }

    /// The warning when the browsers miss system libraries or fonts; nil when nothing is missing.
    public static func libs(_ l: BrowserLibs?) -> String? {
        guard let l, !l.missing.isEmpty || l.noFonts else { return nil }
        let lib = l.missing.isEmpty ? nil : "\(l.missing.count == 1 ? "a system library" : "system libraries") it cannot find (\(l.missing.joined(separator: ", ")))"
        let what = [lib, l.noFonts ? "fonts" : nil].compactMap { $0 }.joined(separator: " and ")
        if l.docker == true { return "The browser needs \(what), and this Docker image does not have them. Build the image with --build-arg BROWSER=1, then start the hub again." }
        if l.setup != nil { return "The browser needs \(what). The hub can install them itself with its root helper." }
        if let p = l.helper?.problem { return "The browser needs \(what). The root helper cannot do it now: \(p)" }
        return "The browser needs \(what). Adding them takes root, once. Pick one:"
    }

    /// The root commands when the hub cannot add the libraries itself: (title, text, command).
    public static func libsChoices(_ l: BrowserLibs?) -> [(title: String, text: String, command: String)] {
        guard let l, l.docker != true, l.setup == nil, !l.missing.isEmpty || l.noFonts else { return [] }
        let place = switch l.place?.kind {
        case "lxc", "container", "docker": "in the hub's container"
        case "vm": "on the hub's VM"
        default: "on the hub's machine"
        }
        var out: [(title: String, text: String, command: String)] = []
        if let h = l.helper {
            out.append((h.installed ? "Install the root helper again" : "Let the hub do it", "Once, as root \(place). The hub then installs these, and other system packages it needs later, by itself.", h.install))
        }
        if let cmd = l.command { out.append((out.isEmpty ? "Install them yourself" : "Or install them yourself", "As root \(place):", cmd)) }
        return out
    }

    public static func libsConfirm(_ l: BrowserLibs) -> String {
        l.helper?.asRoot == true
            ? "The hub runs as root, so it runs the root helper itself. The helper installs the packages built into it and takes nothing else from the hub. About 150 MB."
            : "The hub runs this through sudo. Only the root helper runs as root: it installs the packages built into it and takes nothing else from the hub. About 150 MB."
    }

    public static func libsResult(_ r: BrowserSetupResult) -> String {
        if !r.ok { return "It stopped" + (r.failed.map { " at: \($0)" } ?? "") + ". Nothing else ran. The output is below." }
        if r.ready == true { return "Ready. The browser has every library it needs." }
        let left = (r.libs?.missing ?? []) + (r.libs?.noFonts == true ? ["fonts"] : [])
        return "The helper finished, but the browser still misses \(left.isEmpty ? "something" : left.joined(separator: ", ")). The output is below."
    }

    /// "JP" as "Japan (JP)", where the locale knows it.
    public static func country(_ code: String) -> String {
        let up = code.uppercased()
        guard let n = Locale(identifier: "en").localizedString(forRegionCode: up), n != up else { return up }
        return "\(n) (\(up))"
    }

    public static func provider(_ p: BrowserProxySettings?) -> String {
        guard let p, p.provider != "none" else { return "No proxy. A chat that asks for one is told none is set up." }
        if let problem = p.problem { return problem }
        if p.provider == "dataimpulse" {
            let c = p.dataimpulse.country.map { ", \(country($0)) by default" } ?? ""
            return "DataImpulse at \(p.dataimpulse.host):\(p.dataimpulse.port)\(c). Login and password saved as secrets."
        }
        return "Custom: \(p.custom.url ?? "no address yet")\(p.custom.password ? ", password saved" : "")."
    }

    public static func test(_ r: BrowserProxyTest) -> String {
        if !r.ok { return "\(r.proxy) did not work: \(r.error ?? "no answer")." }
        return "Sites see \(r.ip ?? "?")\(r.country.map { " in \(country($0))" } ?? "") through \(r.proxy). It took \(r.ms) ms."
    }

    /// "Added 12 cookies to default for 2 sites: facebook.com (9), github.com (3). Left out 1 expired."
    public static func imported(_ r: CookieImportResult, profile: String) -> String {
        let shown = r.sites.prefix(5).map { "\($0.domain) (\($0.cookies))" }.joined(separator: ", ")
        let more = r.sites.count > 5 ? ", and \(r.sites.count - 5) more" : ""
        let left = [r.expired > 0 ? "\(r.expired) expired" : nil, r.invalid > 0 ? "\(r.invalid) unusable" : nil].compactMap { $0 }.joined(separator: " and ")
        let s1 = r.added == 1 ? "" : "s"
        let s2 = r.sites.count == 1 ? "" : "s"
        return "Added \(r.added) cookie\(s1) to \(profile) for \(r.sites.count) site\(s2): \(shown)\(more)." + (left.isEmpty ? "" : " Left out \(left).")
    }

    public static func memberProxy(_ p: MemberProxy) -> String {
        switch p.provider {
        case "none": return "None: blocked requests are not retried."
        case "custom": return "Custom, \(p.url ?? "")\(p.passwordSet ? ", password saved" : "")."
        default: return "DataImpulse\(p.country.map { ", \($0)" } ?? "")\(p.loginSet && p.passwordSet ? ", login saved" : ", login missing")."
        }
    }
}

extension ConclaveClient {
    // ----- Settings > Browser -----
    public func browserSetup(_ engine: String, lines: [String]) async throws -> BrowserSetupResult {
        try await send("POST", ["api", "browser", "setup"], JSONValue.object(["target": .string(engine), "steps": .array(lines.map { .string($0) })]))
    }
    public func browserLibs(lines: [String]) async throws -> BrowserSetupResult {
        try await send("POST", ["api", "browser", "libs"], JSONValue.object(["steps": .array(lines.map { .string($0) })]))
    }
    public func setBrowserEngine(_ profile: String, engine: String) async throws -> BrowserStatus {
        try await send("PUT", ["api", "browser", "profiles", profile], JSONValue.object(["engine": .string(engine)]))
    }
    /// PUT /api/browser/proxy: a login or password given goes to the hub's secrets; left out keeps it.
    public func setBrowserProxy(_ body: JSONObject) async throws -> BrowserStatus {
        try await send("PUT", ["api", "browser", "proxy"], JSONValue.object(body))
    }
    public func testBrowserProxy(country: String?) async throws -> BrowserProxyTest {
        var b: JSONObject = [:]
        if let country, !country.isEmpty { b["country"] = .string(country) }
        return try await send("POST", ["api", "browser", "proxy", "test"], JSONValue.object(b))
    }
    /// The export's text goes once; the hub answers counts per site, never a cookie.
    public func importBrowserCookies(_ profile: String, file: String) async throws -> CookieImportResult {
        try await send("POST", ["api", "browser", "profiles", profile, "cookies"], JSONValue.object(["file": .string(file)]))
    }

    // ----- a member's own proxy (Settings > Web search) -----
    public func memberProxy() async throws -> MemberProxy { try await get(["api", "websearch", "proxy"]) }
    public func setMemberProxy(_ body: JSONObject) async throws -> MemberProxy {
        try await send("PUT", ["api", "websearch", "proxy"], JSONValue.object(body))
    }

    // ----- Remote access: stable address and Tailscale -----
    public func restartRemote() async throws -> RemoteStatus { try await call("POST", ["api", "remote", "restart"]) }
    public func cloudflareToken(_ token: String) async throws -> [CloudflareZone] {
        let r: ZoneList = try await send("POST", ["api", "remote", "cloudflare"], JSONValue.object(["token": .string(token)]))
        return r.zones
    }
    public func cloudflareZones() async throws -> [CloudflareZone] {
        let r: ZoneList = try await get(["api", "remote", "cloudflare", "zones"])
        return r.zones
    }
    public func setupStableTunnel(zoneId: String, name: String) async throws -> RemoteStatus {
        try await send("POST", ["api", "remote", "stable"], JSONValue.object(["zoneId": .string(zoneId), "name": .string(name)]))
    }
    /// The answer may carry a warning (the tunnel or DNS name could not be deleted at Cloudflare).
    public func removeStableTunnel() async throws -> RemoteStatus { try await call("DELETE", ["api", "remote", "stable"]) }
    public func tailscaleInfo() async throws -> TailscaleInfo { try await get(["api", "remote", "tailscale"]) }
}

private struct ZoneList: Decodable { var zones: [CloudflareZone] }
