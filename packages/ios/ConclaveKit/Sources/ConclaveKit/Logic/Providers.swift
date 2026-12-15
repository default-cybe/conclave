import Foundation

/// A provider that takes an API key (web lib/providers.ts PROVIDERS, the keyed ones).
public struct KeyProvider: Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let description: String
    public let keyPrefix: String?

    public init(id: String, name: String, description: String, keyPrefix: String?) {
        self.id = id
        self.name = name
        self.description = description
        self.keyPrefix = keyPrefix
    }
}

/// Settings > Providers and Subscriptions words and choices (Android logic/Providers.kt, web
/// settings/providers.tsx and components/subscriptions), kept here so they are tested.
public enum Providers {
    /// The providers the web's Add a provider menu offers with a key, in its order.
    public static let keyed: [KeyProvider] = [
        KeyProvider(id: "anthropic", name: "Anthropic", description: "Claude models with an API key", keyPrefix: "sk-ant-"),
        KeyProvider(id: "openai", name: "OpenAI", description: "GPT and o-series models", keyPrefix: "sk-proj-"),
        KeyProvider(id: "zai", name: "Z.ai", description: "GLM Coding plan", keyPrefix: nil),
        KeyProvider(id: "google", name: "Google Gemini", description: "Gemini through AI Studio", keyPrefix: "AIza"),
        KeyProvider(id: "openrouter", name: "OpenRouter", description: "One key for hundreds of models", keyPrefix: "sk-or-"),
        KeyProvider(id: "deepseek", name: "DeepSeek", description: "DeepSeek V3 and R1", keyPrefix: "sk-"),
        KeyProvider(id: "moonshot", name: "Moonshot", description: "Kimi models", keyPrefix: "sk-"),
        KeyProvider(id: "mistral", name: "Mistral", description: "Mistral and Codestral", keyPrefix: nil),
        KeyProvider(id: "groq", name: "Groq", description: "Fast open models", keyPrefix: "gsk_"),
        KeyProvider(id: "xai", name: "xAI", description: "Grok models", keyPrefix: "xai-"),
        KeyProvider(id: "qwen", name: "Qwen", description: "Qwen through Alibaba Cloud", keyPrefix: "sk-"),
    ]

    public static func info(_ id: String) -> KeyProvider? { keyed.first { $0.id == id } }

    public static func name(_ id: String) -> String { info(id)?.name ?? id }

    public static func placeholder(_ id: String) -> String { info(id)?.keyPrefix.map { "Paste a key that starts with \($0)" } ?? "Paste a key" }

    /// Providers with a key saved on the hub (secrets.providers) or from its config or environment (secrets.keyed).
    public static func withKeys(_ secrets: JSONValue?) -> Set<String> {
        var out: Set<String> = []
        for k in ["providers", "keyed"] {
            if case .array(let a)? = secrets?[k] { for v in a { if let s = v.string { out.insert(s) } } }
        }
        return out
    }

    /// The owner's rows: every catalog provider with a key, then other keyed (custom) ones, sorted. cliproxy is on Subscriptions.
    public static func keyedRows(_ withKeys: Set<String>) -> [String] {
        let ids = keyed.map(\.id)
        return ids.filter(withKeys.contains) + withKeys.filter { !ids.contains($0) && $0 != "cliproxy" }.sorted()
    }

    public static func addable(_ rows: [String]) -> [KeyProvider] { keyed.filter { !rows.contains($0.id) } }

    // MARK: the whole Providers page (web settings/providers.tsx)

    /// Providers that need no key, on the owner's machines (web PROVIDERS signIn "none").
    public static let keyless: [KeyProvider] = [
        KeyProvider(id: "ollama", name: "Ollama", description: "Local models on your machines", keyPrefix: nil),
        KeyProvider(id: "lmstudio", name: "LM Studio", description: "Local models through LM Studio", keyPrefix: nil),
    ]
    public static var catalog: [KeyProvider] { keyed + keyless }

