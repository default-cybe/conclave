import Foundation

// Extensions (web features/extensions; docs/extensions/IA.md): MCP servers, skills (and the ones agents
// wrote), plugins and hooks. Every decoder is lenient: a field an older hub leaves out takes its default.

public struct McpServer: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    /// connected, connecting, failed or disabled
    public var status = "connected"
    public var tools = 0
    public var error: String?
    /// config, plugin or project
    public var origin: String?
    public var plugin: String?
    /// stdio, http or sse
    public var transport: String?
    public var enabled = true
    /// connected or needs-auth, for an OAuth server
    public var auth: String?
    public var id: String { name }

    private enum K: String, CodingKey { case name, status, tools, error, origin, plugin, transport, enabled, auth }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        status = (try? c.or(.status, "connected")) ?? "connected"
        tools = (try? c.or(.tools, 0)) ?? 0
        error = try? c.opt(.error)
        origin = try? c.opt(.origin)
        plugin = try? c.opt(.plugin)
        transport = try? c.opt(.transport)
        enabled = (try? c.or(.enabled, status != "disabled")) ?? (status != "disabled")
        auth = try? c.opt(.auth)
    }
}

public struct SkillInfo: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    public var description = ""
    /// builtin, user, project, plugin...
    public var source = "user"
    public var plugin: String?
    public var id: String { name }

    private enum K: String, CodingKey { case name, description, source, plugin }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        description = (try? c.or(.description, "")) ?? ""
        source = (try? c.or(.source, "user")) ?? "user"
        plugin = try? c.opt(.plugin)
    }
}

/// A skill an agent wrote (SkillManage): on or off, editable.
public struct LearnedSkill: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    public var description = ""
    public var enabled = true
    public var disabledReason: String?
    public var sessionTitle: String?
    public var project: String?
    public var id: String { name }

    private enum K: String, CodingKey { case name, description, enabled, disabledReason, sessionTitle, project }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        description = (try? c.or(.description, "")) ?? ""
        enabled = (try? c.or(.enabled, true)) ?? true
        disabledReason = try? c.opt(.disabledReason)
        sessionTitle = try? c.opt(.sessionTitle)
        project = try? c.opt(.project)
    }
}

public struct PluginInfo: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    public var description = ""
    public var version: String?
    public var enabled = true
    public var source = ""
    /// False when the plugin's hooks are off (its skills, agents and commands stay).
    public var hooksEnabled = true
    /// Set when its npm dependencies failed: the command to run by hand.
    public var depsCommand: String?
    public var id: String { name }

    private struct Manifest: Decodable { var description: String?; var version: String? }
    private enum K: String, CodingKey { case name, manifest, version, enabled, source, hooksEnabled, depsCommand }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        let m: Manifest? = try? c.opt(.manifest)
        description = m?.description ?? ""
        version = (try? c.opt(.version)) ?? m?.version
        enabled = (try? c.or(.enabled, true)) ?? true
        source = (try? c.or(.source, "")) ?? ""
        hooksEnabled = (try? c.or(.hooksEnabled, true)) ?? true
        depsCommand = try? c.opt(.depsCommand)
    }
}

/// GET /api/hooks: each event with when it runs and the hook groups on it.
public struct HookEvent: Sendable, Hashable, Decodable, Identifiable {
    public struct Handler: Sendable, Hashable, Decodable {
        /// command, prompt or mcp_tool
        public var type = "command"
        public var command: String?
        public var prompt: String?
        public var timeout: Double?

        private enum K: String, CodingKey { case type, command, prompt, timeout }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            type = (try? c.or(.type, "command")) ?? "command"
            command = try? c.opt(.command)
            prompt = try? c.opt(.prompt)
            timeout = try? c.opt(.timeout)
        }

