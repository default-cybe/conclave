import Foundation

// Extensions > Tools (web extensions/Tools.tsx), the plugin marketplace (plugins/Marketplace.tsx) and a
// hook's Last runs (hooks/RunsDrawer.tsx), on the hub's existing routes.

/// GET /api/tools?cwd&agent: a tool with who can use it and what decides a call with no input.
public struct ToolDetail: Sendable, Hashable, Decodable, Identifiable {
    public struct Access: Sendable, Hashable, Decodable { public var name: String; public var visible = false; public var why: String? }
    public struct Permission: Sendable, Hashable, Decodable {
        /// allow, ask or deny
        public var decision = "ask"
        public var reason = ""
        public var rule: String?
        /// "config", a settings file path, or nil for a mode default.
        public var ruleSource: String?
    }

    public var name: String
    public var description = ""
    public var readOnly = false
    public var kind = "builtin"
    public var group = "other"
    public var server: String?
    public var agents: [Access] = []
    public var permission = Permission()
    public var hooks: [String: Int] = [:]
    public var optIn = false
    public var id: String { name }

    private enum K: String, CodingKey { case name, description, readOnly, kind, source, group, server, agents, permission, hooks, optIn }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        description = (try? c.or(.description, "")) ?? ""
        readOnly = (try? c.or(.readOnly, false)) ?? false
        let k = try? c.decodeIfPresent(String.self, forKey: .kind)
        let s = try? c.decodeIfPresent(String.self, forKey: .source)
        kind = k ?? s ?? "builtin"
        group = (try? c.or(.group, "other")) ?? "other"
        server = try? c.opt(.server)
        agents = (try? c.or(.agents, [Access]())) ?? []
        permission = (try? c.or(.permission, Permission())) ?? Permission()
        hooks = (try? c.or(.hooks, [String: Int]())) ?? [:]
        optIn = (try? c.or(.optIn, false)) ?? false
    }
}

extension ToolDetail.Access {
    private enum K: String, CodingKey { case name, visible, why }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        visible = (try? c.or(.visible, false)) ?? false
        why = try? c.opt(.why)
    }
}

/// POST /api/tools/check: the decision a session would make, without running the tool.
public struct ToolCheckResult: Sendable, Hashable, Decodable {
    public var decision = "ask"
    public var reason = ""
    public var rule: String?
    public var ruleSource: String?
    /// The dangerous-command guard's reason, or nil when it did not fire.
    public var dangerous: String?
    public var hooks = 0

    private enum K: String, CodingKey { case decision, reason, rule, ruleSource, dangerous, hooks }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        decision = (try? c.or(.decision, "ask")) ?? "ask"
        reason = (try? c.or(.reason, "")) ?? ""
        rule = try? c.opt(.rule)
        ruleSource = try? c.opt(.ruleSource)
        dangerous = try? c.opt(.dangerous)
        hooks = (try? c.or(.hooks, 0)) ?? 0
    }
}

/// GET /api/marketplace/search.
public struct MarketplaceSearch: Sendable, Hashable, Decodable {
    public struct Market: Sendable, Hashable, Decodable { public var name: String; public var plugins = 0 }
    public struct Item: Sendable, Hashable, Decodable, Identifiable {
        public var name: String
        public var description: String?
        public var category: String?
        public var version: String?
        public var marketplace: String
        public var sourceKind = "other"
        public var installed = false
        public var enabled = false
        /// What to pass to installPlugin, e.g. "hookify@claude-plugins-official".
        public var install: String
        public var id: String { "\(marketplace):\(name)" }
    }
    public var marketplaces: [Market] = []
    public var results: [Item] = []
}

/// One run of a hook handler (HookRunDto).
public struct HookRun: Sendable, Hashable, Decodable {
    public var at: Int64 = 0
    public var sessionId = ""
    public var type = "command"
    public var label = ""
    public var plugin: String?
    public var exitCode: Int?
    public var stdout: String?
    public var stderr: String?
    public var durationMs: Int64 = 0
    public var timedOut = false
    public var result = "noop"
    public var contextChars: Int?
    public var note: String?

