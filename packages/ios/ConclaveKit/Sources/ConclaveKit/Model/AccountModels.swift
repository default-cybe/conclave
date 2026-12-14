import Foundation

// Accounts and their order (core client/accounts.ts; web settings/accounts.tsx). Each signed in plan
// and each API key is an account; the owner orders them per vendor. Keys and tokens never appear.

public struct PlanAccount: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var label: String
    public var vendor: String
    public var vendorName: String
    /// subscription or api
    public var kind: String
    public var plan: String?
    public var email: String?
    public var enabled: Bool
    /// ready, unknown, limited, cooldown, budget, paused or error
    public var state: String
    public var detail: String?
    public var until: Int64?
    public var windows: [LimitWindow]
    /// "Use when a model refuses".
    public var refusal: Bool
    public var gone: Bool
    /// Its short name (CLIProxyAPI prefix): its models also read <prefix>/model.
    public var prefix: String?
    /// The window starter, on plans with a 5-hour window.
    public var starter: AccountStarter?
    /// The models this plan serves (the starter's model picker).
    public var models: [PlanModel] = []
    /// An API key's provider id (anthropic, zai).
    public var provider: String?
    /// A plan paid with an API key (the Z.ai Coding Plan): the subscription it bills against, "zai-coding".
    public var subscription: String?
    /// An API key's money budget and its spend this period.
    public var budget: AccountBudget?
    /// subscription: the CLIProxyAPI credential name.
    public var credential: String?
    /// Cooldowns CLIProxyAPI reports; Try now clears them.
    public var cooldowns: [AccountCooldown] = []
    /// subscription: its saved limit resets (ChatGPT can use one from here).
    public var resets: AccountResets?
    /// Model discovery failed; the last good list stays usable.
    public var modelError: String?

    /// A plan with a 5-hour window: signed in, or paid with a key (web settings/starter.tsx).
    public var hasWindow: Bool { kind == "subscription" || !(subscription ?? "").isEmpty }

    public init(id: String, label: String = "", vendor: String = "", vendorName: String = "", kind: String = "api", enabled: Bool = true, state: String = "ready") {
        self.id = id
        self.label = label
        self.vendor = vendor
        self.vendorName = vendorName
        self.kind = kind
        self.enabled = enabled
        self.state = state
        windows = []
        refusal = false
        gone = false
    }

    private enum K: String, CodingKey { case id, label, vendor, vendorName, kind, plan, email, enabled, state, detail, until, windows, refusal, gone, prefix, starter, models, provider, subscription, budget, credential, cooldowns, resets, modelError }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        label = try c.or(.label, id)
        vendor = try c.or(.vendor, "")
        vendorName = try c.or(.vendorName, vendor)
        kind = try c.or(.kind, "api")
        plan = try? c.opt(.plan)
        email = try? c.opt(.email)
        enabled = try c.or(.enabled, true)
        state = try c.or(.state, "unknown")
        detail = try? c.opt(.detail)
        until = try? c.opt(.until)
        windows = (try? c.or(.windows, [LimitWindow]())) ?? []
        refusal = try c.or(.refusal, false)
        gone = try c.or(.gone, false)
        prefix = try? c.opt(.prefix)
        starter = try? c.opt(.starter)
        models = (try? c.or(.models, [PlanModel]())) ?? []
        provider = try? c.opt(.provider)
        subscription = try? c.opt(.subscription)
        budget = try? c.opt(.budget)
        credential = try? c.opt(.credential)
        cooldowns = (try? c.or(.cooldowns, [AccountCooldown]())) ?? []
        resets = try? c.opt(.resets)
        modelError = try? c.opt(.modelError)
    }
}

public struct AccountCooldown: Sendable, Hashable, Decodable {
    public var model: String?
    public var reason = ""
    public var until: Int64 = 0
    private enum K: String, CodingKey { case model, reason, until }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        model = try? c.opt(.model)
        reason = try c.or(.reason, "")
        until = try c.or(.until, 0)
    }
}