    /// The API host, for the Base URL placeholder (web PROVIDERS host).
    public static let hosts: [String: String] = [
        "anthropic": "api.anthropic.com", "openai": "api.openai.com", "zai": "api.z.ai", "google": "generativelanguage.googleapis.com",
        "openrouter": "openrouter.ai", "deepseek": "api.deepseek.com", "moonshot": "api.moonshot.ai", "ollama": "localhost:11434",
        "mistral": "api.mistral.ai", "groq": "api.groq.com", "xai": "api.x.ai", "lmstudio": "localhost:1234", "qwen": "dashscope-intl.aliyuncs.com",
    ]

    /// A coding agent used as the engine of a session, with its own login (web HARNESS_LOGINS).
    public struct Harness: Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let plan: String
        public let cli: String
    }
    public static let harness: [Harness] = [
        Harness(id: "claude-code", name: "Claude Code", plan: "Claude Max", cli: "claude"),
        Harness(id: "codex", name: "Codex", plan: "ChatGPT Pro", cli: "codex"),
        Harness(id: "gemini-cli", name: "Gemini CLI", plan: "Google account", cli: "gemini"),
        Harness(id: "opencode", name: "OpenCode", plan: "Z.ai GLM Coding plan", cli: "opencode"),
    ]

    /// One providers.<id> entry of the hub config.
    public struct Cfg: Sendable, Hashable {
        public var type: String?
        public var name: String?
        public var baseUrl: String?
        public var apiKeyEnv: String?
        public var models: [String] = []
        public var enabled = true
        public var subscription: String?

        public init(_ v: JSONValue?) {
            type = v?["type"]?.string
            name = v?["name"]?.string
            baseUrl = v?["baseUrl"]?.string
            apiKeyEnv = v?["apiKeyEnv"]?.string
            if case .array(let a)? = v?["models"] { models = a.compactMap(\.string) }
            enabled = v?["enabled"]?.bool ?? true
            subscription = v?["subscription"]?.string
        }
    }

    /// config.providers as entries; a null entry (removed) is left out.
    public static func configs(_ config: JSONValue?) -> [String: Cfg] {
        guard case .object(let o)? = config?["providers"] else { return [:] }
        var out: [String: Cfg] = [:]
        for (k, v) in o { if case .object = v { out[k] = Cfg(v) } }
        return out
    }

    /// The engines section: each harness not configured, or configured as acp.
    public static func harnessRows(_ cfg: [String: Cfg]) -> [Harness] {
        harness.filter { cfg[$0.id] == nil || cfg[$0.id]?.type == "acp" }
    }

    /// The API key rows (web ProvidersSection keyed): catalog providers in config, with a key, or just
    /// added, in catalog order; then custom entries (not catalog, not a harness, not acp), sorted.
    public static func rows(_ cfg: [String: Cfg], keys: Set<String>, added: [String] = []) -> [String] {
        let ids = catalog.map(\.id).filter { id in (cfg[id] != nil && cfg[id]?.type != "acp") || keys.contains(id) || added.contains(id) }
        let known = Set(catalog.map(\.id) + harness.map(\.id))
        let extra = cfg.filter { $0.value.type != "acp" && !known.contains($0.key) }.map(\.key).sorted()
        return ids + extra
    }

    /// The row's name: the catalog's, else the config's, else the id.
    public static func label(_ id: String, _ cfg: Cfg?) -> String { catalog.first { $0.id == id }?.name ?? cfg?.name ?? id }

    /// A custom provider's config id from its name (web customProviderId).
    public static func customId(_ name: String, taken: [String]) -> String {
        var stem = name.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
        stem = String(stem.trimmingCharacters(in: CharacterSet(charactersIn: "-")).prefix(40))
        while stem.hasSuffix("-") { stem.removeLast() }
        if stem.isEmpty { stem = "custom" }
        let used = Set(taken + catalog.map(\.id) + harness.map(\.id) + ["cliproxy"])
        if !used.contains(stem) { return stem }
        var i = 2
        while used.contains("\(stem)-\(i)") { i += 1 }
        return "\(stem)-\(i)"
    }

    /// Why the custom provider form cannot look for models yet (web customProviderProblem).
    public static func customProblem(name: String, baseUrl: String) -> String? {
        if name.trimmingCharacters(in: .whitespaces).isEmpty { return "Give it a name." }
        guard let u = URL(string: baseUrl.trimmingCharacters(in: .whitespaces)), let s = u.scheme, u.host?.isEmpty == false else {
            return "Enter the base URL, like https://api.example.com/v1."
        }
        if s != "http" && s != "https" { return "The base URL must start with http:// or https://." }
        return nil
    }

    public static func probeBody(type: String, baseUrl: String, apiKey: String?, model: String? = nil) -> JSONValue {
        var b: [String: JSONValue] = ["type": .string(type), "baseUrl": .string(baseUrl.trimmingCharacters(in: .whitespaces))]
        if let k = apiKey?.trimmingCharacters(in: .whitespacesAndNewlines), !k.isEmpty { b["apiKey"] = .string(k) }
        if let model { b["model"] = .string(model) }
        return .object(b)
    }

    /// The models list to save for a provider: every model on means all of them, so [] (new ones show on their own).
    public static func modelsToSave(_ next: [String], of ids: [String]) -> [String] {
        next.count == ids.count && ids.allSatisfy(next.contains) ? [] : next
    }

    /// "Models in pickers" (web ProviderDetail): the provider's models the hub lists, then chosen ones it does not.
    public static func pickerIds(_ refs: [String], chosen: [String], provider: String) -> [String] {
        let own = refs.filter { $0.hasPrefix(provider + "/") }.map { String($0.dropFirst(provider.count + 1)) }
        var seen = Set<String>()
        return (own + chosen).filter { seen.insert($0).inserted }
    }

    /// One model ticked on or off; an empty saved list means all of them are on.
    public static func toggleModel(_ m: String, on: Bool, ids: [String], chosen: [String]) -> [String] {
        let base = chosen.isEmpty ? ids : chosen
        return modelsToSave(on ? (base.contains(m) ? base : base + [m]) : base.filter { $0 != m }, of: ids)
    }

    /// A member's access to one provider in words (web people.tsx accessWords): word, tone, detail.
    public static func accessWords(_ p: ProviderAccess, now: Int64) -> (String, Tone, String) {
        switch p.source {
        case "own": return ("Your key", .ok, "Calls use your key and your account with the provider.")
        case "hub":
            let usd = { (v: Double) in String(format: "$%.2f", v) }
            let resets = AccountWords.when(p.resetsAt, now: now)
            guard let cap = p.monthlyUsd else { return ("The hub's key", .ok, "\(usd(p.spentUsd)) this month, no cap") }
            let over = p.spentUsd >= cap
            return (over ? "Budget used" : "The hub's key", over ? .warn : .ok, "\(usd(p.spentUsd)) of \(usd(cap)) this month, resets \(resets)")
        default: return ("No access", .dim, "Add your own key, or ask the owner.")
        }
    }
}

