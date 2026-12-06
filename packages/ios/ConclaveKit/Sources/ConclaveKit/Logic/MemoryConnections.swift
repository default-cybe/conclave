import Foundation

/// GET /api/memory/connections: another memory store Conclave searches and, by mode, saves to.
/// Credentials come back masked; the app never sends options back, so they stay as saved.
public struct MemoryConnection: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name = ""
    public var type = ""
    public var enabled = true
    /// mirror, read or external.
    public var mode = "mirror"
    public var search = true
    public var options: JSONObject = [:]
    public var status = Status()
    public var capabilities: JSONObject = [:]

    public struct Status: Sendable, Hashable, Decodable {
        public var state = "unknown"
        public var lastError: String?
        public var failures = 0
        public var retryAt: Int64?
        public var imported = 0
        public var lastSync: JSONObject?

        public init() {}
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            state = (try? c.or(.state, "unknown")) ?? "unknown"
            lastError = try? c.opt(.lastError)
            failures = (try? c.or(.failures, 0)) ?? 0
            retryAt = try? c.opt(.retryAt)
            imported = (try? c.or(.imported, 0)) ?? 0
            lastSync = try? c.opt(.lastSync)
        }
        enum CodingKeys: String, CodingKey { case state, lastError, failures, retryAt, imported, lastSync }
    }

    public init(id: String, name: String, type: String, enabled: Bool = true, mode: String = "mirror", options: JSONObject = [:], status: Status = Status()) {
        self.id = id
        self.name = name
        self.type = type
        self.enabled = enabled
        self.mode = mode
        self.options = options
        self.status = status
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.or(.name, id)) ?? id
        type = (try? c.or(.type, "")) ?? ""
        enabled = (try? c.or(.enabled, true)) ?? true
        mode = (try? c.or(.mode, "mirror")) ?? "mirror"
        search = (try? c.or(.search, true)) ?? true
        options = (try? c.or(.options, JSONObject())) ?? [:]
        status = (try? c.or(.status, Status())) ?? Status()
        capabilities = (try? c.or(.capabilities, JSONObject())) ?? [:]
    }
    enum CodingKeys: String, CodingKey { case id, name, type, enabled, mode, search, options, status, capabilities }
}

/// POST /api/memory/connections/:id/test.
public struct MemoryConnectionTest: Sendable, Hashable, Decodable {
    public struct Step: Sendable, Hashable, Decodable {
        public var step = ""
        public var ok = false
        public var detail: String?
    }
    public var ok = false
    public var latencyMs = 0
    public var steps: [Step] = []
    public var error: String?
    public var hint: String?
}

/// POST /api/memory/connections/:id/sync.
public struct MemorySyncResult: Sendable, Hashable, Decodable {
    public var added = 0
    public var updated = 0
    public var removed = 0
    public var unchanged = 0
    public var skipped = 0
}

/// GET /api/mcp-server/snippets: the hub's own MCP endpoint for other CLIs.
public struct McpServerSnippets: Sendable, Hashable, Decodable {
    public struct Tool: Sendable, Hashable, Decodable {
        public var name = ""
        public var description = ""
        public var readOnly = false
    }
    public struct Step: Sendable, Hashable, Decodable {
        public var cli = ""
        public var command: String?
        public var file = ""
        public var snippet = ""
        public var note: String?
    }
    public var url = ""
    public var tools: [Tool] = []
    public var tokenEnv = "CONCLAVE_TOKEN"
    public var http: [Step] = []
    public var stdio: [Step] = []
    public var notes: [String] = []
}

/// The Memory page's Connections and Share words (web features/memory/words.ts, Notes.tsx tagParts).
public enum MemoryConnectionWords {
    public static func typeName(_ t: String) -> String {
        ["basic-memory": "Basic Memory", "mcp": "MCP", "http": "HTTP", "mem0": "mem0", "cognee": "Cognee"][t] ?? t
    }

    public static let modes = ["mirror", "read", "external"]

    public static func mode(_ m: String) -> (label: String, words: String) {
        switch m {
        case "read": ("Read", "Search and import only")
        case "external": ("External", "Saves here instead of Conclave")
        default: ("Mirror", "Saves here and in Conclave")
        }
    }

    /// The store's address: its url, mcpServers entry, command, or the type's default.
    public static func whereOf(_ c: MemoryConnection) -> String {
        let s = { (k: String) in c.options[k]?.string.flatMap { $0.isEmpty ? nil : $0 } }
        if let u = s("url") { return u }
        if let srv = s("server") { return "mcpServers.\(srv)" }
        if let cmd = s("command") { return ([cmd] + (c.options["args"]?.array ?? []).compactMap(\.string)).joined(separator: " ") }
        if c.type == "basic-memory" { return "uvx basic-memory mcp" }
        if c.type == "mcp" && s("preset") != "custom" { return "npx @modelcontextprotocol/server-memory" }
        if c.type == "mem0" { return "api.mem0.ai" }
        return ""
    }

