import Foundation

// Settings > Gateway keys (core client GatewayKeyDto; web settings/gateway.tsx): one key per CLI and
// device, shown once when made, with the lines each CLI needs; each route can be turned off.

public struct GatewayKey: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name = ""
    public var prefix = ""
    public var device: String?
    public var agent: String?
    public var createdAt: Int64 = 0
    public var lastUsedAt: Int64?
    public var revoked = false
    /// Only in the answer to POST: the key itself, shown once.
    public var key: String?
    /// Model API keys (Settings > Accounts): "owner"; nil on a plain gateway key.
    public var kind: String?
    public var expiresAt: Int64?
    public var models: [String]?
    public var usedRequests: Int?
    public var maxRequests: Int?
    public var usedTokens: Int?
    public var maxTokens: Int?
    public var budgetPeriod: String?
    public var network: [String]?
    public var paused = false

    public init(id: String, name: String, revoked: Bool = false, createdAt: Int64 = 0) {
        self.id = id
        self.name = name
        self.revoked = revoked
        self.createdAt = createdAt
    }

    private enum K: String, CodingKey { case id, name, prefix, device, agent, createdAt, lastUsedAt, revoked, key, kind, expiresAt, models, usedRequests, maxRequests, usedTokens, maxTokens, budgetPeriod, network, paused }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, "")
        prefix = try c.or(.prefix, "")
        device = try? c.opt(.device)
        agent = try? c.opt(.agent)
        createdAt = try c.or(.createdAt, 0)
        lastUsedAt = try? c.opt(.lastUsedAt)
        revoked = try c.or(.revoked, false)
        key = try? c.opt(.key)
        kind = try? c.opt(.kind)
        expiresAt = try? c.opt(.expiresAt)
        models = try? c.opt(.models)
        usedRequests = try? c.opt(.usedRequests)
        maxRequests = try? c.opt(.maxRequests)
        usedTokens = try? c.opt(.usedTokens)
        maxTokens = try? c.opt(.maxTokens)
        budgetPeriod = try? c.opt(.budgetPeriod)
        network = try? c.opt(.network)
        paused = (try? c.or(.paused, false)) ?? false
    }
}