    private enum K: String, CodingKey { case at, sessionId, type, label, plugin, exitCode, stdout, stderr, durationMs, timedOut, result, contextChars, note }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        at = (try? c.or(.at, 0)) ?? 0
        sessionId = (try? c.or(.sessionId, "")) ?? ""
        type = (try? c.or(.type, "command")) ?? "command"
        label = (try? c.or(.label, "")) ?? ""
        plugin = try? c.opt(.plugin)
        exitCode = try? c.opt(.exitCode)
        stdout = try? c.opt(.stdout)
        stderr = try? c.opt(.stderr)
        durationMs = Int64(((try? c.or(.durationMs, 0.0)) ?? 0).rounded())
        timedOut = (try? c.or(.timedOut, false)) ?? false
        result = (try? c.or(.result, "noop")) ?? "noop"
        contextChars = try? c.opt(.contextChars)
        note = try? c.opt(.note)
    }
}

extension ConclaveClient {
    public func toolsDetail(cwd: String?, agent: String?) async throws -> [ToolDetail] {
        try await get(["api", "tools"], query: [("cwd", cwd), ("agent", agent)])
    }

    public func checkTool(tool: String, input: JSONObject, agent: String?, mode: String, cwd: String?) async throws -> ToolCheckResult {
        var b: JSONObject = ["tool": .string(tool), "input": .object(input), "mode": .string(mode)]
        if let agent { b["agent"] = .string(agent) }
        if let cwd { b["cwd"] = .string(cwd) }
        return try await send("POST", ["api", "tools", "check"], JSONValue.object(b))
    }

    public func searchMarketplace(q: String?, category: String?, marketplace: String?) async throws -> MarketplaceSearch {
        try await get(["api", "marketplace", "search"], query: [("q", q), ("category", category), ("marketplace", marketplace)])
    }

    public func addMarketplace(_ source: String) async throws { try await sendUnit("POST", ["api", "marketplace"], JSONValue.object(["source": .string(source)])) }
}

/// The web's words for these three views.
public enum ExtensionToolWords {
    static let groupOrder = ["file", "shell", "web", "agents", "memory", "browser", "other"]
    public static let groupLabel = ["file": "Files", "shell": "Shell", "web": "Web", "agents": "Agents and planning", "memory": "Memory", "browser": "Browser", "other": "Other"]

    public struct ToolGroup: Sendable, Hashable, Identifiable {
        public var id: String
        public var mcp: Bool
        public var tools: [ToolDetail]
    }

    /// Built-in groups in their order, then one per MCP server by name.
    public static func groups(_ tools: [ToolDetail]) -> [ToolGroup] {
        let by = Dictionary(grouping: tools, by: \.group)
        let mcp = by.keys.filter { !groupOrder.contains($0) }.sorted()
        return groupOrder.filter { by[$0] != nil }.map { ToolGroup(id: $0, mcp: false, tools: by[$0] ?? []) } + mcp.map { ToolGroup(id: $0, mcp: true, tools: by[$0] ?? []) }
    }

    /// Plugin name to its folder, from the handlers the hub listed, so run labels can show ${CLAUDE_PLUGIN_ROOT}.
    public static func pluginRoots(_ events: [HookEvent]) -> [String: String] {
        var out: [String: String] = [:]
        for e in events { for g in e.groups { for h in g.hooks { if let p = h.plugin, let r = h.pluginRoot { out[p] = r } } } }
        return out
    }

    /// "all agents", "2 of 5 agents", "coder can use".
    public static func agentsWord(_ t: ToolDetail, single: String?) -> String {
        let yes = t.agents.filter(\.visible).count
        if let single, let one = t.agents.first(where: { $0.name == single }) { return "\(one.name) \(one.visible ? "can use" : "cannot")" }
        if t.agents.isEmpty || yes == 0 { return "no agents" }
        if yes == t.agents.count { return "all agents" }
        return "\(yes) of \(t.agents.count) agents"
    }

