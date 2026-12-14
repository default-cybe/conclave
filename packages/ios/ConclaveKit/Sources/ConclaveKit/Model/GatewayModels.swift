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
    /// web settings/api-keys.tsx NewApiKeyDialog: the OwnerKeyInput body. `models` empty: every plan
    /// model; `days` nil: no expiry; `net` both, tailscale or any; numbers at or under 0 left out.
    public static func apiKeyBody(name: String, models: String, days: Int?, net: String, period: String, requests: Int?, tokens: Int?, share: Int?, now: Int64) -> JSONObject {
        var budget: JSONObject = ["period": .string(period)]
        if let tokens, tokens > 0 { budget["maxTokens"] = .number(Double(tokens)) }
        if let requests, requests > 0 { budget["maxRequests"] = .number(Double(requests)) }
        if let share, share > 0 { budget["maxWindowShare"] = .number(Double(min(100, share)) / 100) }
        var b: JSONObject = [
            "name": .string(name.trimmingCharacters(in: .whitespaces)), "kind": "owner", "budget": .object(budget), "paidFallback": false,
            "network": .array((net == "both" ? ["tailscale", "lan"] : [net]).map(JSONValue.string)),
            "expires": days.map { .number(Double(now + Int64(max(1, $0)) * 86_400_000)) } ?? .null,
        ]
        let list = models.split(whereSeparator: { $0 == "," || $0.isWhitespace }).map(String.init)
        if !list.isEmpty { b["models"] = .array(list.map(JSONValue.string)) }
        return b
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
