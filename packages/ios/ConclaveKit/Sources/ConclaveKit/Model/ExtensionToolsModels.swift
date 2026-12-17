import Foundation

// Extensions extras (web features/extensions Overview.tsx, mcp/ServerForm.tsx paste, hooks/ImportDrawer.tsx,
// hooks/TestRunner.tsx, Sources.tsx sync). Every field is optional so an older hub still decodes.

/// GET /api/extensions/overview
public struct ExtensionsOverview: Sendable, Hashable, Decodable {
    public struct Pair: Sendable, Hashable, Decodable { public var installed: Int?; public var enabled: Int?; public var connected: Int? }
    public struct Counts: Sendable, Hashable, Decodable {
        public var tools: Int?
        public var mcpTools: Int?
        public var agents: Int?
        public var skills: Int?
        public var commands: Int?
        public var hookHandlers: Int?
        public var plugins: Pair?
        public var mcpServers: Pair?
    }
    public var counts: Counts?
    public var compat: [String: Bool]?
    /// CLI versions on the hub; null when not installed
    public var clis: [String: String?]?
    public var problems: [ExtensionProblem]?
    public init() {}
}

public struct ExtensionProblem: Sendable, Hashable, Decodable {
    /// mcp, hook, conflict, event or trust
    public var kind: String
    public var name: String?
    public var event: String?
    public var message: String
    public init(kind: String, name: String? = nil, event: String? = nil, message: String) {
        self.kind = kind
        self.name = name
        self.event = event
        self.message = message
    }
}

public struct McpTestResult: Sendable, Hashable, Decodable {
    public var ok: Bool
    public var ms: Double?
    public var tools: Int?
    public var error: String?
}

public struct HookImportResult: Sendable, Hashable, Decodable {
    public var hooks: JSONObject
    public var skipped: [String]?
    public var notes: [String]?
}

public struct HookTestResult: Sendable, Hashable, Decodable {
    public struct Trace: Sendable, Hashable, Decodable {
        public var label: String
        public var result: String
        public var exitCode: Int?
        public var durationMs: Double?
        public var stdout: String?
        public var stderr: String?
        public var note: String?
    }
    public var blocked: Bool
    public var reason: String?
    public var permissionDecision: String?
    public var modelWouldSee: String?
    public var trace: [Trace]?
}

/// POST /api/tools/check (web extensions/Tools.tsx TestForm): the permission check a session runs, nothing executed.
public struct ToolCheckResult: Sendable, Hashable, Decodable {
    /// allow, ask or deny
    public var decision: String
    public var reason: String
    /// The rule that decided, when one did.
    public var rule: String?
    /// "config", "agent", a settings file path, or nil for a mode default.
    public var ruleSource: String?
    /// The dangerous-command guard's reason; nil or false when it did not fire.
    public var dangerous: String?
    /// PreToolUse handlers that would run for this call.
    public var hooks: Int

    enum CodingKeys: String, CodingKey { case decision, reason, rule, ruleSource, dangerous, hooks }

    public init(decision: String, reason: String, rule: String? = nil, ruleSource: String? = nil, dangerous: String? = nil, hooks: Int = 0) {
        self.decision = decision
        self.reason = reason
        self.rule = rule
        self.ruleSource = ruleSource
        self.dangerous = dangerous
        self.hooks = hooks
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        decision = try c.decode(String.self, forKey: .decision)
        reason = try c.decodeIfPresent(String.self, forKey: .reason) ?? ""
        rule = try c.decodeIfPresent(String.self, forKey: .rule)
        ruleSource = try c.decodeIfPresent(String.self, forKey: .ruleSource)
        // the hub sends false when the guard did not fire
        dangerous = try? c.decodeIfPresent(String.self, forKey: .dangerous)
        hooks = try c.decodeIfPresent(Int.self, forKey: .hooks) ?? 0
    }
}

/// The words of the tool-rule tester (web Tools.tsx TestForm and CheckResult).
public enum ToolCheckWords {
    public static let modes = ["default", "acceptEdits", "plan", "bypass"]
    public static let examples = ["git push origin main", "rm -rf /", "bun test", "git status"]

