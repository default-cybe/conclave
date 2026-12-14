import Foundation

/// The composer's "/" menu (Android Start.slashMatches/commandOf, web slash.ts): the hub's commands
/// plus /btw, which the client runs itself, then the agent's skills. A chat (no tools) lists only the
/// built-ins that fit it; skills show in every mode unless the agent cannot load them (web slash.ts).
public enum Slash {
    /// Web BUILTINS' /btw: the hub answers it apart from the transcript, so it is not in /api/commands.
    public static let btw = CommandDef(name: "btw", description: "Ask a side question; the running turn never sees it", argumentHint: "<question>", source: "builtin", chat: true)

    /// The commands a bare "/" lists first (web TOP_COMMANDS and PHONE_TOP_COMMANDS share these).
    static let top = ["btw", "compact", "cost", "init", "export", "clear"]

    /// What the menu can offer here: /btw first, the hub's built-ins (a chat: only those that fit it), custom
    /// ones, then skills (source "skill"). A command wins over a skill of the same name, as on the hub.
    public static func available(_ commands: [CommandDef], chat: Bool, skills: [SkillInfo] = [], agent: AgentDef? = nil) -> [CommandDef] {
        var seen: Set<String> = ["btw"]
        var out = [btw]
        for c in commands where !seen.contains(c.name) && (!chat || c.source != "builtin" || c.chat) {
            seen.insert(c.name)
            out.append(c)
        }
        guard hasSkills(agent) else { return out }
        for k in skills.sorted(by: { $0.name < $1.name }) where !seen.contains(k.name) {
            seen.insert(k.name)
            out.append(CommandDef(name: k.name, description: k.description, argumentHint: "[args]", source: "skill", chat: true))
        }
        return out
    }

    /// The agent can load skills: it does not disallow Skill (web agentHasSkills, every mode).
    public static func hasSkills(_ agent: AgentDef?) -> Bool {
        agent?.disallowedTools?.contains("Skill") != true
    }

    /// The name typed so far while the box holds "/" and one word; nil otherwise.
    public static func query(_ text: String) -> String? {
        guard text.hasPrefix("/"), !text.contains(where: \.isWhitespace) else { return nil }
        return String(text.dropFirst())
    }

    /// The rows for what was typed: a bare "/" puts the top commands first; a name, the ones that
    /// start with it, then the ones that contain it.
    public static func matches(_ text: String, _ commands: [CommandDef], max: Int = 8) -> [CommandDef] {
        guard let q = query(text)?.lowercased() else { return [] }
        if q.isEmpty {
            // then the skills, so they show without typing (web menuList)
            let first = top.compactMap { n in commands.first { $0.name == n } }
            let skills = commands.filter { $0.source == "skill" }
            let rest = commands.filter { !top.contains($0.name) && $0.source != "skill" }
            return Array((first + skills + rest).prefix(max))
        }
        let starts = commands.filter { $0.name.lowercased().hasPrefix(q) }
        let contains = commands.filter { !$0.name.lowercased().hasPrefix(q) && $0.name.lowercased().contains(q) }
        return Array((starts + contains).prefix(max))
    }

    /// The command a message is ("/compact keep the plan" is compact), when it names one offered; else nil.
    /// A skill is nil: "/<skill> args" goes to the hub as a message, and the hub loads the skill.
    public static func commandOf(_ text: String, _ commands: [CommandDef]) -> String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("/") else { return nil }
        let name = String(t.dropFirst().prefix { !$0.isWhitespace })
        guard !name.isEmpty, commands.contains(where: { $0.name == name && $0.source != "skill" }) else { return nil }
        return name
    }

    /// What follows the command's name ("/btw why?" gives "why?").
    public static func argument(_ text: String) -> String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let space = t.firstIndex(where: \.isWhitespace) else { return "" }
        return t[space...].trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
