import Foundation

// Subscription sign-in through the hub's CLIProxyAPI (core client/subscriptions.ts; Android
// model/Subscriptions.kt). States and flows stay strings, so a newer value still decodes.
// Tokens never leave the hub.

/// One plan the running CLIProxyAPI can sign in to (claude, codex, antigravity, ...).
public struct SubscriptionProvider: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name: String
    /// What signing in gives, in words ("Claude Pro or Max").
    public var plan: String
    /// "redirect" (ends on a localhost page) or "device" (a code typed on the provider's page).
    public var flow: String
    public var accounts: Int
    /// Shown under "More plans" rather than with the main rows.
    public var more: Bool

    public init(id: String, name: String? = nil, plan: String = "", flow: String = "redirect", accounts: Int = 0, more: Bool = false) {
        self.id = id
        self.name = name ?? id
        self.plan = plan
        self.flow = flow
        self.accounts = accounts
        self.more = more
    }

    private enum K: String, CodingKey { case id, name, plan, flow, accounts, more }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, id)
        plan = try c.or(.plan, "")
        flow = try c.or(.flow, "redirect")
        accounts = try c.or(.accounts, 0)
        more = try c.or(.more, false)
    }
}

/// A signed in account. state: active, refreshing, disabled, unavailable, error or unknown.
public struct SubscriptionAccount: Sendable, Hashable, Decodable, Identifiable {
    public var id: String { name }
    public var name: String
    public var provider: String
    public var providerName: String
    public var label: String?
    public var state: String
    public var detail: String?
    public var canRefresh: Bool

    public init(name: String, provider: String = "", providerName: String? = nil, label: String? = nil, state: String = "unknown", detail: String? = nil, canRefresh: Bool = false) {
        self.name = name
        self.provider = provider
        self.providerName = providerName ?? provider
        self.label = label
        self.state = state
        self.detail = detail
        self.canRefresh = canRefresh
    }

    private enum K: String, CodingKey { case name, provider, providerName, label, state, detail, canRefresh }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        provider = try c.or(.provider, "")
        providerName = try c.or(.providerName, provider)
        label = try c.opt(.label)
        state = try c.or(.state, "unknown")
        detail = try c.opt(.detail)
        canRefresh = try c.or(.canRefresh, false)
    }
}

/// GET /api/subscriptions: the owner's hub-wide CLIProxyAPI, or a member's own.
public struct SubscriptionsStatus: Sendable, Hashable, Decodable {
    /// off, builtin or external
    public var mode = "off"
    /// off, installing, starting, on or error
    public var state = "off"
    public var detail: String?
    public var error: String?
    public var version: String?
    /// Sign-in and the accounts list work here.
    public var management = false
    public var managementNote: String?
    public var providers: [SubscriptionProvider] = []
    public var accounts: [SubscriptionAccount] = []
    /// Models per account: account "" is the main set, "neu" a second account whose ids start with neu/.
    public var models: [ModelGroup] = []
    /// builtin: the program in use; managed means the hub downloaded it, verified that its SHA-256 matched.
    public var binary: Binary?
    /// The version this hub build installs, and its repo.
    public var pinned: Pinned?
    /// The builtin CLIProxyAPI's self-update: channel, the newer release, Roll back.
    public var updater: CpaUpdater?
    /// external: where it is, and whether a client key and a management key are saved.
    public var external: External?
    /// An existing providers.cliproxy entry on another computer: the external form starts from it.
    public var suggested: External?

