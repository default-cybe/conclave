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
        public var args: [String]?
        public var server: String?
        public var tool: String?
        public var plugin: String?
        public var pluginRoot: String?

        private enum K: String, CodingKey { case type, command, prompt, timeout, args, server, tool, plugin, pluginRoot }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            type = (try? c.or(.type, "command")) ?? "command"
            command = try? c.opt(.command)
            prompt = try? c.opt(.prompt)
            timeout = try? c.opt(.timeout)
            args = try? c.opt(.args)
            server = try? c.opt(.server)
            tool = try? c.opt(.tool)
            plugin = try? c.opt(.plugin)
            pluginRoot = try? c.opt(.pluginRoot)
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
        public var path: String?
        public var hooks: [Handler] = []
        /// Each handler as the hub sent it, so a save writes back every field (web hooks/model.ts stripHandler).
        public var raw: [JSONValue] = []

        /// Editable here: the user scope (config.json), as web canEdit for scope user.
        public var userScope: Bool { source == "config" }
        /// Editable when a project is picked: <cwd>/.conclave/settings.json (web canEdit for scope project).
        public var projectScope: Bool { source == "project" }
        public func inScope(project: Bool) -> Bool { project ? projectScope : userScope }

        private enum K: String, CodingKey { case matcher, source, plugin, active, editable, path, hooks }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            matcher = try? c.opt(.matcher)
            // source is an object on newer hubs ({scope, ...}); keep its scope word
            if let s: String = try? c.opt(.source) { source = s } else if let o: [String: JSONValue] = try? c.opt(.source) { source = o["scope"]?.string ?? o["kind"]?.string ?? "user" }
            plugin = try? c.opt(.plugin)
            active = (try? c.or(.active, true)) ?? true
            editable = (try? c.or(.editable, false)) ?? false
            path = try? c.opt(.path)
            hooks = (try? c.or(.hooks, [Handler]())) ?? []
            raw = (try? c.or(.hooks, [JSONValue]())) ?? []
        }
    }

    public var event: String
    public var gloss = ""
    /// What a matcher is compared with ("tool name"), or nil when the event ignores matchers.
    public var matcherValue: String?
    public var groups: [Group] = []
    /// Recent handler runs, newest last (the hub keeps 10).
    public var last: [HookRun] = []
    public var id: String { event }

    private enum K: String, CodingKey { case event, gloss, matcherValue, groups, last }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        event = try c.decode(String.self, forKey: .event)
        gloss = (try? c.or(.gloss, "")) ?? ""
        matcherValue = try? c.opt(.matcherValue)
        groups = (try? c.or(.groups, [Group]())) ?? []
        last = (try? c.or(.last, [HookRun]())) ?? []
    }
}

/// Where a handler sits in the user scope: event, group position among that event's user groups, handler.
public struct HookRef: Sendable, Hashable {
    public var event: String
    public var group: Int
    public var handler: Int
    public init(event: String, group: Int, handler: Int) { self.event = event; self.group = group; self.handler = handler }
}

/// Hook editing, as web hooks/model.ts: saveHooks replaces the whole user scope, so every edit rebuilds
/// it from the overview, changes one handler and writes it all back.
public enum HookEdit {
    /// Fields the hub adds to a listed handler that are not stored.
    static let added: Set<String> = ["plugin", "pluginRoot", "tokensPerSession"]

    static func stored(_ h: JSONValue) -> JSONValue {
        guard var o = h.object else { return h }
        for k in added { o[k] = nil }
        return .object(o)
    }

    /// The user scope (config.json) as a HooksConfig: event -> [{matcher?, hooks}].
    public static func userScope(_ ov: HooksOverview) -> JSONObject { scope(ov, project: false) }

    /// One scope as a HooksConfig: the user's config.json, or the picked project's .conclave/settings.json.
    public static func scope(_ ov: HooksOverview, project: Bool) -> JSONObject {
        var out: JSONObject = [:]
        for ev in ov.events {
            let list = ev.groups.filter { $0.inScope(project: project) }
            if list.isEmpty { continue }
            out[ev.event] = .array(list.map { g in
                var o: JSONObject = ["hooks": .array(g.raw.map(stored))]
                if let m = g.matcher, !m.isEmpty { o["matcher"] = .string(m) }
                return .object(o)
            })
        }
        return out
    }

    /// A user group's position among the event's user groups.
    public static func index(_ ev: HookEvent, _ groupAt: Int) -> Int {
        ev.groups.prefix(groupAt).filter(\.userScope).count
    }

    /// A group's position among the event's groups of the same scope.
    public static func index(_ ev: HookEvent, _ groupAt: Int, project: Bool) -> Int {
        ev.groups.prefix(groupAt).filter { $0.inScope(project: project) }.count
    }

    private static func groups(_ cfg: JSONObject, _ event: String) -> [JSONObject] { (cfg[event]?.array ?? []).compactMap(\.object) }
    private static func hooksOf(_ g: JSONObject) -> [JSONValue] { g["hooks"]?.array ?? [] }

    private static func put(_ cfg: inout JSONObject, _ event: String, _ list: [JSONObject]) {
        let kept = list.filter { !hooksOf($0).isEmpty }
        cfg[event] = kept.isEmpty ? nil : .array(kept.map(JSONValue.object))
    }