/// A plan's saved limit resets (core client/accounts.ts ResetsDto). how: api (Conclave reads and
/// uses them, ChatGPT), link (on the vendor's page) or none (only in the vendor's app).
public struct AccountResets: Sendable, Hashable, Decodable {
    public struct Credit: Sendable, Hashable, Decodable { public var id: String; public var title: String?; public var expiresAt: Int64? }
    public struct Last: Sendable, Hashable, Decodable { public var at: Int64; public var code: String; public var auto: Bool? }
    public var how = "none"
    public var link: String?
    /// api: how many are left; nil until read.
    public var available: Int?
    public var credits: [Credit] = []
    public var note: String?
    public var error: String?
    public var busy = false
    /// An earlier use has no confirmed answer: Use resends it unchanged.
    public var pending = false
    /// The owner's "Use saved ChatGPT resets automatically"; nil on a member's hub.
    public var auto: Bool?
    public var last: Last?
    public var warning: String?

    public init(how: String = "api", available: Int? = nil, credits: [Credit] = []) {
        self.how = how
        self.available = available
        self.credits = credits
    }

    private enum K: String, CodingKey { case how, link, available, credits, note, error, busy, pending, auto, last, warning }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        how = try c.or(.how, "none")
        link = try? c.opt(.link)
        available = try? c.opt(.available)
        credits = (try? c.or(.credits, [Credit]())) ?? []
        note = try? c.opt(.note)
        error = try? c.opt(.error)
        busy = (try? c.or(.busy, false)) ?? false
        pending = (try? c.or(.pending, false)) ?? false
        auto = try? c.opt(.auto)
        last = try? c.opt(.last)
        warning = try? c.opt(.warning)
    }
}

/// GET /api/accounts/overview (core client/accounts.ts AccountsOverview): Settings > Accounts in one
/// answer. Keys never appear: provider keys come as their last 4 characters and a state.
public struct AccountsOverview: Sendable, Hashable, Decodable {
    public struct Summary: Sendable, Hashable, Decodable {
        public var ready = 0, limited = 0, attention = 0
        public init(ready: Int = 0, limited: Int = 0, attention: Int = 0) { self.ready = ready; self.limited = limited; self.attention = attention }
        private enum K: String, CodingKey { case ready, limited, attention }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            ready = try c.or(.ready, 0)
            limited = try c.or(.limited, 0)
            attention = try c.or(.attention, 0)
        }
    }
    public struct Cliproxy: Sendable, Hashable, Decodable {
        public struct Plugin: Sendable, Hashable, Decodable { public var id: String; public var name: String; public var version: String? }
        public var mode = "off"
        public var state = "off"
        public var version: String?
        public var updater: CpaUpdater?
        public var plugins: [Plugin] = []
        private enum K: String, CodingKey { case mode, state, version, updater, plugins }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            mode = try c.or(.mode, "off")
            state = try c.or(.state, "off")
            version = try? c.opt(.version)
            updater = try? c.opt(.updater)
            plugins = (try? c.or(.plugins, [Plugin]())) ?? []
        }
    }
    public struct KeyPool: Sendable, Hashable, Decodable {
        public var provider: String
        public var name: String
        public var keys: [ProviderKey]
    }
    public struct Alert: Sendable, Hashable, Decodable, Identifiable {
        public var id: String { key }
        public var key: String
        public var account: String?
        /// signin, tos, error, blocked, reset, models, key, probe, plugin or gap
        public var reason: String
        public var title: String
        public var since: Int64?
    }
    public var summary = Summary()
    public var accounts = AccountsStatus()
    /// The owner's CLIProxyAPI; nil for a member.
    public var cliproxy: Cliproxy?
    public var providerKeys: [KeyPool] = []
    /// The owner's model API keys (kind owner); nil for a member.
    public var apiKeys: [GatewayKey]?
    public var alerts: [Alert] = []

    private enum K: String, CodingKey { case summary, accounts, cliproxy, providerKeys, apiKeys, alerts }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        summary = try c.or(.summary, Summary())
        accounts = try c.or(.accounts, AccountsStatus())
        cliproxy = try? c.opt(.cliproxy)
        providerKeys = (try? c.or(.providerKeys, [KeyPool]())) ?? []
        apiKeys = try? c.opt(.apiKeys)
        alerts = (try? c.or(.alerts, [Alert]())) ?? []
    }
}

