import Foundation

/// An agent from GET /api/agents (packages/android/client model/Api.kt AgentDef; server routes.ts agentsFor).
/// The fields the app shows; mode and permissionMode stay words so a new one never fails the list.
public struct AgentDef: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    public var description = ""
    /// System prompt body.
    public var prompt = ""
    public var model: String?
    public var tools: [String]?
    public var mode: String?
    public var permissionMode: String?
    public var icon: String?
    public var skills: [String]?
    /// global, agent or none
    public var memory: String?
    public var subagent: Bool?
    public var primary: Bool?
    public var untrusted: Bool?
    public var device: String?
    /// Effort: off, low, medium, high, xhigh or max
    public var thinking: String?
    /// builtin, user, project, plugin, account or claude
    public var source = "user"
    public var plugin: String?
    /// Tool names or patterns it may never use ("Never allowed").
    public var disallowedTools: [String]?
    /// MCP servers it may use; nil: every enabled one.
    public var mcpServers: [String]?
    /// false: no Conclave card in its prompt.
    public var platformCard: Bool?
    /// The file on the hub, for user and project agents.
    public var path: String?
    /// "security" for the sec-* roles.
    public var group: String?
    /// Models to try when its own is out.
    public var fallback: [String]?
    /// A security role's model and fallback as the versions they mean now ("newest" refs filled in by the hub).
    public var resolved: [String]?

    public var id: String { name }

    public init(_ name: String, description: String = "", model: String? = nil, source: String = "user", subagent: Bool? = nil, primary: Bool? = nil) {
        self.name = name
        self.description = description
        self.model = model
        self.source = source
        self.subagent = subagent
        self.primary = primary
    }

    private enum CodingKeys: String, CodingKey {
        case name, description, prompt, model, tools, mode, permissionMode, icon, skills, memory, subagent, primary, untrusted, device, thinking, source, plugin, disallowedTools, mcpServers, platformCard, path, group, fallback, resolved
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        description = try c.or(.description, "")
        prompt = try c.or(.prompt, "")
        model = try c.opt(.model)
        tools = try c.opt(.tools)
        mode = try c.opt(.mode)
        permissionMode = try c.opt(.permissionMode)
        icon = try c.opt(.icon)
        skills = try c.opt(.skills)
        memory = try c.opt(.memory)
        subagent = try c.opt(.subagent)
        primary = try c.opt(.primary)
        untrusted = try c.opt(.untrusted)
        device = try c.opt(.device)
        thinking = try c.opt(.thinking)
        source = try c.or(.source, "user")
        plugin = try c.opt(.plugin)
        disallowedTools = try c.opt(.disallowedTools)
        mcpServers = try c.opt(.mcpServers)
        platformCard = try c.opt(.platformCard)
        path = try c.opt(.path)
        group = try c.opt(.group)
        fallback = try? c.decodeIfPresent([String].self, forKey: .fallback)
        resolved = try? c.decodeIfPresent([String].self, forKey: .resolved)
    }
}

/// Settings > Security roles (web settings/security.tsx): the sec-* agents in the order Security mode works.
public enum SecurityRoles {
    static let order = ["sec-recon", "sec-hunter", "sec-tester", "sec-fuzzer", "sec-validator", "sec-exploiter", "sec-refuter", "sec-chainer", "sec-reporter", "sec-patcher"]

    public static func ordered(_ agents: [AgentDef]) -> [AgentDef] {
        let rank = { (n: String) in order.firstIndex(of: n) ?? order.count }
        return agents.filter { $0.group == "security" }.sorted { rank($0.name) < rank($1.name) }
    }
}

/// The agent editor's rules (web features/agents AgentEditor.tsx, agentWords.tsx).
public enum AgentEdit {
    /// Built in, plugin, Claude Code and other CLIs' agents are files Conclave does not own.
    public static func readOnly(_ a: AgentDef) -> Bool {
        ["builtin", "plugin", "claude"].contains(a.source) || otherCli(a)
    }