/// GET /api/me providers[]: whose key a member's calls to one provider use (core client/people.ts ProviderAccessDto).
public struct ProviderAccess: Sendable, Hashable, Codable, Identifiable {
    public var id: String { provider }
    public var provider = ""
    public var name = ""
    /// hub, own or none
    public var source = "none"
    public var ownKey = false
    public var monthlyUsd: Double?
    public var spentUsd = 0.0
    public var resetsAt: Int64 = 0

    public init(provider: String, name: String = "", source: String = "none", ownKey: Bool = false, monthlyUsd: Double? = nil, spentUsd: Double = 0, resetsAt: Int64 = 0) {
        self.provider = provider
        self.name = name
        self.source = source
        self.ownKey = ownKey
        self.monthlyUsd = monthlyUsd
        self.spentUsd = spentUsd
        self.resetsAt = resetsAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        provider = try c.or(.provider, "")
        name = try c.or(.name, "")
        source = try c.or(.source, "none")
        ownKey = try c.or(.ownKey, false)
        monthlyUsd = try? c.opt(.monthlyUsd)
        spentUsd = try c.or(.spentUsd, 0)
        resetsAt = try c.or(.resetsAt, 0)
    }
}

/// POST /api/providers/probe.
public struct ProviderProbe: Sendable, Hashable, Decodable {
    public var ok = false
    public var models: [String] = []
    public var detail: String?
    private enum K: String, CodingKey { case ok, models, detail }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        ok = try c.or(.ok, false)
        models = (try? c.or(.models, [String]())) ?? []
        detail = try c.opt(.detail)
    }
}

extension Providers {