public enum GatewayWords {
    /// web settings/api-keys.tsx NewApiKeyDialog: the OwnerKeyInput body, or why the form cannot make it.
    /// `models` empty: every plan model; `days` empty: no expiry; `net` both, tailscale or any. Number
    /// fields are trimmed and empty or 0 leaves the cap out; anything else that is not a whole number
    /// is a problem, so "1,000" never makes a key with no cap. Days run 1 to 3650.
    public static func apiKeyBody(name: String, models: String, days: String, net: String, period: String, requests: String, tokens: String, share: String, now: Int64) -> (body: JSONObject?, problem: String?) {
        // 0 for an empty field; nil when it is not a whole number in range
        func whole(_ s: String, _ range: ClosedRange<Int>) -> Int? {
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if t.isEmpty { return 0 }
            guard let n = Int(t), range.contains(n) else { return nil }
            return n
        }
        let cap = 0...1_000_000_000_000
        guard let d = whole(days, 0...3650), d > 0 || days.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return (nil, "Expires after days: use a whole number from 1 to 3650.") }
        guard let t = whole(tokens, cap) else { return (nil, "Tokens: use a whole number, digits only.") }
        guard let r = whole(requests, cap) else { return (nil, "Requests: use a whole number, digits only.") }
        guard let s = whole(share, cap) else { return (nil, "Share of a plan window: use a whole number, digits only.") }
        var budget: JSONObject = ["period": .string(period)]
        if t > 0 { budget["maxTokens"] = .number(Double(t)) }
        if r > 0 { budget["maxRequests"] = .number(Double(r)) }
        // over 100 is all of a window, as on the web
        if s > 0 { budget["maxWindowShare"] = .number(Double(min(100, s)) / 100) }
        var b: JSONObject = [
            "name": .string(name.trimmingCharacters(in: .whitespaces)), "kind": "owner", "budget": .object(budget), "paidFallback": false,
            "network": .array((net == "both" ? ["tailscale", "lan"] : [net]).map(JSONValue.string)),
            "expires": d > 0 ? .number(Double(now + Int64(d) * 86_400_000)) : .null,
        ]
        let list = models.split(whereSeparator: { $0 == "," || $0.isWhitespace }).map(String.init)
        if !list.isEmpty { b["models"] = .array(list.map(JSONValue.string)) }
        return (b, nil)
    }

    /// web api-keys.tsx: "all plan models · Tailscale + LAN · 3d left", and keyUse "12/500 req per day · 40k tok".
    public static func apiKeyLines(_ k: GatewayKey, now: Int64) -> (String, String) {
        let nets = ["loopback": "this machine", "lan": "LAN", "tailscale": "Tailscale", "any": "any network"]
        let expired = (k.expiresAt ?? .max) <= now
        let left: String = {
            if k.revoked { return "revoked" }
            if expired { return "expired" }
            guard let at = k.expiresAt else { return "no expiry" }
            let ms = at - now
            return ms >= 2 * 86_400_000 ? "\(Int((Double(ms) / 86_400_000).rounded()))d left" : ms >= 3_600_000 ? "\(Int((Double(ms) / 3_600_000).rounded()))h left" : "\(max(1, Int((Double(ms) / 60_000).rounded())))m left"
        }()
        let first = [(k.models.map { $0.joined(separator: ", ") } ?? "all plan models"), (k.network ?? []).map { nets[$0] ?? $0 }.joined(separator: " + "), left]
            .filter { !$0.isEmpty }.joined(separator: " · ")
        let short = { (n: Int) in n >= 1_000_000 ? String(format: "%.1fM", Double(n) / 1e6) : n >= 10_000 ? "\(Int((Double(n) / 1e3).rounded()))k" : "\(n)" }
        let per = k.budgetPeriod.map { " per \($0)" } ?? ""
        let req = k.maxRequests.map { "\(k.usedRequests ?? 0)/\($0) req\(per)" } ?? "\(k.usedRequests ?? 0) req"
        let tok = k.maxTokens.map { "\(short(k.usedTokens ?? 0))/\(short($0)) tok\(per)" } ?? "\(short(k.usedTokens ?? 0)) tok"
        return (first, "\(req) · \(tok)")
    }

    public struct Route: Sendable, Hashable, Identifiable {
        public let id: String
        public let path: String
        public let help: String
    }

    public static let routes: [Route] = [
        Route(id: "anthropic", path: "/gw/anthropic", help: "Claude Code and other clients of the Anthropic API."),
        Route(id: "openai", path: "/gw/openai", help: "Codex, OpenCode and other clients of the OpenAI API."),
        Route(id: "gemini", path: "/gw/gemini", help: "Gemini CLI and other clients of the Gemini API."),
        Route(id: "provider", path: "/gw/p/<provider>", help: "Any provider set up on the hub, by its id, such as /gw/p/zai."),
    ]

    /// Live keys first, then newest.
    public static func ordered(_ keys: [GatewayKey]) -> [GatewayKey] {
        keys.sorted { a, b in a.revoked != b.revoked ? !a.revoked : a.createdAt > b.createdAt }
    }

    /// Where the lines go, and the lines, for claude, codex or opencode (web snippet).
    public static func snippet(_ cli: String, hub: String, key: String) -> (String, String) {
        let h = hub.hasSuffix("/") ? String(hub.dropLast()) : hub
        switch cli {
        case "claude":
            return ("In your shell profile, on the machine that runs Claude Code.",
                    "export ANTHROPIC_BASE_URL=\"\(h)/gw/anthropic\"\nexport ANTHROPIC_AUTH_TOKEN=\"\(key)\"")
        case "codex":
            return ("In ~/.codex/config.toml, and CONCLAVE_KEY in your shell profile.",
                    "model_provider = \"conclave\"\n\n[model_providers.conclave]\nname = \"Conclave\"\nbase_url = \"\(h)/gw/openai/v1\"\nenv_key = \"CONCLAVE_KEY\"\n\n# shell profile\n# export CONCLAVE_KEY=\"\(key)\"")
        default:
            return ("In opencode.json, in the project or in ~/.config/opencode.",
                    "{\n  \"provider\": {\n    \"conclave\": {\n      \"npm\": \"@ai-sdk/openai-compatible\",\n      \"options\": { \"baseURL\": \"\(h)/gw/openai/v1\", \"apiKey\": \"\(key)\" }\n    }\n  }\n}")
        }
    }
}

extension ConclaveClient {
    public func gatewayKeys() async throws -> [GatewayKey] { try await get(["api", "gateway", "keys"]) }
    public func createGatewayKey(_ name: String, device: String?) async throws -> GatewayKey {
        var b: JSONObject = ["name": .string(name)]
        if let device { b["device"] = .string(device) }
        return try await send("POST", ["api", "gateway", "keys"], JSONValue.object(b))
    }
    public func revokeGatewayKey(_ id: String) async throws { try await sendUnit("DELETE", ["api", "gateway", "keys", id]) }

    /// A model API key (core OwnerKeyInput); the body from GatewayWords.apiKeyBody. The key comes back once.
    public func createApiKey(_ body: JSONObject) async throws -> GatewayKey {
        try await send("POST", ["api", "gateway", "keys"], JSONValue.object(body))
    }

    public func pauseGatewayKey(_ id: String, _ paused: Bool) async throws -> GatewayKey {
        try await send("PATCH", ["api", "gateway", "keys", id], JSONValue.object(["paused": .bool(paused)]))
    }
}