    /// Codex, OpenCode, Gemini CLI and shared .agents files: "Copy to user" instead of Duplicate.
    public static func otherCli(_ a: AgentDef) -> Bool { ["codex", "opencode", "gemini", "agents"].contains(a.source) }

    /// Lowercase letters, numbers and dashes; nil when the name is fine.
    public static func nameError(_ name: String, taken: [String]) -> String? {
        let n = name.trimmingCharacters(in: .whitespaces)
        if n.isEmpty { return "Give it a name." }
        guard let f = n.unicodeScalars.first, CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789").contains(f),
              n.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-").contains($0) }) else {
            return "Use lowercase letters, numbers and dashes."
        }
        return taken.contains(n) ? "There is already an agent called \(n)." : nil
    }

    /// Where the file lives, in words (sourcePlace).
    public static func place(_ a: AgentDef) -> String {
        switch a.source {
        case "builtin": "Built into Conclave"
        case "user": "Your agents, " + (a.path ?? "~/.conclave/agents")
        case "project": "This project, " + (a.path ?? ".conclave/agents")
        case "account": "Your agents on this hub"
        case "claude": "Claude Code, " + (a.path ?? "~/.claude/agents")
        case "plugin": "Plugin " + (a.plugin ?? "")
        default: a.path.map { "\(a.source), \($0)" } ?? a.source
        }
    }

    /// PUT /api/agents/:name's body. The hub merges it over the file it has, so a cleared field goes as
    /// null (toFrontmatter drops nulls) and every field the editor shows is sent.
    public static func body(_ d: AgentDef, scope: String) -> JSONObject {
        func list(_ v: [String]?) -> JSONValue { v.map { JSONValue.array($0.map(JSONValue.string)) } ?? .null }
        func str(_ v: String?) -> JSONValue { v.flatMap { $0.isEmpty ? nil : JSONValue.string($0) } ?? .null }
        return [
            "name": .string(d.name.trimmingCharacters(in: .whitespaces)),
            "description": .string(d.description),
            "prompt": .string(d.prompt),
            "model": str(d.model),
            "thinking": str(d.thinking),
            "mode": str(d.mode),
            "device": str(d.device),
            "permissionMode": str(d.permissionMode),
            "memory": str(d.memory),
            "tools": list(d.tools),
            "disallowedTools": list(d.disallowedTools?.isEmpty == true ? nil : d.disallowedTools),
            "skills": list(d.skills?.isEmpty == true ? nil : d.skills),
            "mcpServers": list(d.mcpServers),
            "untrusted": d.untrusted == true ? .bool(true) : .null,
            "primary": .bool(d.primary != false),
            "subagent": d.subagent == true ? .bool(true) : .null,
            // only the off switch is written: on is the default
            "platformCard": d.platformCard == false ? .bool(false) : .null,
            "scope": .string(scope),
        ]
    }

    /// The prompt an agent starts with, as the web's PromptPreview: its prompt, the profile notes it may
    /// read (best first, none when memory is off) and the skills it loads.
    public static func promptPreview(_ d: AgentDef, notes: [MemoryEntry], skills: [NamedItem]) -> String {
        let profile = d.memory == "none" ? [] : notes
            .filter { $0.kind == .profile && ($0.scope == .global || ($0.scope == .agent && $0.scopeKey == d.name)) }
            .sorted { $0.importance > $1.importance }
        let used = skills.filter { d.skills?.contains($0.name) == true }
        let prompt = d.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        var parts = [prompt.isEmpty ? "(no system prompt yet)" : prompt]
        if !profile.isEmpty { parts.append("## About the owner\n" + profile.map { "- \($0.content)" }.joined(separator: "\n")) }
        if !used.isEmpty { parts.append("## Skills\n" + used.map { "- \($0.name): \($0.description)" }.joined(separator: "\n")) }
        return parts.joined(separator: "\n\n")
    }

    /// Ticking a tool or server off a nil list ("every one") starts from all of them; ticking every one back is nil again.
    public static func toggle(_ name: String, in current: [String]?, all: [String]) -> [String]? {
        let cur = current ?? all
        let next = cur.contains(name) ? cur.filter { $0 != name } : cur + [name]
        return next.count == all.count && all.allSatisfy(next.contains) ? nil : next
    }
}

