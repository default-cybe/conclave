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

    private enum K: String, CodingKey { case id, label, vendor, vendorName, kind, plan, email, enabled, state, detail, until, windows, refusal, gone, prefix, starter, models, provider, subscription, budget, credential }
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

    public init(accounts: [PlanAccount] = [], routes: [AccountRoute] = [], management: Bool = true) {
        self.accounts = accounts
        self.routes = routes
        self.management = management
    }

    private enum K: String, CodingKey { case accounts, routes, refreshedAt, management }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        accounts = try c.or(.accounts, [])
        routes = try c.or(.routes, [])
        refreshedAt = try? c.opt(.refreshedAt)
        management = try c.or(.management, false)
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
}