/// One key of a provider (core providers/pooled.ts ProviderKeyDto). status: working, credit, cooloff or rejected.
public struct ProviderKey: Sendable, Hashable, Decodable {
    public var label: String?
    public var last4: String
    public var status: String
    public var until: Int64?
    public init(label: String? = nil, last4: String, status: String = "working", until: Int64? = nil) {
        self.label = label
        self.last4 = last4
        self.status = status
        self.until = until
    }
    private enum K: String, CodingKey { case label, last4, status, until }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        label = try? c.opt(.label)
        last4 = try c.or(.last4, "")
        status = try c.or(.status, "working")
        until = try? c.opt(.until)
    }
}

/// POST /api/accounts/health: only suspect plans got a 1-token test call.
public struct AccountHealthResult: Sendable, Hashable, Decodable {
    public struct Checked: Sendable, Hashable, Decodable { public var account: String; public var label: String; public var ok: Bool; public var detail: String? }
    public var checked: [Checked] = []
    public var skipped = 0
    public var note: String?
    private enum K: String, CodingKey { case checked, skipped, note }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        checked = try c.or(.checked, [])
        skipped = try c.or(.skipped, 0)
        note = try? c.opt(.note)
    }
}

public struct PlanModel: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name: String
    /// The vendor a per model order files it under; nil for an id the hub cannot place.
    public var vendor: String?
    public init(id: String, name: String = "", vendor: String? = nil) {
        self.id = id
        self.name = name
        self.vendor = vendor
    }
    private enum K: String, CodingKey { case id, name, vendor }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, id)
        vendor = try? c.opt(.vendor)
    }
}

/// An API key's budget (core config AccountBudget), with the spend the hub adds.
public struct AccountBudget: Sendable, Hashable, Decodable {
    public var usd: Double
    /// month, week or day
    public var period: String?
    public var resetDay: Int?
    public var resetHour: Int?
    public var tz: String?
    public var warnAt: Int?
    public var hardStop: Bool?
    public var spentUsd: Double?

    public init(usd: Double, period: String? = nil, spentUsd: Double? = nil) {
        self.usd = usd
        self.period = period
        self.spentUsd = spentUsd
    }
}

/// A plan's window starter (core client/accounts.ts StarterDto): one tiny request right after each reset.
public struct AccountStarter: Sendable, Hashable, Decodable {
    public var enabled = false
    public var model: String?
    public var start = "00:00"
    public var end = "23:30"
    public var tz: String?
    public var zone = ""
    public var autoModel: String?
    /// scheduled, checking, stopped, paused, never, setup or waiting
    public var state = "waiting"
    public var nextAt: Int64?
    public var startedAt: Int64?
    public var until: Int64?
    public var reason: String?
    public var failures: Int?

    public init(enabled: Bool = false, state: String = "waiting") {
        self.enabled = enabled
        self.state = state
    }

    private enum K: String, CodingKey { case enabled, model, start, end, tz, zone, autoModel, state, nextAt, startedAt, until, reason, failures }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        enabled = try c.or(.enabled, false)
        model = try? c.opt(.model)
        start = try c.or(.start, "00:00")
        end = try c.or(.end, "23:30")
        tz = try? c.opt(.tz)
        zone = try c.or(.zone, "")
        autoModel = try? c.opt(.autoModel)
        state = try c.or(.state, "waiting")
        nextAt = try? c.opt(.nextAt)
        startedAt = try? c.opt(.startedAt)
        until = try? c.opt(.until)
        reason = try? c.opt(.reason)
        failures = try? c.opt(.failures)
    }
}

/// Settings > When a model refuses (web settings/refusal.tsx, lib/accounts.ts refusalMarkedLine).
public enum RefusalWords {
    private static let makers: [(String, String)] = [
        ("claude", "anthropic"), ("gpt|(^|/)o\\d|codex", "openai"), ("gemini|gemma", "gemini"), ("glm", "zai"), ("muse", "meta"),
        ("deepseek", "deepseek"), ("kimi|moonshot", "moonshot"), ("qwen", "qwen"), ("mistral|codestral|devstral", "mistral"), ("grok", "xai"),
    ]

