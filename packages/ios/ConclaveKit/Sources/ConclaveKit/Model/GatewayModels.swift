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

    public init(id: String, name: String, revoked: Bool = false, createdAt: Int64 = 0) {
        self.id = id
        self.name = name
        self.revoked = revoked
        self.createdAt = createdAt
    }

    private enum K: String, CodingKey { case id, name, prefix, device, agent, createdAt, lastUsedAt, revoked, key }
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
    }
}

public enum GatewayWords {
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
}