/// GET /api/tools: a tool an agent may be given (core client ToolInfo).
public struct ToolInfo: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    public var description = ""
    public var readOnly = false
    /// builtin or mcp
    public var source = "builtin"
    public var server: String?
    public var id: String { name }

    private enum CodingKeys: String, CodingKey { case name, description, readOnly, source, server }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        description = try c.or(.description, "")
        readOnly = try c.or(.readOnly, false)
        source = try c.or(.source, "builtin")
        server = try c.opt(.server)
    }
}

/// GET /api/skills and GET /api/mcp, the fields the agent editor shows.
public struct NamedItem: Sendable, Hashable, Decodable, Identifiable {
    public var name: String
    public var description = ""
    /// MCP: connected, connecting, failed or disabled
    public var status: String?
    public var tools: Int?
    public var id: String { name }

    private enum CodingKeys: String, CodingKey { case name, description, status, tools }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        description = try c.or(.description, "")
        status = try c.opt(.status)
        tools = try? c.decodeIfPresent(Int.self, forKey: .tools)
    }
}

/// GET /api/agents/:name/default (owner): whether DELETE brings the shipped agent back.
public struct AgentDefaultInfo: Sendable, Hashable, Decodable {
    public var overridden = false
    public var resettable = false

    private enum CodingKeys: String, CodingKey { case overridden, resettable }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        overridden = try c.or(.overridden, false)
        resettable = try c.or(.resettable, false)
    }
}

/// Which agents the pickers offer (Android logic/Start.kt, ui/agents/AgentsScreen.kt).
public enum AgentPicks {
    /// An agent Code may start in place of its own: not the chat or the assistant agent.
    public static func customAgent(_ name: String?) -> Bool {
        guard let name, !name.trimmingCharacters(in: .whitespaces).isEmpty else { return false }
        return name != "chat" && name != StartMode.assistantAgent
    }

    /// The agents offered next to the default coding agent: custom ones (not shipped, not a subagent,
    /// not the chat or assistant agent), and the one picked even when it is not (Start.customAgents).
    public static func customAgents(_ agents: [AgentDef], picked: String? = nil) -> [AgentDef] {
        agents.filter { a in
            a.name != StartMode.codeAgent && customAgent(a.name)
                && ((a.primary != false && a.subagent != true && a.source != "builtin") || a.name == picked)
        }
    }

    /// The New session sheet's Agent row: the mode's own agent first (Coder or Security), the other shipped
    /// one, then the custom agents. Names as the hub lists them; the shipped two get their words.
    public static func startChoices(_ agents: [AgentDef], mode: StartMode, picked: String? = nil) -> [(String, String)] {
        let own = mode == .security ? StartMode.securityAgent : StartMode.codeAgent
        let other = mode == .security ? StartMode.codeAgent : StartMode.securityAgent
        let custom = customAgents(agents, picked: picked).filter { $0.name != StartMode.securityAgent }.map { ($0.name, $0.name) }
        return [(own, label(own)), (other, label(other))] + custom
    }

    /// The Agents page's two groups (AgentsScreen.kt): agents one starts, then subagents. Names once each.
    public static func sections(_ agents: [AgentDef]) -> (primary: [AgentDef], sub: [AgentDef]) {
        var seen = Set<String>()
        let unique = agents.filter { seen.insert($0.name).inserted }
        return (unique.filter { $0.primary != false && $0.subagent != true }, unique.filter { !($0.primary != false && $0.subagent != true) })
    }

    /// Where the session menu's agent switch goes: agents one starts, never the chat agent.
    public static func switchable(_ agents: [AgentDef]) -> [AgentDef] {
        sections(agents).primary.filter { $0.name != "chat" }
    }

    public static func label(_ name: String) -> String {
        switch name {
        case StartMode.codeAgent: "Coder"
        case StartMode.securityAgent: "Security"
        case StartMode.assistantAgent: "Assistant"
        default: name
        }
    }
}