    /// The call's input: Bash takes a command, any other tool a JSON object (empty: no input). A string is what to fix.
    public static func input(tool: String, command: String, json: String) -> Result<JSONObject, ToolCheckInputError> {
        if tool == "Bash" {
            let c = command.trimmingCharacters(in: .whitespacesAndNewlines)
            return c.isEmpty ? .failure(.init("Type a command to check, for example git push origin main.")) : .success(["command": .string(c)])
        }
        let t = json.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return .success([:]) }
        guard let v = try? JSONDecoder().decode(JSONValue.self, from: Data(t.utf8)), let o = v.object else {
            return .failure(.init("The input must be a JSON object, like {\"file_path\": \"/etc/hosts\"}."))
        }
        return .success(o)
    }

    /// The call a result answers: any edit to the tool, its input, the agent, the mode or the folder makes a new one.
    public static func key(tool: String, command: String, json: String, agent: String, mode: String, cwd: String?) -> String {
        let input = (tool == "Bash" ? command : json).trimmingCharacters(in: .whitespacesAndNewlines)
        return [tool, input, agent, mode, cwd ?? ""].joined(separator: "\u{0}")
    }

    /// "Allowed", "Asks first" or "Denied".
    public static func word(_ r: ToolCheckResult) -> String { r.decision == "allow" ? "Allowed" : r.decision == "ask" ? "Asks first" : "Denied" }

    /// Reason, rule, where it is defined, the dangerous-command guard and the hooks, as label and text.
    public static func lines(_ r: ToolCheckResult, tool: String) -> [(String, String)] {
        var out = [("Reason", r.reason), ("Rule", r.rule ?? "No rule matched. The mode decides.")]
        if r.rule != nil { out.append(("Defined in", source(r.ruleSource))) }
        out.append(("Dangerous command guard", r.dangerous.map { "Fired. \($0) A command like this always asks, even with an allow rule." } ?? (tool == "Bash" ? "Did not fire." : "Only checks Bash commands.")))
        out.append(("Hooks", r.hooks > 0 ? "\(r.hooks) PreToolUse \(r.hooks == 1 ? "hook" : "hooks") would run first. A hook can still block the call or answer the prompt." : "No PreToolUse hook matches this call."))
        return out
    }

    static func source(_ s: String?) -> String {
        guard let s else { return "unknown" }
        return s == "config" ? "~/.conclave/config.json" : s == "agent" ? "the agent's own rules" : s
    }
}

public struct ToolCheckInputError: Error, Sendable, Equatable {
    public var message: String
    public init(_ message: String) { self.message = message }
}

public struct SyncClisResult: Sendable, Hashable, Decodable {
    public var written: [String]
    public var dryRun: Bool?
}

/// One problem row: title, the words under it, its state word and the tab it opens.
public struct ProblemRow: Sendable, Hashable {
    public var title: String
    public var meta: String
    public var state: String
    /// fault, warn or dim
    public var tone: String
    public var tab: String
}

public enum ExtensionOverviewWords {
    public static let otherClis: [(cli: String, label: String, compat: String, reads: String)] = [
        ("claude", "Claude Code", "claudeCode", "~/.claude and .claude/"),
        ("codex", "Codex", "codex", "~/.codex and ~/.agents"),
        ("opencode", "OpenCode", "opencode", "~/.config/opencode and .opencode/"),
        ("gemini", "Gemini CLI", "gemini", "~/.gemini and .gemini/"),
    ]

    private static let times = ["", "once", "twice", "three times", "four times", "five times"]