    /// permissions.allow/ask/deny with the tool moved to `to` (nil removes its rule); every other rule kept.
    public static func moveRule(_ perms: JSONValue?, tool: String, to: String?) -> JSONObject {
        var out: JSONObject = [:]
        for l in ["allow", "ask", "deny"] {
            var list = (perms?[l]?.arrayStrings ?? []).filter { $0 != tool }
            if l == to { list.append(tool) }
            out[l] = .array(list.map(JSONValue.string))
        }
        return out
    }

    /// The permissions list that holds the tool's rule (allow, ask or deny), or nil. Undo moves the tool back
    /// to this list on the hub's current rules, so rules added meanwhile stay.
    public static func ruleList(_ perms: JSONValue?, tool: String) -> String? {
        ["allow", "ask", "deny"].first { (perms?[$0]?.arrayStrings ?? []).contains(tool) }
    }

    public static func decisionWord(_ d: String) -> String { d == "allow" ? "Allowed" : d == "ask" ? "Asks first" : "Denied" }

    public static func kindWords(_ k: String) -> String {
        switch k {
        case "path": return "in the marketplace repo"
        case "github": return "GitHub"
        case "git": return "git"
        case "url": return "git URL"
        case "git-subdir": return "folder of a git repo"
        default: return k
        }
    }