        /// What it runs, in one line.
        public var what: String { command ?? prompt ?? type }
    }

    public struct Group: Sendable, Hashable, Decodable {
        public var matcher: String?
        /// Where it comes from: user, project, plugin...
        public var source = "user"
        public var plugin: String?
        public var active = true
        public var editable = false
        public var hooks: [Handler] = []

        private enum K: String, CodingKey { case matcher, source, plugin, active, editable, hooks }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            matcher = try? c.opt(.matcher)
            // source is an object on newer hubs ({scope, ...}); keep its scope word
            if let s: String = try? c.opt(.source) { source = s } else if let o: [String: JSONValue] = try? c.opt(.source) { source = o["scope"]?.string ?? o["kind"]?.string ?? "user" }
            plugin = try? c.opt(.plugin)
            active = (try? c.or(.active, true)) ?? true
            editable = (try? c.or(.editable, false)) ?? false
            hooks = (try? c.or(.hooks, [Handler]())) ?? []
        }
    }

    public var event: String
    public var gloss = ""
    public var groups: [Group] = []
    public var id: String { event }

    private enum K: String, CodingKey { case event, gloss, groups }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        event = try c.decode(String.self, forKey: .event)
        gloss = (try? c.or(.gloss, "")) ?? ""
        groups = (try? c.or(.groups, [Group]())) ?? []
    }
}

public struct HooksOverview: Sendable, Hashable, Decodable {
    public var events: [HookEvent] = []
    private enum K: String, CodingKey { case events }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        events = (try? c.or(.events, [HookEvent]())) ?? []
    }
}

public enum ExtensionWords {
    public static func mcpLine(_ s: McpServer) -> String {
        var parts: [String] = []
        switch s.status {
        case "connected": parts.append(s.tools == 1 ? "Connected, 1 tool" : "Connected, \(s.tools) tools")
        case "connecting": parts.append("Connecting")
        case "disabled": parts.append("Off")
        default: parts.append("Failed" + (s.error.map { ": \($0)" } ?? ""))
        }
        if s.auth == "needs-auth" { parts.append("needs signing in on the web") }
        if let p = s.plugin { parts.append("from \(p)") } else if s.origin == "project" { parts.append("from the project's .mcp.json") }
        return parts.joined(separator: ", ")
    }

    /// Hook events that have hooks, in the hub's order.
    public static func usedEvents(_ h: HooksOverview) -> [HookEvent] { h.events.filter { !$0.groups.isEmpty } }

    /// A stdio command line split into the command and its arguments, as the add form takes it.
    public static func splitCommand(_ line: String) -> (String, [String])? {
        let parts = line.split(separator: " ", omittingEmptySubsequences: true).map(String.init)
        guard let first = parts.first else { return nil }
        return (first, Array(parts.dropFirst()))
    }
}

extension ConclaveClient {
    public func mcpStatus() async throws -> [McpServer] { try await get(["api", "mcp"]) }
    public func restartMcp(_ name: String) async throws { try await sendUnit("POST", ["api", "mcp", name, "restart"]) }
    /// config: type, command, args, url, headers... (core config McpServerConfig).
    public func addMcpServer(_ name: String, config: JSONObject) async throws {
        try await sendUnit("POST", ["api", "mcp"], JSONValue.object(["name": .string(name), "config": .object(config), "scope": .string("user")]))
    }
    public func setMcpEnabled(_ name: String, _ on: Bool) async throws { try await sendUnit("PATCH", ["api", "mcp", name], JSONValue.object(["enabled": .bool(on)])) }
    public func removeMcpServer(_ name: String) async throws { try await sendUnit("DELETE", ["api", "mcp", name]) }

    public func skillList() async throws -> [SkillInfo] { try await get(["api", "skills"]) }
    public func learnedSkills() async throws -> [LearnedSkill] { try await get(["api", "skills", "learned"]) }
    public func setLearnedSkill(_ name: String, enabled: Bool) async throws {
        try await sendUnit("PATCH", ["api", "skills", "learned", name], JSONValue.object(["enabled": .bool(enabled)]))
    }
    public func deleteLearnedSkill(_ name: String) async throws { try await sendUnit("DELETE", ["api", "skills", "learned", name]) }

    public func plugins() async throws -> [PluginInfo] { try await get(["api", "plugins"]) }
    /// A git url, a marketplace ref ("hookify@claude-plugins-official") or a path on the hub.
    public func installPlugin(_ source: String) async throws { try await sendUnit("POST", ["api", "plugins"], JSONValue.object(["source": .string(source)])) }
    public func setPlugin(_ name: String, _ patch: JSONObject) async throws { try await sendUnit("PATCH", ["api", "plugins", name], JSONValue.object(patch)) }
    public func removePlugin(_ name: String) async throws { try await sendUnit("DELETE", ["api", "plugins", name]) }

    public func hooks() async throws -> HooksOverview { try await get(["api", "hooks"]) }
}