    public struct ModelGroup: Sendable, Hashable, Decodable {
        public struct Model: Sendable, Hashable, Decodable { public var id: String; public var ref: String; public var name: String }
        public var account = ""
        public var label = ""
        public var models: [Model] = []
        private enum K: String, CodingKey { case account, label, models }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            account = try c.or(.account, "")
            label = try c.or(.label, "")
            models = (try? c.or(.models, [Model]())) ?? []
        }
    }
    public struct Binary: Sendable, Hashable, Decodable { public var path: String; public var managed: Bool?; public var verified: Bool? }
    public struct Pinned: Sendable, Hashable, Decodable { public var version: String; public var repo: String }
    public struct External: Sendable, Hashable, Decodable {
        public var url = ""
        public var key = false
        public var managementKey = false
        private enum K: String, CodingKey { case url, key, managementKey }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            url = try c.or(.url, "")
            key = try c.or(.key, false)
            managementKey = try c.or(.managementKey, false)
        }
    }
    public init(mode: String = "off", state: String = "off", management: Bool = false, providers: [SubscriptionProvider] = [], accounts: [SubscriptionAccount] = []) {
        self.mode = mode
        self.state = state
        self.management = management
        self.providers = providers
        self.accounts = accounts
    }

    private enum K: String, CodingKey { case mode, state, detail, error, version, management, managementNote, providers, accounts, models, binary, pinned, updater, external, suggested }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        mode = try c.or(.mode, "off")
        state = try c.or(.state, "off")
        detail = try c.opt(.detail)
        error = try c.opt(.error)
        version = try c.opt(.version)
        management = try c.or(.management, false)
        managementNote = try c.opt(.managementNote)
        providers = try c.or(.providers, [])
        accounts = try c.or(.accounts, [])
        models = (try? c.or(.models, [ModelGroup]())) ?? []
        binary = try? c.opt(.binary)
        pinned = try? c.opt(.pinned)
        updater = try? c.opt(.updater)
        external = try? c.opt(.external)
        suggested = try? c.opt(.suggested)
    }
}

/// The hub's CLIProxyAPI self-update (core client/subscriptions.ts CpaUpdateState).
public struct CpaUpdater: Sendable, Hashable, Decodable {
    public struct Candidate: Sendable, Hashable, Decodable {
        public var tag: String
        public var publishedAt: Int64?
        public var url: String?
        /// A new major version: it installs only when the owner taps Update.
        public var major: Bool?
    }
    /// stable or off
    public var channel = "off"
    public var trusted = false
    public var running: String?
    public var candidate: Candidate?
    /// idle, verifying, staged, swapping, watching, rolledback or failed
    public var phase = "idle"
    public var lastError: String?
    public var lastCheck: Int64?
    public var canRollback = false

    public init(channel: String = "off", trusted: Bool = false, candidate: Candidate? = nil, canRollback: Bool = false) {
        self.channel = channel
        self.trusted = trusted
        self.candidate = candidate
        self.canRollback = canRollback
    }

    private enum K: String, CodingKey { case channel, trusted, running, candidate, phase, lastError, lastCheck, canRollback }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        channel = try c.or(.channel, "off")
        trusted = try c.or(.trusted, false)
        running = try? c.opt(.running)
        candidate = try? c.opt(.candidate)
        phase = try c.or(.phase, "idle")
        lastError = try? c.opt(.lastError)
        lastCheck = try? c.opt(.lastCheck)
        canRollback = try c.or(.canRollback, false)
    }

    /// Installs stable releases by itself.
    public var auto: Bool { channel == "stable" && trusted }
}

/// A model added by hand to CLIProxyAPI's catalog (core SubscriptionModelExtra); a template has no `like`.
public struct ModelExtra: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var vendor: String
    public var like: String?
    public var name: String?
    public var contextWindow: Int?
    public var vision: Bool?
    public var reasoning: Bool?

    public init(id: String, vendor: String, like: String? = nil, name: String? = nil, contextWindow: Int? = nil, vision: Bool? = nil, reasoning: Bool? = nil) {
        self.id = id
        self.vendor = vendor
        self.like = like
        self.name = name
        self.contextWindow = contextWindow
        self.vision = vision
        self.reasoning = reasoning
    }

    /// The POST body.
    public var body: JSONValue {
        var b: JSONObject = ["id": .string(id), "vendor": .string(vendor), "like": .string(like ?? "")]
        if let name { b["name"] = .string(name) }
        if let contextWindow { b["contextWindow"] = .number(Double(contextWindow)) }
        if let vision { b["vision"] = .bool(vision) }
        if let reasoning { b["reasoning"] = .bool(reasoning) }
        return .object(b)
    }
}

/// GET /api/subscriptions/models/extra.
public struct ModelExtras: Sendable, Hashable, Decodable {
    public var extras: [ModelExtra] = []
    public var existingIds: [String] = []
    public var templates: [ModelExtra] = []
    public init(extras: [ModelExtra] = [], existingIds: [String] = [], templates: [ModelExtra] = []) {
        self.extras = extras
        self.existingIds = existingIds
        self.templates = templates
    }
    private enum K: String, CodingKey { case extras, existingIds, templates }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        extras = try c.or(.extras, [])
        existingIds = try c.or(.existingIds, [])
        templates = try c.or(.templates, [])
    }
}