    /// The vendor an account serves for a model ref (makerOf on the part after the provider; google is gemini).
    public static func vendor(_ ref: String) -> String? {
        let id = (ref.firstIndex(of: "/").map { String(ref[ref.index(after: $0)...]) } ?? ref).lowercased()
        return makers.first { id.range(of: $0.0, options: .regularExpression) != nil }?.1
    }

    /// What a step with no account runs on, and why (defaultRoute).
    public static func route(_ ref: String, _ accounts: [PlanAccount]) -> (String, String) {
        let provider = ref.firstIndex(of: "/").map { String(ref[..<$0]) } ?? ""
        if provider.isEmpty || provider == "cliproxy" { return ("Your order", "The first account in Accounts that has it") }
        let name = ModelRefs.providerName(provider)
        return (accounts.first { $0.kind == "api" && $0.provider == provider }?.label ?? "\(name) API key", "Runs on \(name)'s own key, not a plan")
    }

    /// The plans and keys marked "Use when a model refuses", tried first; or how to mark one.
    public static func markedLine(_ s: AccountsStatus?) -> String {
        let marked = (s?.accounts ?? []).filter(\.refusal)
        if marked.isEmpty { return "No plan or key is marked yet. Turn on Use when a model refuses on one in Plan order and limits, and a refused reply is tried there first, same model, before this list." }
        let rank = { (a: PlanAccount) in s?.routes.first { $0.vendor == a.vendor && $0.match == nil }?.order.firstIndex(of: a.id) ?? 0 }
        var vendors: [String] = []
        for a in marked where !vendors.contains(a.vendor) { vendors.append(a.vendor) }
        let parts = vendors.map { v -> String in
            let list = marked.filter { $0.vendor == v }.sorted { rank($0) < rank($1) }
            let names = list.map { $0.kind == "subscription" ? ($0.prefix ?? $0.label) : $0.label }
            let joined = names.count > 1 ? names.dropLast().joined(separator: ", ") + " and " + names.last! : names[0]
            return "\(joined) on \(list[0].vendorName)"
        }
        return "Tried first: \(parts.joined(separator: "; "))."
    }
}

public struct AccountRoute: Sendable, Hashable, Decodable {
    public var vendor: String
    public var vendorName: String
    /// A model pattern; nil is the vendor's default order.
    public var match: String?
    public var order: [String]

    public init(vendor: String, vendorName: String = "", match: String? = nil, order: [String] = []) {
        self.vendor = vendor
        self.vendorName = vendorName
        self.match = match
        self.order = order
    }

    private enum K: String, CodingKey { case vendor, vendorName, match, order }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        vendor = try c.or(.vendor, "")
        vendorName = try c.or(.vendorName, vendor)
        match = try? c.opt(.match)
        order = try c.or(.order, [])
    }
}

/// GET /api/accounts.
public struct AccountsStatus: Sendable, Hashable, Decodable {
    public var accounts: [PlanAccount] = []
    public var routes: [AccountRoute] = []
    public var refreshedAt: Int64?
    /// CLIProxyAPI's management answers: pause, Try now and the order reach it.
    public var management = false
    /// Per vendor, the account the next call takes; none with `until` when every plan is blocked.
    public var now: [AccountNow] = []

    public struct AccountNow: Sendable, Hashable, Decodable {
        public var vendor = ""
        public var vendorName = ""
        public var account: String?
        public var until: Int64?
        public init(vendor: String, vendorName: String, account: String? = nil, until: Int64? = nil) {
            self.vendor = vendor
            self.vendorName = vendorName
            self.account = account
            self.until = until
        }
        private enum K: String, CodingKey { case vendor, vendorName, account, until }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            vendor = try c.or(.vendor, "")
            vendorName = try c.or(.vendorName, vendor)
            account = try? c.opt(.account)
            until = try? c.opt(.until)
        }
    }

    public init(accounts: [PlanAccount] = [], routes: [AccountRoute] = [], management: Bool = true) {
        self.accounts = accounts
        self.routes = routes
        self.management = management
    }

    private enum K: String, CodingKey { case accounts, routes, refreshedAt, management, now }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        accounts = try c.or(.accounts, [])
        routes = try c.or(.routes, [])
        refreshedAt = try? c.opt(.refreshedAt)
        management = try c.or(.management, false)
        now = (try? c.or(.now, [AccountNow]())) ?? []
    }

    /// web UsagePage Limits blockedVendors: "No Claude plan can take a call until …" with where calls go.
    /// `fallback`: the first model of an on Usage fallback list (web limitFallbackRoute).
    public func blockedLines(fallback: String?, now ms: Int64) -> [String] {
        now.filter { n in n.account == nil && accounts.contains { $0.vendor == n.vendor } }.map { n in
            "No \(n.vendorName) plan can take a call" + (n.until.map { " until \(AccountWords.when($0, now: ms))" } ?? "") + ". "
                + (fallback.map { "Calls go to \(ModelRefs.displayName($0))." } ?? "Calls wait for the reset.")
        }
    }
}