    /// Put a handler at event + matcher: in place when editing the same spot, else into a group with the same
    /// matcher or a new one (web placeHandler).
    public static func place(_ cfg: JSONObject, event: String, matcher: String, handler: JSONValue, from: HookRef? = nil) -> JSONObject {
        var next = cfg
        let m = matcher.trimmingCharacters(in: .whitespaces)
        let h = stored(handler)
        if let from {
            var list = groups(next, from.event)
            if from.group < list.count {
                var hs = hooksOf(list[from.group])
                let same = from.event == event && (list[from.group]["matcher"]?.string ?? "") == m
                if from.handler < hs.count {
                    if same { hs[from.handler] = h } else { hs.remove(at: from.handler) }
                }
                list[from.group]["hooks"] = .array(hs)
                put(&next, from.event, list)
                if same { return next }
            }
        }
        var list = groups(next, event)
        if let i = list.firstIndex(where: { ($0["matcher"]?.string ?? "") == m }) {
            list[i]["hooks"] = .array(hooksOf(list[i]) + [h])
        } else {
            var g: JSONObject = ["hooks": .array([h])]
            if !m.isEmpty { g["matcher"] = .string(m) }
            list.append(g)
        }
        put(&next, event, list)
        return next
    }

    public static func remove(_ cfg: JSONObject, at: HookRef) -> JSONObject {
        var next = cfg
        var list = groups(next, at.event)
        guard at.group < list.count else { return next }
        var hs = hooksOf(list[at.group])
        if at.handler < hs.count { hs.remove(at: at.handler) }
        list[at.group]["hooks"] = .array(hs)
        put(&next, at.event, list)
        return next
    }

    /// The handler a form makes: a command or a prompt, with a timeout in seconds; other fields of the
    /// handler being edited stay as they were.
    public static func handler(type: String, text: String, timeout: Double?, keep: JSONValue? = nil) -> JSONValue {
        var o = keep?.object ?? [:]
        o["type"] = .string(type)
        o["command"] = nil
        o["prompt"] = nil
        o[type == "prompt" ? "prompt" : "command"] = .string(text)
        o["timeout"] = timeout.map(JSONValue.number)
        return .object(o)
    }

    /// Words for an empty matcher (web anyWords).
    public static func anyWords(_ ev: HookEvent) -> String {
        guard ev.matcherValue != nil else { return "Always" }
        let e = ev.event
        if e.contains("ToolUse") || e.contains("PermissionRequest") { return "Every tool" }
        if e == "SessionStart" { return "Every source" }
        if e == "Notification" { return "Every notification" }
        if e == "SubagentStart" || e == "SubagentStop" { return "Every agent" }
        if e == "PreCompact" { return "Manual and auto" }
        return "Every reason"
    }
}

public struct HooksOverview: Sendable, Hashable, Decodable {
    public var events: [HookEvent] = []
    public init(events: [HookEvent] = []) { self.events = events }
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
        if s.status != "disabled", s.auth == "needs-auth" { parts = ["Not connected"] } else if s.auth == "connected" { parts.append("signed in with OAuth") }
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
    /// An OAuth server's sign-in page; the hub finishes it at its callback.
    public func startMcpOAuth(_ name: String) async throws -> String {
        struct R: Decodable { var authorizeUrl: String }
        let r: R = try await send("POST", ["api", "mcp", name, "oauth", "start"], JSONValue.object([:]))
        return r.authorizeUrl
    }
    public func disconnectMcpOAuth(_ name: String) async throws { try await sendUnit("DELETE", ["api", "mcp", name, "oauth"]) }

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

    public func hooks(cwd: String? = nil) async throws -> HooksOverview { try await get(["api", "hooks"], query: [("cwd", cwd)]) }
    /// PUT /api/hooks at the project scope: replaces <cwd>/.conclave/settings.json's hooks.
    public func saveProjectHooks(_ hooks: JSONObject, cwd: String) async throws {
        try await sendUnit("PUT", ["api", "hooks"], JSONValue.object(["scope": .string("project"), "cwd": .string(cwd), "hooks": .object(hooks)]))
    }
    /// PUT /api/hooks: replaces the whole user scope (config.json).
    public func saveUserHooks(_ hooks: JSONObject) async throws {
        try await sendUnit("PUT", ["api", "hooks"], JSONValue.object(["scope": .string("user"), "hooks": .object(hooks)]))
    }
    /// PATCH /api/mcp/:name with a whole new config (web ServerForm for an existing server).
    public func updateMcpConfig(_ name: String, config: JSONObject) async throws {
        try await sendUnit("PATCH", ["api", "mcp", name], JSONValue.object(["config": .object(config)]))
    }
    public func extensionSources(cwd: String? = nil) async throws -> [ExtensionSource] { try await get(["api", "extensions", "sources"], query: [("cwd", cwd)]) }
    /// POST /api/hooks/lint: the hub's warnings for a hooks list (web HandlerForm lints the draft as you type).
    public func lintHooks(_ hooks: JSONObject) async throws -> [HookLintIssue] {
        try await send("POST", ["api", "hooks", "lint"], JSONValue.object(["hooks": .object(hooks)]))
    }
}

/// One warning from POST /api/hooks/lint (core HookLintIssue).
public struct HookLintIssue: Decodable, Sendable, Hashable {
    public var level: String
    public var event: String
    public var text: String
    /// The whole list with this issue fixed, when a fix is known.
    public var fix: JSONObject?

    public init(level: String, event: String, text: String, fix: JSONObject? = nil) {
        self.level = level; self.event = event; self.text = text; self.fix = fix
    }

    /// False for the errors the form already shows by keeping Save off (no command, prompt or tool), as web does.
    public var shown: Bool {
        !(level == "error" && ["has no command", "has no prompt", "needs \"server\" and \"tool\""].contains { text.contains($0) })
    }

    /// The matcher the fix puts on this event's first group, when it differs from what is typed.
    public func fixedMatcher(_ typed: String) -> String? {
        guard let m = fix?[event]?.array?.first?["matcher"]?.string, m != typed.trimmingCharacters(in: .whitespaces) else { return nil }
        return m
    }
}