    /// "Works, 7 models, 212 ms", "Rejected, 401" or "Not set" (web ProviderResultWords), and whether it worked.
    public static func testWords(_ r: ProviderTestResult) -> (String, Bool) {
        if r.ok {
            let d = r.detail.replacingOccurrences(of: #"^[Ff]ound\s+"#, with: "", options: .regularExpression)
            return ("Works, " + d + (r.latencyMs.map { ", \($0) ms" } ?? ""), true)
        }
        if r.detail.range(of: "no key set", options: .caseInsensitive) != nil { return ("Not set", false) }
        let code = r.detail.range(of: #"\b[45]\d\d\b"#, options: .regularExpression).map { ", " + r.detail[$0] } ?? ""
        return ("Rejected" + code, false)
    }

    // MARK: subscriptions

    public enum Tone: Sendable { case ok, live, dim, warn, fault }

    /// An account's state word (web lib/subscriptions.ts ACCOUNT_WORD).
    public static func accountWord(_ state: String) -> (String, Tone) {
        switch state {
        case "active": ("Active", .ok)
        case "refreshing": ("Refreshing", .live)
        case "disabled": ("Turned off", .dim)
        case "unavailable": ("Limited", .warn)
        case "error": ("Failed", .fault)
        default: ("Unknown", .dim)
        }
    }

    public static func accountLabel(_ a: SubscriptionAccount) -> String { a.label.flatMap { $0.isEmpty ? nil : $0 } ?? a.providerName }

    /// "Not signed in", the one account, or "2 accounts".
    public static func who(_ s: SubscriptionsStatus, _ p: SubscriptionProvider) -> String {
        let mine = s.accounts.filter { $0.provider == p.id }
        switch mine.count {
        case 0: return "Not signed in"
        case 1: return accountLabel(mine[0])
        default: return "\(mine.count) accounts"
        }
    }

    public static func action(_ s: SubscriptionsStatus, _ p: SubscriptionProvider) -> String {
        s.accounts.contains { $0.provider == p.id } ? "Add account" : "Sign in"
    }

    /// Sign in works: off (the first sign-in starts the built-in one), or a CLIProxyAPI whose management answers.
    public static func usable(_ s: SubscriptionsStatus) -> Bool { s.mode == "off" || s.management }

    /// Start the built-in CLIProxyAPI first: it is off, or not answering yet.
    public static func needsStart(_ s: SubscriptionsStatus) -> Bool { s.mode == "off" || s.state != "on" }

    /// The main rows, then the "More" ones once `more` (open by itself while one of those has an account).
    public static func rows(_ s: SubscriptionsStatus, more: Bool) -> [SubscriptionProvider] {
        more || s.providers.contains { $0.more && $0.accounts > 0 } ? s.providers : s.providers.filter { !$0.more }
    }

    /// A redirect sign-in the hub does not catch (a phone or tablet always): paste the address.
    public static func needsPaste(_ start: SignInStart) -> Bool { start.flow == "redirect" && !start.caught }

    public static func waitingLine(_ start: SignInStart, name: String) -> String {
        if start.flow == "device" { return "Type this code on the \(name) page that opened. This updates by itself when you are done." }
        if needsPaste(start) {
            return "\(name) ends on a \(start.callbackHost ?? "localhost") page that will not load on this device, because the hub is on another computer. Copy that page's address from the browser bar and paste it here."
        }
        return "The \(name) sign-in opened in the browser. Finish there and come back; this updates by itself."
    }

    /// The status line over the rows (web statusSentence): the word and the rest.
    public static func statusLine(_ s: SubscriptionsStatus) -> (String, String) {
        let n = s.accounts.count
        let accounts = n == 0 ? "No account is signed in yet." : n == 1 ? "One account is signed in." : "\(n) accounts are signed in."
        switch s.state {
        case "on": return ("On.", accounts)
        case "installing": return ("Installing.", s.detail ?? "Downloading CLIProxyAPI.")
        case "starting": return ("Starting.", s.detail ?? "Starting CLIProxyAPI.")
        case "error": return ("Not working.", s.error ?? "CLIProxyAPI does not answer.")
        default: return ("Off.", "The first sign-in starts CLIProxyAPI on the hub.")
        }
    }
}