    /// Why a marketplace source is not one the hub takes, or nil.
    public static func marketplaceSourceError(_ s: String) -> String? {
        let v = s.trimmingCharacters(in: .whitespaces)
        if v.isEmpty { return nil }
        if v.range(of: #"^[\w.-]+/[\w.-]+$"#, options: .regularExpression) != nil { return nil }
        if v.range(of: #"^(https?://|git@|ssh://|git://)"#, options: .regularExpression) != nil { return nil }
        if v.hasPrefix("/") || v.hasPrefix("~") { return nil }
        return "Use owner/repo for GitHub, a git URL, or a full path on the hub that starts with / or ~."
    }

    public static func marketplaceErrorHint(_ m: String) -> String {
        let has = { (p: String) in m.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil }
        if has("could not read Username|Repository not found|not found|404") { return "The repo does not exist, or it is private. Check owner/repo, or give a git URL the hub can clone with its own credentials." }
        if has(#"marketplace\.json"#) { return "Point at the folder that holds .claude-plugin/marketplace.json." }
        if has("Could not resolve host|network|timed out") { return "The hub cannot reach the internet. Check its network, then try again." }
        return "Check the source, then try again."
    }

    static let resultWords = ["allow": "allowed", "deny": "denied", "ask": "asked you", "block": "blocked", "rewrite": "changed input", "replace": "replaced output",
                              "context": "added context", "stop": "stopped the turn", "noop": "no change", "error": "error", "timeout": "timed out", "async": "ran in background", "skipped": "skipped"]
    public static func resultWord(_ r: String) -> String { resultWords[r] ?? r }
    /// fault, neutral or dim
    public static func resultTone(_ r: String) -> String {
        if r == "error" || r == "timeout" { return "fault" }
        return ["block", "deny", "ask", "stop", "rewrite", "replace"].contains(r) ? "neutral" : "dim"
    }

    /// The label the hub writes in a run for this handler (web runLabel).
    public static func runLabel(_ h: HookEvent.Handler) -> String {
        if h.type == "prompt" { return String((h.prompt ?? "").prefix(200)) }
        if h.type == "mcp_tool" { return "mcp \(h.server ?? "?") \(h.tool ?? "?")" }
        guard let args = h.args, !args.isEmpty else { return h.command ?? "" }
        return ([h.command ?? ""] + args).joined(separator: " ")
    }

    /// "120ms", "1.4s", "12s", "2m 5s" (web lib/format duration).
    public static func runDuration(_ ms: Int64) -> String {
        if ms < 1000 { return "\(ms)ms" }
        if ms < 60_000 { return ms < 10_000 ? String(format: "%.1fs", Double(ms) / 1000) : "\(Int((Double(ms) / 1000).rounded()))s" }
        return "\(ms / 60_000)m \(Int((Double(ms % 60_000) / 1000).rounded()))s"
    }

    /// A run's time in Last runs (web RunsDrawer): "timed out" or "1.4s".
    public static func runTime(_ r: HookRun) -> String { r.timedOut ? "timed out" : runDuration(r.durationMs) }

    /// A handler's last run (web LastRun): "blocked, exit 2, 1.4s, 5m ago".
    public static func lastRunLine(_ r: HookRun, now: Int64) -> String {
        var parts = [resultWord(r.result)]
        if let e = r.exitCode { parts.append("exit \(e)") }
        if r.result != "async" && r.result != "skipped" { parts.append(runDuration(r.durationMs)) }
        parts.append(AppWords.ago(r.at, now: now))
        return parts.joined(separator: ", ")
    }

    /// "1 recent run", "4 recent runs".
    public static func recentRuns(_ n: Int) -> String { n == 1 ? "1 recent run" : "\(n) recent runs" }

    /// The reason under Permission now, or "" when it only repeats the rule shown below it (web ToolPanel).
    public static func permissionReason(_ p: ToolDetail.Permission) -> String {
        if p.rule != nil, p.reason.range(of: "^(Allowed by rule|Denied by rule|Rule )", options: .regularExpression) != nil { return "" }
        return sentence(p.reason)
    }

    /// The text with a full stop at the end (web shared sentence).
    public static func sentence(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let last = t.last else { return "" }
        return ".!?".contains(last) ? t : t + "."
    }

    /// What a failed check says (web CheckResult).
    public static func checkError(tool: String, _ error: String) -> String {
        if error.hasPrefix("unknown tool") { return "\(tool) is not a tool on this hub. Pick one from the list." }
        if error.hasPrefix("unknown agent") { return "\(error). Pick an agent from the list." }
        return "Could not check the call. \(error)"
    }

    /// Sample inputs for Test a call, as the web pretty-prints them.
    public static let samples: [String: String] = [
        "Read": "{\n  \"file_path\": \"/etc/hosts\"\n}",
        "Write": "{\n  \"file_path\": \"notes/todo.md\",\n  \"content\": \"- check backups\"\n}",
        "Edit": "{\n  \"file_path\": \"src/index.ts\",\n  \"old_string\": \"port: 7420\",\n  \"new_string\": \"port: 7421\"\n}",
        "MultiEdit": "{\n  \"file_path\": \"src/index.ts\",\n  \"edits\": []\n}",
        "Glob": "{\n  \"pattern\": \"**/*.ts\"\n}",
        "Grep": "{\n  \"pattern\": \"TODO\",\n  \"path\": \".\"\n}",
        "WebFetch": "{\n  \"url\": \"https://docs.anthropic.com/en/docs/claude-code/hooks\"\n}",
        "WebSearch": "{\n  \"query\": \"proxmox 9 release notes\"\n}",
        "Task": "{\n  \"description\": \"Find JWT usages\",\n  \"prompt\": \"List every file that signs or verifies a JWT.\",\n  \"subagent_type\": \"explore\"\n}",
        "MemorySave": "{\n  \"content\": \"madx runs Caddy in front of the hub\",\n  \"kind\": \"fact\"\n}",
    ]

    /// One handler's runs out of its event's last runs (web runsFor).
    public static func runsFor(_ last: [HookRun], _ h: HookEvent.Handler) -> [HookRun] {
        let label = runLabel(h)
        return last.filter { $0.label == label && (h.plugin == nil || $0.plugin == nil || $0.plugin == h.plugin) }
    }

    public static func withPluginRoot(_ text: String, _ root: String?) -> String {
        guard let root, !root.isEmpty else { return text }
        return text.replacingOccurrences(of: root, with: "${CLAUDE_PLUGIN_ROOT}")
    }

    /// "Added 4,000 chars to the context, about 1,000 tokens." plus the run's note.
    public static func runNote(_ r: HookRun) -> String? {
        let ctx = r.contextChars.flatMap { $0 > 0 ? "Added \($0.formatted()) chars to the context, about \(Int((Double($0) / 4).rounded()).formatted()) tokens." : nil }
        let s = [ctx, r.note].compactMap { $0 }.joined(separator: " ")
        return s.isEmpty ? nil : s
    }
}