    public enum Tone: Sendable { case ok, fault, warn, dim }

    /// "ok", "failed" with the hub's message, "resting until 14:05", "off", "not checked yet".
    public static func state(_ s: MemoryConnection.Status, now: Int64) -> (word: String, tone: Tone, detail: String?) {
        let state = s.state == "backoff" && (s.retryAt ?? .max) <= now ? "error" : s.state
        switch state {
        case "ok": return ("ok", .ok, nil)
        case "disabled": return ("off", .dim, nil)
        case "backoff":
            let at = s.retryAt.map { " until " + Date(timeIntervalSince1970: Double($0) / 1000).formatted(date: .omitted, time: .shortened) } ?? ""
            return ("resting\(at)", .warn, s.lastError ?? "Failed \(s.failures) times in a row. Live search skips it for now.")
        case "error": return ("failed", .fault, s.lastError)
        default: return ("not checked yet", .dim, nil)
        }
    }

    public static func sync(_ r: MemorySyncResult) -> String {
        var parts = ["\(r.added) added", "\(r.updated) updated", "\(r.removed) removed", "\(r.unchanged) unchanged"]
        if r.skipped > 0 { parts.append("\(r.skipped) skipped") }
        return parts.joined(separator: ", ")
    }

    /// "search, save, import" from the capabilities, or "Nothing yet".
    public static func capabilities(_ c: JSONObject) -> String {
        let can = [("search", "search"), ("write", "save"), ("pull", "import")].filter { c[$0.0]?.bool == true }.map(\.1)
        return can.isEmpty ? "Nothing yet" : can.joined(separator: ", ")
    }

    static let toolTags = ["claude-code": "Claude Code", "codex": "Codex", "gemini": "Gemini CLI", "opencode": "OpenCode"]

    /// Where an imported note came from ("Basic Memory", "Goals", "Claude Code memory files"), and the tags left to show.
    public static func origin(_ tags: [String], connections: [MemoryConnection]) -> (from: String?, tags: [String]) {
        if let source = tags.first(where: { $0.hasPrefix("source:") }) {
            let id = String(source.dropFirst(7))
            let rest = tags.filter { $0 != "imported" && !$0.hasPrefix("source:") && !(id == "@goals" && $0 == "goal") }
            if id == "@goals" { return ("Goals", rest) }
            return (connections.first { $0.id == id }?.name ?? id, rest)
        }
        if let tool = tags.first(where: { toolTags[$0] != nil }) {
            return ("\(toolTags[tool]!) memory files", tags.filter { $0 != tool })
        }
        return (nil, tags)
    }

    /// Profile notes first (always given to agents), most important then most used; the rest keep their order.
    public static func ordered(_ notes: [MemoryEntry]) -> [MemoryEntry] {
        let profile = notes.filter { $0.kind == .profile }.sorted { ($0.importance, $0.useCount) > ($1.importance, $1.useCount) }
        return profile + notes.filter { $0.kind != .profile }
    }
}

extension ConclaveClient {
    public func memoryConnections() async throws -> [MemoryConnection] { try await get(["api", "memory", "connections"]) }

    public func updateMemoryConnection(_ id: String, _ patch: JSONObject) async throws -> MemoryConnection {
        try await send("PATCH", ["api", "memory", "connections", id], JSONValue.object(patch))
    }

    public func testMemoryConnection(_ id: String) async throws -> MemoryConnectionTest {
        try await call("POST", ["api", "memory", "connections", id, "test"])
    }

    public func syncMemoryConnection(_ id: String) async throws -> MemorySyncResult {
        try await call("POST", ["api", "memory", "connections", id, "sync"])
    }

    /// Removes the notes this connection imported.
    public func clearImportedMemory(_ id: String) async throws { try await sendUnit("DELETE", ["api", "memory", "connections", id, "imported"]) }

    /// Also removes the notes it imported unless keepImported.
    public func removeMemoryConnection(_ id: String, keepImported: Bool) async throws {
        let _: JSONValue = try await call("DELETE", ["api", "memory", "connections", id], query: [("keepImported", keepImported ? "1" : nil)])
    }

    public func mcpServerSnippets() async throws -> McpServerSnippets { try await get(["api", "mcp-server", "snippets"]) }
}