public enum AccountWords {
    /// The web's STATE_WORD: the word and its tone (ok, warn, fault, dim).
    public static func state(_ s: String) -> (String, Providers.Tone) {
        switch s {
        case "limited": ("At its limit", .warn)
        case "cooldown": ("Resting", .warn)
        case "budget": ("Budget spent", .fault)
        case "paused": ("Paused", .dim)
        case "error": ("Not working", .fault)
        default: ("Ready", .ok)
        }
    }

    /// core accounts/prefix.ts prefixProblem: nil when the short name can be used; empty removes it.
    public static func prefixProblem(_ name: String, taken: [String]) -> String? {
        if name.isEmpty { return nil }
        let ok = name.count <= 24 && name.unicodeScalars.allSatisfy { CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-").contains($0) }
        if !ok { return "Use 1 to 24 lowercase letters, digits and dashes." }
        return taken.contains { $0.lowercased() == name } ? "Another plan already has the short name \(name)." : nil
    }

    public static let starterNote = "Some providers limit automated use of subscription accounts. This sends one tiny request per window. Use at your own risk."

    /// web lib/accounts.ts starterLine: what the starter is doing now, and its tone. Empty when off.
    public static func starterLine(_ s: AccountStarter?, now: Int64) -> (String, Providers.Tone) {
        guard let s, s.enabled else { return ("", .dim) }
        let at = { (ts: Int64) in Date(timeIntervalSince1970: Double(ts) / 1000).formatted(date: .omitted, time: .shortened) }
        switch s.state {
        case "scheduled":
            if (s.failures ?? 0) > 0 { return ("Failed: \((s.reason ?? "error").lowercased()). Next try \(s.nextAt.map(at) ?? "soon").", .warn) }
            let next = s.nextAt.map { $0 <= now ? "Starting now." : "Next start \(at($0))." }
            return ([next, s.startedAt.map { "Started \(at($0))." }].compactMap { $0 }.joined(separator: " "), .ok)
        case "checking": return ("Sent its request. Checking that the window started.", .live)
        case "stopped": return ("Stopped until \(s.until.map(at) ?? "tomorrow"): \(s.reason ?? "error").", .fault)
        case "paused": return ("Paused: weekly limit used up" + (s.until.map { " until \(at($0))" } ?? "") + ".", .warn)
        case "never": return ("This plan has no 5-hour window, so there is nothing to start.", .dim)
        case "setup":
            switch s.reason {
            case "Cannot pin a request to it": return ("Cannot reach this account alone. Give it a short name below.", .warn)
            case "Pick a model": return ("No model to ask. Pick one.", .warn)
            default: return ("\(s.reason ?? "Cannot run as set").", .warn)
            }
        default:
            if s.reason == "No usage read yet" { return ("Waiting for the first usage read.", .dim) }
            if s.reason == "Account paused" { return ("Waits while the account is paused.", .dim) }
            return ("Waiting: \(s.reason ?? "not signed in").", .dim)
        }
    }

    /// The vendors' default orders, each with its accounts in order; accounts the route leaves out go last.
    public static func vendorOrders(_ s: AccountsStatus) -> [(AccountRoute, [PlanAccount])] {
        let byId = Dictionary(s.accounts.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return s.routes.filter { $0.match == nil }.map { r in
            let listed = r.order.compactMap { byId[$0] }
            let rest = s.accounts.filter { $0.vendor == r.vendor && !r.order.contains($0.id) }
            return (r, listed + rest)
        }
    }

    /// The per model orders, each with its accounts in order (accounts gone from the list drop out).
    public static func modelOrders(_ s: AccountsStatus) -> [(AccountRoute, [PlanAccount])] {
        let byId = Dictionary(s.accounts.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return s.routes.filter { $0.match != nil }.map { ($0, $0.order.compactMap { byId[$0] }) }
    }

    /// web lib/accounts.ts sharedModels: models a plan serves that can get their own order and have none yet.
    public static func sharedModels(_ s: AccountsStatus) -> [PlanModel] {
        let taken = Set(s.routes.compactMap { $0.match?.lowercased() })
        var seen: [String: PlanModel] = [:]
        for a in s.accounts where a.kind == "subscription" || !(a.subscription ?? "").isEmpty {
            for m in a.models where m.vendor != nil {
                let own = m.id.split(separator: "/").last.map(String.init) ?? m.id
                let id = base(own)
                let name = id == own ? m.name : m.name.replacingOccurrences(of: #"\s*\([^)]*\)$"#, with: "", options: .regularExpression)
                var e = seen[id.lowercased()] ?? PlanModel(id: id, name: name.isEmpty ? id : name)
                if id == own, !m.name.isEmpty { e.name = m.name }
                seen[id.lowercased()] = e
            }
        }
        return seen.filter { !taken.contains($0.key) }.map(\.value).sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    /// core providers/model-id.ts modelBase: the effort variant dropped, a dotted Claude version dashed.
    static func base(_ id: String) -> String {
        let b = id.replacingOccurrences(of: #"-(minimal|low|medium|high|xhigh|thinking)$"#, with: "", options: [.regularExpression, .caseInsensitive])
        return b.lowercased().hasPrefix("claude-") ? b.replacingOccurrences(of: ".", with: "-") : b
    }

    /// A key's detail line: "Budget $100 a month, $12.40 spent" or "No budget".
    public static func budgetLine(_ b: AccountBudget?) -> String {
        guard let b else { return "No budget" }
        let money = { (v: Double) in v == v.rounded() ? "$\(Int(v))" : String(format: "$%.2f", v) }
        return "Budget \(money(b.usd)) a \(b.period ?? "month")" + (b.spentUsd.map { ", \(money($0)) spent" } ?? "")
    }

    /// web AccountsPage summaryLine: "6 ready · 1 limited · 1 needs attention"; zero counts left out, ready always shown.
    public static func summaryLine(_ s: AccountsOverview.Summary) -> String {
        [ "\(s.ready) ready", s.limited > 0 ? "\(s.limited) limited" : nil, s.attention > 0 ? "\(s.attention) \(s.attention == 1 ? "needs" : "need") attention" : nil ]
            .compactMap { $0 }.joined(separator: " · ")
    }

    /// The CLIProxyAPI row's line: "CLIProxyAPI 6.9.3, v6.10.0 ready".
    public static func cliproxyLine(_ c: AccountsOverview.Cliproxy) -> String {
        "CLIProxyAPI \(c.version ?? c.state)" + (c.updater?.candidate.map { ", \($0.tag) ready" } ?? "")
    }

    /// web lib/accounts.ts rowWindows: plan windows and balances, not rate limits or side quotas.
    public static func rowWindows(_ ws: [LimitWindow]) -> [LimitWindow] {
        ws.filter { w in
            UsageWords.balance(w) != nil
                || (w.kind != "rate" && w.kind != "extra" && w.name.range(of: "oauth apps|cowork|code review|credits", options: [.regularExpression, .caseInsensitive]) == nil)
        }
    }

    static let resetCodes = ["reset": "used", "nothing_to_reset": "nothing to reset", "no_credit": "none left", "already_redeemed": "already used", "failed": "use failed"]
    public static func resetCode(_ code: String) -> String { resetCodes[code] ?? code }

    /// The Use confirmation (web ResetLine dialog): plan, how many are left, when this one expires, the warnings.
    public static func resetAsk(_ a: PlanAccount, now: Int64) -> String {
        guard let r = a.resets else { return "" }
        let first = r.credits.first { ($0.expiresAt ?? .max) > now }
        let count = r.available ?? r.credits.count
        return ([[a.vendorName, a.plan].compactMap { $0 }.joined(separator: " "), "\(count) left",
                 first?.expiresAt.map { "This one expires \(when($0, now: now))." },
                 r.pending ? "The last try got no clear answer. This sends the same request again, so ChatGPT spends at most one saved reset." : nil,
                 r.warning] as [String?]).compactMap { $0 }.joined(separator: "\n")
    }

    /// web components/subscriptions/ResetLine: the saved resets line ("2 saved resets, first expires
    /// Tue 10:00", the error, or the note) and whether Use shows. nil when there is nothing to say.
    public static func resetLine(_ r: AccountResets?, now: Int64) -> (text: String, use: Bool, warn: Bool)? {
        guard let r else { return nil }
        let credits = r.credits.filter { ($0.expiresAt ?? .max) > now }
        let count = r.available ?? credits.count
        var text: String?
        if r.how == "api", r.available != nil {
            text = count == 0 ? "No saved resets" : (count == 1 ? "1 saved reset" : "\(count) saved resets") + (credits.first?.expiresAt.map { ", first expires \(when($0, now: now))" } ?? "")
        }
        if r.how != "api" || r.error != nil { text = r.error ?? r.note }
        let last = r.error == nil ? r.last.flatMap { l in now - l.at < 86_400_000 ? "last \(resetCode(l.code)) \(when(l.at, now: now))\(l.auto == true ? " by itself" : "")" : nil } : nil
        let line = [text, last].compactMap { $0 }.joined(separator: " · ")
        if line.isEmpty { return nil }
        return (line, r.how == "api" && (count > 0 || r.pending), r.error != nil)
    }

    /// web lib/accounts.ts resetWords: "14:10" today, "Tue 10:00" within a week, "22 Nov" after.
    public static func when(_ ts: Int64, now: Int64) -> String {
        let d = Date(timeIntervalSince1970: Double(ts) / 1000)
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = Calendar.current.isDate(d, inSameDayAs: Date(timeIntervalSince1970: Double(now) / 1000)) ? "HH:mm" : ts > now && ts - now < 7 * 86_400_000 ? "EEE HH:mm" : "d MMM"
        return f.string(from: d)
    }

    /// A provider key's state in words (web settings/providers.tsx KEY_WORD).
    public static func keyWord(_ k: ProviderKey, now: Int64) -> (String, Providers.Tone) {
        let till = k.until.map { " until \(when($0, now: now))" } ?? ""
        switch k.status {
        case "credit": return ("Out of credit" + till, .warn)
        case "cooloff": return ("Resting" + till, .warn)
        case "rejected": return ("Rejected", .fault)
        default: return ("Working", .ok)
        }
    }

    /// web settings/find-models.tsx WORDS and TONE.
    public static func findingWord(_ probe: String) -> (String, Providers.Tone) {
        switch probe {
        case "ok": ("Works. It is in the model picker.", .ok)
        case "not_on_plan": ("Not on your plan.", .dim)
        case "catalog_gap": ("CLIProxyAPI cannot route it yet: its catalog lacks it.", .warn)
        case "needs_newer_cpa": ("CLIProxyAPI cannot route it yet: it needs a newer CLIProxyAPI.", .warn)
        default: ("Unknown.", .dim)
        }
    }

    /// web settings/manual-models.tsx manualModelErrors: field to words; empty when it can be saved.
    public static func manualModelErrors(_ m: ModelExtra, _ s: ModelExtras) -> [String: String] {
        var e: [String: String] = [:]
        if m.id.range(of: #"^(?=.{1,128}$)[a-zA-Z0-9][a-zA-Z0-9._:-]*(?:/[a-zA-Z0-9][a-zA-Z0-9._:-]*)*$"#, options: .regularExpression) == nil {
            e["id"] = "Use 1–128 letters, digits, dots, colons, underscores, dashes or slashes. Each slash-separated segment must start with a letter or digit."
        }
        if let n = m.name, n.trimmingCharacters(in: .whitespaces).isEmpty || n.count > 128 || n.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) {
            e["name"] = "Use a name with 1–128 characters and no control characters."
        }
        if !s.templates.contains(where: { $0.vendor == m.vendor }) { e["vendor"] = "Choose a provider from the catalog." }
        let t = s.templates.first { $0.vendor == m.vendor && $0.id == m.like }
        if t == nil { e["like"] = "Choose a model from this provider to copy capabilities from." }
        if s.existingIds.contains(m.id) || (s.templates + s.extras).contains(where: { $0.id == m.id }) { e["id"] = "That model id already exists. Choose another id." }
        if let cw = m.contextWindow, cw <= 0 || (t?.contextWindow).map({ cw > $0 }) ?? true {
            e["contextWindow"] = t?.contextWindow.map { "Use a whole number from 1 to \($0)." } ?? "This template has no known context size. Leave it empty."
        }
        if let t, (m.vision == true && t.vision != true) || (m.reasoning == true && t.reasoning != true) { e["flags"] = "Capabilities cannot exceed the copied model." }
        return e
    }

    /// web manual-models.tsx: a new provider clears the template and its flags; a new template takes
    /// its own flags, so a Vision left on from the last template never blocks Add with a hidden toggle.
    public static func choosing(_ m: ModelExtra, vendor: String? = nil, like: String? = nil, templates: [ModelExtra]) -> ModelExtra {
        var n = m
        if let vendor { n.vendor = vendor; n.like = nil; n.vision = nil; n.reasoning = nil }
        if let like {
            let t = templates.first { $0.vendor == n.vendor && $0.id == like }
            n.like = like.isEmpty ? nil : like
            n.vision = t?.vision == true
            n.reasoning = t?.reasoning == true
        }
        return n
    }

    /// The order after moving `id` by `by` (-1 up, 1 down); unchanged at either end.
    public static func moved(_ order: [String], _ id: String, by: Int) -> [String] {
        guard let i = order.firstIndex(of: id) else { return order }
        let j = i + by
        guard order.indices.contains(j) else { return order }
        var o = order
        o.swapAt(i, j)
        return o
    }
}

extension ConclaveClient {
    public func accounts() async throws -> AccountsStatus { try await get(["api", "accounts"]) }

    public func refreshAccounts() async throws -> AccountsStatus { try await call("POST", ["api", "accounts", "refresh"]) }

    /// PUT /api/accounts/order. `match` is a model's own order; an empty vendor lets the hub file it under the model's maker.
    public func setAccountOrder(vendor: String, match: String? = nil, order: [String]) async throws -> AccountsStatus {
        var body: JSONObject = ["vendor": .string(vendor), "order": .array(order.map(JSONValue.string))]
        if let match { body["match"] = .string(match) }
        return try await send("PUT", ["api", "accounts", "order"], JSONValue.object(body))
    }

    /// PATCH /api/accounts/:id with `enabled` or `refusal`.
    public func updateAccount(_ id: String, _ patch: JSONObject) async throws -> AccountsStatus {
        try await send("PATCH", ["api", "accounts", id], JSONValue.object(patch))
    }

    /// PUT /api/accounts/:id/prefix: the short name; empty removes it.
    public func setAccountPrefix(_ id: String, _ prefix: String) async throws -> AccountsStatus {
        try await send("PUT", ["api", "accounts", id, "prefix"], JSONValue.object(["prefix": .string(prefix)]))
    }

    public func tryAccountNow(_ id: String) async throws -> AccountsStatus { try await call("POST", ["api", "accounts", id, "try"]) }

    public func removeAccount(_ id: String) async throws -> AccountsStatus { try await call("DELETE", ["api", "accounts", id]) }

    /// Settings > Accounts in one answer: plans, keys, CLIProxyAPI, API keys and open health alerts.
    public func accountsOverview() async throws -> AccountsOverview { try await get(["api", "accounts", "overview"]) }

    /// The daily health check now: a 1-token test call to suspect plans only.
    public func checkAccountHealth() async throws -> AccountHealthResult { try await call("POST", ["api", "accounts", "health"]) }

    /// Use one saved ChatGPT reset, after the owner approved it.
    public func useAccountReset(_ id: String, credit: String?) async throws -> AccountsStatus {
        try await send("POST", ["api", "accounts", id, "reset"], JSONValue.object(credit.map { ["creditId": .string($0)] } ?? [:]))
    }
}