/// Find new models (core ModelFinding). probe: ok, catalog_gap, not_on_plan, needs_newer_cpa or error.
public struct ModelFinding: Sendable, Hashable, Decodable, Identifiable {
    public struct Research: Sendable, Hashable, Decodable {
        /// update-cpa, add-by-hand or wait
        public var verdict: String
        public var tag: String?
        public var summary: String
        public var evidence: [String]
    }
    public var id: String
    public var account: String?
    public var vendor = ""
    public var probe = "error"
    public var note: String?
    public var research: Research?
    public var waiting = false
    private enum K: String, CodingKey { case id, account, vendor, probe, note, research, waiting }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        account = try? c.opt(.account)
        vendor = try c.or(.vendor, "")
        probe = try c.or(.probe, "error")
        note = try? c.opt(.note)
        research = try? c.opt(.research)
        waiting = (try? c.or(.waiting, false)) ?? false
    }
    /// CLIProxyAPI cannot route it yet: Update, Add by hand or Wait.
    public var gap: Bool { probe == "catalog_gap" || probe == "needs_newer_cpa" }
}

/// GET/POST /api/models/discover.
public struct ModelDiscovery: Sendable, Hashable, Decodable {
    public var at: Int64?
    public var running = false
    public var findings: [ModelFinding] = []
    public var gone: [String] = []
    public var probes = 0
    public var error: String?
    private enum K: String, CodingKey { case at, running, findings, gone, probes, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        at = try? c.opt(.at)
        running = (try? c.or(.running, false)) ?? false
        findings = (try? c.or(.findings, [ModelFinding]())) ?? []
        gone = (try? c.or(.gone, [String]())) ?? []
        probes = (try? c.or(.probes, 0)) ?? 0
        error = try? c.opt(.error)
    }
}

/// POST /api/models/discover/:id/update when the release fails the updater's gates: nothing was
/// installed; send confirm once the owner accepted `why`.
public struct ModelUpdateConfirm: Sendable, Hashable, Decodable {
    public var tag: String
    public var publishedAt: Int64?
    public var major = false
    public var why: [String] = []
    private enum K: String, CodingKey { case tag, publishedAt, major, why }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        tag = try c.or(.tag, "")
        publishedAt = try? c.opt(.publishedAt)
        major = (try? c.or(.major, false)) ?? false
        why = (try? c.or(.why, [String]())) ?? []
    }
}

/// POST /api/subscriptions/signin.
public struct SignInStart: Sendable, Hashable, Decodable {
    public var state: String
    public var provider: String
    /// The provider's sign-in page.
    public var url: String
    public var flow: String
    public var userCode: String?
    /// The hub catches the localhost redirect itself; false: paste the address from the browser bar.
    public var caught: Bool
    public var callbackHost: String?

    public init(state: String, provider: String = "", url: String, flow: String = "redirect", userCode: String? = nil, caught: Bool = false, callbackHost: String? = nil) {
        self.state = state
        self.provider = provider
        self.url = url
        self.flow = flow
        self.userCode = userCode
        self.caught = caught
        self.callbackHost = callbackHost
    }

    private enum K: String, CodingKey { case state, provider, url, flow, userCode, caught, callbackHost }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        state = try c.decode(String.self, forKey: .state)
        provider = try c.or(.provider, "")
        url = try c.decode(String.self, forKey: .url)
        flow = try c.or(.flow, "redirect")
        userCode = try c.opt(.userCode)
        caught = try c.or(.caught, false)
        callbackHost = try c.opt(.callbackHost)
    }
}

/// status: wait, ok, error or cancelled.
public struct SignInStatus: Sendable, Hashable, Decodable {
    public var status = "wait"
    public var error: String?

    private enum K: String, CodingKey { case status, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        status = try c.or(.status, "wait")
        error = try c.opt(.error)
    }
}

/// POST /api/providers/:id/test: a list of models, never a paid request.
public struct ProviderTestResult: Sendable, Hashable, Decodable {
    public var ok = false
    public var detail = ""
    public var latencyMs: Int?

    public init(ok: Bool, detail: String, latencyMs: Int? = nil) {
        self.ok = ok
        self.detail = detail
        self.latencyMs = latencyMs
    }

    private enum K: String, CodingKey { case ok, detail, latencyMs }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        ok = try c.or(.ok, false)
        detail = try c.or(.detail, "")
        latencyMs = try c.opt(.latencyMs)
    }
}