    private static func sentence(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespaces)
        guard let f = t.first else { return t }
        let up = f.uppercased() + t.dropFirst()
        return ".!?".contains(up.last!) ? up : up + "."
    }

    /// web shared/SourceBadge.tsx scopeWord: "claude user" is "Claude Code user".
    private static func scopeWord(_ s: String) -> String {
        if s == "builtin" { return "built in" }
        if s == "~/.agents" { return "shared ~/.agents" }
        if s.hasPrefix(".agents ") { return "shared .agents in " + s.dropFirst(8) }
        let cli = ["claude": "Claude Code", "codex": "Codex", "opencode": "OpenCode", "gemini": "Gemini CLI"]
        let parts = s.split(separator: " ", maxSplits: 1).map(String.init)
        guard parts.count == 2, let name = cli[parts[0]], parts[1].hasPrefix("user") || parts[1].hasPrefix("project") else { return s }
        return name + " " + parts[1]
    }

    private static func andList(_ xs: [String]) -> String {
        xs.count < 2 ? (xs.first ?? "") : xs.dropLast().joined(separator: ", ") + " and " + xs.last!
    }

    /// The hub sends one conflict per shadowed copy; one row per name, in the web's words, problems sorted
    /// mcp, hook, trust, event, conflict.
    public static func rows(_ problems: [ExtensionProblem]) -> [ProblemRow] {
        var out: [ProblemRow] = []
        var conflicts: [String: (kind: String, winner: String?, losers: [String], raw: [String], at: Int)] = [:]
        for p in problems {
            guard p.kind == "conflict", let name = p.name else { out.append(row(p)); continue }
            let parts = p.message.components(separatedBy: " is shadowed by ")
            let head = parts.first?.components(separatedBy: " defined in ") ?? []
            let kind = head.count == 2 ? head[0] : ""
            let key = kind + "\u{0}" + name
            if conflicts[key] == nil {
                conflicts[key] = (kind, nil, [], [], out.count)
                out.append(ProblemRow(title: name, meta: key, state: "shadowed", tone: "dim", tab: "sources"))
            }
            if parts.count == 2, head.count == 2 {
                conflicts[key]?.losers.append(scopeWord(head[1]))
                conflicts[key]?.winner = scopeWord(parts[1])
            } else {
                conflicts[key]?.raw.append(p.message)
            }
        }
        for (key, g) in conflicts {
            let name = String(key.split(separator: "\u{0}", omittingEmptySubsequences: false).last ?? "")
            let kind = g.kind.isEmpty ? "" : g.kind.prefix(1).uppercased() + g.kind.dropFirst() + ". "
            let meta = g.winner.map { "\(kind)In use: the \($0) copy. Shadowed: \(andList(g.losers.map { "the \($0) copy" }))." } ?? g.raw.map(sentence).joined(separator: " ")
            let copies = max(2, g.losers.count + 1)
            out[g.at] = ProblemRow(title: "\(name) is defined \(copies < times.count ? times[copies] : "\(copies) times")", meta: meta, state: "shadowed", tone: "dim", tab: "sources")
        }
        let kinds = out.map { r -> Int in r.tab == "sources" ? 4 : r.tab == "mcp" ? 0 : r.state == "not trusted" ? 2 : r.state == "not fired" ? 3 : 1 }
        return zip(out, kinds).enumerated().sorted { ($0.element.1, $0.offset) < ($1.element.1, $1.offset) }.map(\.element.0)
    }

    private static func row(_ p: ExtensionProblem) -> ProblemRow {
        switch p.kind {
        case "mcp": return ProblemRow(title: "MCP server \(p.name ?? "")", meta: sentence(p.message), state: "failed", tone: "fault", tab: "mcp")
        case "hook":
            let late = p.message.contains("timed out")
            return ProblemRow(title: "\(p.event ?? "") hook \(p.name ?? "")".trimmingCharacters(in: .whitespaces),
                              meta: sentence(p.message) + (late ? " Give it a longer timeout, or make the script return sooner." : " Open it to see what it printed."),
                              state: late ? "timed out" : "failed", tone: "fault", tab: "hooks")
        case "event": return ProblemRow(title: "\(p.event ?? "") hooks", meta: p.message, state: "not fired", tone: "warn", tab: "hooks")
        case "trust": return ProblemRow(title: "This folder is not trusted", meta: sentence(p.message), state: "not trusted", tone: "warn", tab: "hooks")
        default: return ProblemRow(title: p.kind, meta: p.message, state: "", tone: "dim", tab: "mcp")
        }
    }

    /// The Loaded rows: title, words, count, tab.
    public static func loaded(_ c: ExtensionsOverview.Counts) -> [(String, String, Int, String)] {
        let tools = c.tools ?? 0, mcp = c.mcpTools ?? 0
        let p = c.plugins ?? .init(), m = c.mcpServers ?? .init()
        return [
            ("Tools", mcp > 0 ? "\(tools - mcp) built in, \(mcp) from MCP servers" : "\(tools - mcp) built in, none from MCP servers", tools, "mcp"),
            ("Skills", (c.skills ?? 0) > 0 ? "" : "None yet", c.skills ?? 0, "skills"),
            ("Commands", (c.commands ?? 0) > 0 ? "" : "None yet", c.commands ?? 0, "commands"),
            ("Hook handlers", (c.hookHandlers ?? 0) > 0 ? "Scripts that run at fixed points in a session" : "None yet", c.hookHandlers ?? 0, "hooks"),
            ("Plugins", (p.installed ?? 0) > 0 ? "\(p.enabled ?? 0) of \(p.installed ?? 0) on" : "None installed", p.installed ?? 0, "plugins"),
            ("MCP servers", (m.enabled ?? 0) > 0 ? "\(m.enabled ?? 0) on, \(m.connected ?? 0) connected" : "None on", m.enabled ?? 0, "mcp"),
        ]
    }
}

extension HookEdit {
    /// Imported hooks added after the ones in your config, event by event.
    public static func merge(_ base: JSONObject, _ add: JSONObject) -> JSONObject {
        var out = base
        for (event, groups) in add { out[event] = .array((base[event]?.array ?? []) + (groups.array ?? [])) }
        return out
    }

    /// Handlers in a HooksConfig.
    public static func count(_ cfg: JSONObject) -> Int {
        cfg.values.flatMap { $0.array ?? [] }.reduce(0) { $0 + ($1.object?["hooks"]?.array?.count ?? 0) }
    }
}

extension ConclaveClient {
    public func extensionsOverview(cwd: String? = nil) async throws -> ExtensionsOverview { try await get(["api", "extensions", "overview"], query: [("cwd", cwd)]) }
    public func testMcp(_ name: String) async throws -> McpTestResult { try await call("POST", ["api", "mcp", name, "test"]) }
    /// from claude, codex, opencode or gemini: the servers in that CLI's config text.
    public func importMcp(from: String, text: String) async throws -> JSONObject {
        try await send("POST", ["api", "mcp", "import"], JSONValue.object(["from": .string(from), "text": .string(text)]))
    }
    /// A config for addMcpServer as is (POST /api/mcp with the pasted config).
    public func addMcpServerConfig(_ name: String, _ config: JSONValue) async throws {
        try await sendUnit("POST", ["api", "mcp"], JSONValue.object(["name": .string(name), "config": config, "scope": .string("user")]))
    }
    /// from gemini or codex: their hooks as Conclave hooks, not saved.
    public func importHooks(from: String, cwd: String? = nil) async throws -> HookImportResult {
        var b: JSONObject = ["from": .string(from)]
        if let cwd { b["cwd"] = .string(cwd) }
        return try await send("POST", ["api", "hooks", "import"], JSONValue.object(b))
    }
    public func testHook(event: String, input: JSONObject, matcherValue: String?, cwd: String? = nil) async throws -> HookTestResult {
        var b: JSONObject = ["event": .string(event), "input": .object(input)]
        if let cwd { b["cwd"] = .string(cwd) }
        if let m = matcherValue, !m.isEmpty { b["matcherValue"] = .string(m) }
        return try await send("POST", ["api", "hooks", "test"], JSONValue.object(b))
    }
    /// The permission check for one call (POST /api/tools/check), owner only; nothing is executed.
    public func checkTool(_ tool: String, input: JSONObject, agent: String?, mode: String, cwd: String?) async throws -> ToolCheckResult {
        var b: JSONObject = ["tool": .string(tool), "input": .object(input), "mode": .string(mode)]
        if let agent, !agent.isEmpty { b["agent"] = .string(agent) }
        if let cwd { b["cwd"] = .string(cwd) }
        return try await send("POST", ["api", "tools", "check"], JSONValue.object(b))
    }
    /// device nil is the hub.
    public func syncClis(device: String?, only: [String], dryRun: Bool) async throws -> SyncClisResult {
        var b: JSONObject = ["only": .array(only.map(JSONValue.string)), "dryRun": .bool(dryRun)]
        if let device { b["device"] = .string(device) }
        return try await send("POST", ["api", "sync-clis"], JSONValue.object(b))
    }
}
