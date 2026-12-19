import Foundation

/// The "/" menu of a composer (web features/chat/slash.ts, the same words): Commands (built in), Skills
/// (what the agent can load, run as /<name> args) and Custom (the hub's and plugins' commands). Settings
/// commands (/mcp, /hooks, /permissions, /agents, /skills, /model, /memory, /context, /cost, /status,
/// /resume, /help, /design) open a sheet over the session; the others run, or wait for their arguments.
/// A session in Chat mode (no tools) gets a smaller set. "@" lists files on the session's device.
public enum SlashSection: String, Sendable, CaseIterable {
    case commands, skills, custom
    public var words: String {
        switch self {
        case .commands: "Commands"
        case .skills: "Skills"
        case .custom: "Custom"
        }
    }
}

/// The sheets a command opens over the session, with their titles (/mcp opens Connectors).
public enum SlashSheet: String, Sendable, CaseIterable, Identifiable {
    case help, mcp, hooks, permissions, agents, skills, model, memory, context, cost, status, resume, design
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .help: "Commands"
        case .mcp: "Connectors"
        case .hooks: "Hooks"
        case .permissions: "Permissions"
        case .agents: "Agents"
        case .skills: "Skills"
        case .model: "Model"
        case .memory: "Memory"
        case .context: "Context"
        case .cost: "Cost"
        case .status: "Status"
        case .resume: "Resume"
        case .design: "Design direction"
        }
    }
}

public struct SlashItem: Sendable, Hashable, Identifiable {
    public var name: String
    public var description: String
    /// <x> is needed, [x] may follow.
    public var arg: String?
    public var section: SlashSection
    /// Where a skill or a custom command comes from: a plugin or a folder.
    public var source: String?
    /// Opens this sheet (with no argument, for a command that also takes one).
    public var sheet: SlashSheet?
    /// Other names it answers to when typed in full (/agent for /agents).
    public var aliases: [String] = []
    /// The row that shows the rest of the commands, with how many it hides.
    public var more: Int?
    public var id: String { section.rawValue + ":" + name }

    public init(_ name: String, _ description: String, arg: String? = nil, section: SlashSection = .commands, source: String? = nil, sheet: SlashSheet? = nil, aliases: [String] = [], more: Int? = nil) {
        self.name = name
        self.description = description
        self.arg = arg
        self.section = section
        self.source = source
        self.sheet = sheet
        self.aliases = aliases
        self.more = more
    }
}

/// What picking an item does: open its sheet, put "/name " in the box for its arguments, run it, or list every command.
public enum SlashPick: Sendable { case sheet, fill, run, more }

public enum Slash {
    /// The commands a bare "/" lists first, so skills show without scrolling (web TOP_COMMANDS).
    public static let topCommands = ["btw", "clear", "compact", "context", "help", "mcp", "model", "permissions", "resume"]
    /// Phones have room for fewer before the skills (web PHONE_TOP_COMMANDS).
    public static let phoneTopCommands = ["btw", "compact", "context", "help", "mcp", "model"]

    private static func b(_ name: String, _ description: String, _ arg: String? = nil, sheet: SlashSheet? = nil, chat: Bool, aliases: [String] = []) -> (SlashItem, Bool) {
        (SlashItem(name, description, arg: arg, sheet: sheet, aliases: aliases), chat)
    }

    /// Built-in commands, by name (web BUILTINS); `chat`: it also fits Chat mode.
    private static let builtins: [(SlashItem, Bool)] = [
        b("agents", "Pick the agent for this session", "[name]", sheet: .agents, chat: false, aliases: ["agent"]),
        b("btw", "Ask a side question; the running turn never sees it", "<question>", chat: true),
        b("clear", "Start a new session with the same settings", chat: true),
        b("compact", "Summarize older messages to free context", "[instructions]", chat: true),
        b("context", "What fills the context now", sheet: .context, chat: false),
        b("cost", "Tokens and cost of this session", sheet: .cost, chat: true),
        b("cwd", "Change the working folder", "<path>", chat: false),
        b("debate", "Let two models argue it out", "[question]", chat: false),
        b("design", "Design direction for UI changes", sheet: .design, chat: false),
        b("device", "Run tools on another device", "[device]", chat: false),
        b("export", "Download this session", "[md|json]", chat: true),
        b("fork", "Fork this session", chat: true),
        b("handoff", "Switch this session to another model", "<provider/model>", chat: true),
        b("help", "Commands and keys", sheet: .help, chat: true),
        b("hooks", "Hooks: on or off, recipes", sheet: .hooks, chat: false),
        b("init", "Write an AGENTS.md that explains this project", chat: false),
        b("jury", "Ask a jury of models", "[question]", chat: false),
        b("mcp", "Connectors: MCP servers for this session", sheet: .mcp, chat: false),
        b("memory", "What it remembers here, and the memory switch", sheet: .memory, chat: true),
        b("mode", "Agent, chat, plan, jury, debate or loop", "[mode]", chat: true),
        b("model", "Model and effort", "[provider/model]", sheet: .model, chat: true),
        b("move", "Copy this folder to the hub and run there", "hub --copy", chat: false),
        b("new", "New session with the same agent", chat: true),
        b("permissions", "Permission mode and rules", sheet: .permissions, chat: false),
        b("resume", "Open an earlier session", sheet: .resume, chat: true),
        b("review", "Second opinion on the last reply", "[model]", chat: false),
        b("rewind", "Undo the last exchange", chat: true),
        b("skills", "Skills this agent can load", sheet: .skills, chat: false),
        b("status", "Model, agent, device, folder and hub", sheet: .status, chat: true),
    ]

    /// The built-in commands of a session in Chat mode (`chat`) or Code, in name order.
    public static func builtinCommands(chat: Bool) -> [SlashItem] { builtins.filter { !chat || $0.1 }.map(\.0) }

    /// A session in Chat mode (no tools), or a chat, gets the small set.
    public static func chatMode(_ s: Session) -> Bool { s.mode == .chat || s.isChat }

    /// The commands a chat's "/" lists (web CHAT_COMMANDS): the Chat-mode set without the sheets a chat has no place for.
    public static let chatCommandNames = ["btw", "compact", "cost", "export", "fork", "model", "new", "rewind", "status"]
    private static let chatWords = ["new": "Start a new chat", "fork": "Branch this chat from the last reply", "cost": "Tokens, cost and context of this chat", "status": "Model, plan and context of this chat", "export": "Download this chat"]
    public static var chatCommands: [SlashItem] {
        builtinCommands(chat: true).filter { chatCommandNames.contains($0.name) }.map { c in
            var c = c
            c.description = chatWords[c.name] ?? c.description
            // /cost and /status open the context panel, /model the model menu
            c.sheet = c.name == "cost" || c.name == "status" ? .context : c.name == "model" ? .model : nil
            return c
        }
    }

    /// True when the agent can load skills: its tool list names Skill, or it has none (all default tools).
    public static func agentHasSkills(_ agent: AgentDef?) -> Bool {
        guard let agent else { return true }
        if agent.disallowedTools?.contains("Skill") == true { return false }
        return agent.tools.map { $0.contains("Skill") } ?? true
    }

    /// The skills of the menu: Code lists them when the agent has the Skill tool; Chat mode whenever the
    /// agent does not disallow Skill, as the hub loads them into the turn there.
    public static func skillItems(chat: Bool, _ skills: [SkillInfo], agent: AgentDef?, taken: Set<String> = []) -> [SlashItem] {
        let ok = chat ? agent?.disallowedTools?.contains("Skill") != true : agentHasSkills(agent)
        guard ok else { return [] }
        return skills.filter { !taken.contains($0.name) }
            .map { SlashItem($0.name, $0.description, arg: "[args]", section: .skills, source: $0.plugin ?? ($0.source == "user" ? nil : $0.source)) }
            .sorted { $0.name < $1.name }
    }

    /// Every item of a session's menu, in sections. A built-in wins over a custom command of the same
    /// name, and a custom command over a skill. The hub's own built-ins (source builtin) are in Commands already.
    public static func items(chat: Bool, skills: [SkillInfo], commands: [CommandDef], agent: AgentDef?, isChat: Bool = false) -> [SlashItem] {
        let base = isChat ? chatCommands : builtinCommands(chat: chat)
        var taken = Set(base.flatMap { [$0.name] + $0.aliases })
        // a chat lists its commands and its skills only (web ChatComposer)
        if isChat { return base + skillItems(chat: true, skills, agent: agent, taken: Set(chatCommandNames)) }
        var seen = Set<String>()
        let custom = commands.filter { $0.source != "builtin" && !taken.contains($0.name) && seen.insert($0.name).inserted }
            .map { SlashItem($0.name, $0.description ?? "", arg: $0.argumentHint.flatMap { $0.isEmpty ? nil : $0 }, section: .custom, source: $0.source) }
            .sorted { $0.name < $1.name }
        for c in custom { taken.insert(c.name) }
        return base + skillItems(chat: chat, skills, agent: agent, taken: taken) + custom
    }

    /// What the menu lists for what follows "/". Typing searches everything. A bare "/" lists the top
    /// commands, a row for the rest, then every skill and custom command; `all` lists every command.
    public static func menuList(_ items: [SlashItem], query: String, all: Bool = false, first: [String] = topCommands) -> [SlashItem] {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty { return filter(items, query) }
        if all { return items }
        let commands = items.filter { $0.section == .commands }
        let top = commands.filter { first.contains($0.name) }
        let hidden = commands.filter { !first.contains($0.name) }.map(\.name)
        // a few of them by name, the ones people look for first
        let named = ["agents", "hooks", "skills", "memory", "cost", "status", "export"].filter(hidden.contains).prefix(4)
        let more = hidden.isEmpty ? [] : [SlashItem("more", named.map { "/" + $0 }.joined(separator: ", "), more: hidden.count)]
        return top + more + items.filter { $0.section != .commands }
    }

    /// Items that match what follows "/", best match first in each section; the sections keep their order.
    public static func filter(_ items: [SlashItem], _ query: String) -> [SlashItem] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return items }
        func score(_ it: SlashItem) -> Double {
            var best = Palette.fuzzy(q, it.name)
            for a in it.aliases { best = max(best, Palette.fuzzy(q, a) - 1) }
            return best
        }
        return SlashSection.allCases.flatMap { section in ranked(items.filter { $0.section == section }, score) }
    }

    /// Matches (score >= 0), best first; equal scores keep their order.
    static func ranked<T>(_ xs: [T], _ score: (T) -> Double) -> [T] {
        let scored: [(offset: Int, item: T, score: Double)] = xs.enumerated().map { ($0.offset, $0.element, score($0.element)) }
        let kept = scored.filter { $0.score >= 0 }
        let sorted = kept.sorted { a, b in a.score != b.score ? a.score > b.score : a.offset < b.offset }
        return sorted.map(\.item)
    }

    /// The item a typed name names: its name or an alias, case does not matter.
    public static func find(_ items: [SlashItem], _ name: String) -> SlashItem? {
        let n = name.lowercased()
        return items.first { $0.name.lowercased() == n } ?? items.first { $0.aliases.contains(n) }
    }

    public static func pickAction(_ item: SlashItem) -> SlashPick {
        if item.more != nil { return .more }
        if item.sheet != nil { return .sheet }
        if item.section == .skills { return .fill }
        if item.arg?.hasPrefix("<") == true { return .fill }
        if item.section == .custom, item.arg != nil { return .fill }
        return .run
    }

    /// The sections of a list, in order, for headings.
    public static func sections(_ items: [SlashItem]) -> [(section: SlashSection, items: [SlashItem])] {
        var out: [(section: SlashSection, items: [SlashItem])] = []
        for it in items {
            if let i = out.firstIndex(where: { $0.section == it.section }) { out[i].items.append(it) } else { out.append((it.section, [it])) }
        }
        return out
    }

    // MARK: Send (web Composer send and runBuiltin)

    /// What Send does with the box's words.
    public enum Route: Sendable, Equatable {
        /// An ordinary message (or one with files: a command never takes files).
        case message
        /// Kept in the box with this line: a side question takes words only.
        case refuse(String)
        /// /btw: asked aside, never the turn or the queue; empty puts "/btw " back.
        case btw(String)
        case export
        /// The app runs it: its sheet, /new, /rewind, /agents name.
        case app(name: String, arg: String)
        /// The hub runs the line: its built-ins, a skill or a custom command.
        case hub
    }

    public static let btwFilesWords = "Ask aside takes words only. Remove the files, or send them as a message."

    /// /btw is always a side question, also before the list has loaded; a command with files is a message.
    public static func route(_ text: String, files: Int, items: [SlashItem]) -> Route {
        guard let c = command(text) else { return .message }
        if c.name.lowercased() == "btw" { return files > 0 ? .refuse(btwFilesWords) : .btw(c.arg) }
        guard files == 0, let it = find(items, c.name) else { return .message }
        guard it.section == .commands else { return .hub }
        if it.name == "export" { return .export }
        // /model and /handoff with a model switch on the hub; bare, a command with a sheet opens it
        if hubRuns.contains(it.name), it.sheet == nil || !c.arg.isEmpty { return .hub }
        return .app(name: it.name, arg: c.arg)
    }

    /// The name typed so far while the box holds "/" and one word; nil otherwise.
    public static func query(_ text: String) -> String? {
        guard text.hasPrefix("/"), !text.contains(where: \.isWhitespace) else { return nil }
        return String(text.dropFirst())
    }

    /// A "/name args" message: the name and what followed it, trimmed. Nil for any other text.
    public static func command(_ text: String) -> (name: String, arg: String)? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("/") else { return nil }
        let name = String(t.dropFirst().prefix { !$0.isWhitespace })
        guard !name.isEmpty else { return nil }
        return (name, argument(t))
    }

    /// What follows the command's name ("/btw why?" gives "why?").
    public static func argument(_ text: String) -> String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let space = t.firstIndex(where: \.isWhitespace) else { return "" }
        return t[space...].trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Commands the hub runs itself (core builtin-commands.ts): the client posts the line.
    public static let hubRuns: Set<String> = ["clear", "compact", "cwd", "debate", "device", "export", "fork", "handoff", "init", "jury", "mode", "model", "move", "review"]

    // MARK: "@" files on the session's device (web Composer.tsx useFileMatches)

    /// What follows "@" in the word before the caret, or nil when no file is being named.
    public static func atQuery(_ text: String, caret: Int? = nil) -> String? {
        let before = String(text.prefix(caret ?? text.count))
        guard let at = before.lastIndex(of: "@") else { return nil }
        if at != before.startIndex, !before[before.index(before: at)].isWhitespace { return nil }
        let rest = before[before.index(after: at)...]
        return rest.contains(where: \.isWhitespace) ? nil : String(rest)
    }

    /// The folder to list for a query and the part of a name to filter by: "src/au" lists src and filters by "au".
    public static func browseFor(cwd: String, query: String) -> (dir: String, needle: String) {
        var base = cwd.isEmpty ? "~" : cwd
        while base.count > 1, base.hasSuffix("/") { base.removeLast() }
        guard let slash = query.lastIndex(of: "/") else { return (base, query) }
        return (base + "/" + query[..<slash], String(query[query.index(after: slash)...]))
    }

    /// Folders first, then by name; filtered by `needle`; ten at most.
    public static func fileMatches(_ list: [FileEntry], needle: String) -> [FileEntry] {
        let sorted = list.sorted { ($0.type == "dir") != ($1.type == "dir") ? $0.type == "dir" : $0.name < $1.name }
        guard !needle.isEmpty else { return Array(sorted.prefix(10)) }
        return Array(ranked(sorted) { Palette.fuzzy(needle, $0.name) }.prefix(10))
    }

    /// A path inside the session's folder, relative to it; any other stays whole.
    public static func relPath(_ path: String, cwd: String?) -> String {
        var base = cwd ?? ""
        while base.hasSuffix("/") { base.removeLast() }
        return !base.isEmpty && path.hasPrefix(base + "/") ? String(path.dropFirst(base.count + 1)) : path
    }

    /// The "@query" before the caret replaced by the file (a folder keeps a "/" to go on); the words after
    /// the caret stay. `caret` is in characters, nil for the end; the new caret is right after the path.
    public static func insertFile(_ text: String, _ entry: FileEntry, cwd: String?, caret: Int? = nil) -> (text: String, caret: Int) {
        let cut = text.index(text.startIndex, offsetBy: min(max(caret ?? text.count, 0), text.count))
        let before = text[..<cut], after = text[cut...]
        guard let at = before.lastIndex(of: "@") else { return (text, before.count) }
        let head = String(before[...at]) + relPath(entry.path, cwd: cwd) + (entry.type == "dir" ? "/" : " ")
        return (head + after, head.count)
    }

    /// The device row of the "@" menu (web DeviceFiles.tsx deviceOrder): the session's device first, then the others by name.
    public static func deviceOrder(_ devices: [Device], current: String?) -> [Device] {
        devices.filter { $0.id == current } + devices.filter { $0.id != current }.sorted { $0.name.lowercased() < $1.name.lowercased() }
    }

    /// Why a device's folder did not list, in a few words (web DeviceFiles.tsx browseReason).
    public static func browseReason(_ error: Error) -> String {
        let api = error as? ConclaveAPIError
        let status = api?.status ?? 0
        let msg = api?.message ?? error.localizedDescription
        let has = { (p: String) in msg.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil }
        if status == 409 { return "Offline" }
        if status == 403 || has("EACCES|EPERM|refused|not allowed|private") { return "Refused: \(msg)" }
        if has("ENOENT|no such file|cannot find") { return "Folder not found" }
        if status == 404 { return "Device not connected" }
        return msg.isEmpty ? "Could not list this folder" : msg
    }

    public static let textOnly = "Only text files can be attached from another device for now."

    /// Why a file from another device is not attached (web DeviceFiles.tsx deviceFileRefusal): the route reads text,
    /// so a binary would arrive mangled. `content` once read: a NUL or an undecodable byte.
    public static func deviceFileRefusal(path: String, content: String? = nil) -> String? {
        // shortcut: text only until the hub has a bytes route; then attach images as images and the rest as files
        let binary = path.range(of: #"\.(png|jpe?g|gif|webp|bmp|ico|heic|tiff?|pdf|zip|gz|tgz|xz|bz2|7z|rar|tar|jar|exe|dll|so|dylib|bin|iso|dmg|mp[34]|mov|mkv|webm|wav|ogg|flac|woff2?|ttf|otf|class|o|a|sqlite|db|docx|xlsx|pptx)$"#, options: [.regularExpression, .caseInsensitive]) != nil
        return binary || content?.unicodeScalars.contains(where: { $0.value == 0 || $0.value == 0xFFFD }) == true ? textOnly : nil
    }

    /// A text file read from another device, attached as "<device>: <name>" (web DeviceFiles.tsx attachFromDevice).
    public static func deviceAttachment(deviceName: String, path: String, content: String) -> Attachment {
        let name = path.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? path
        // shortcut: text files only (the route reads text, 200 KB at most); binary needs a bytes route on the hub
        return Attachment(mediaType: "text/plain", data: Data(content.utf8).base64EncodedString(), name: "\(deviceName): \(name)")
    }
}

/// The design directions for UI work in a Code session (/design, core session/design-directions.ts):
/// one pick, saved in session meta, that the agent reads as a short brief on its next turn.
public enum DesignDirections {
    public struct Direction: Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
        public let detail: String
    }

    public static let all = [
        Direction(id: "system", label: "This app's design system", detail: "Its own tokens, components and design docs."),
        Direction(id: "minimal", label: "Minimal", detail: "Few elements, whitespace, one accent at most."),
        Direction(id: "editorial", label: "Editorial", detail: "Type-led, like a well set magazine page."),
        Direction(id: "dense", label: "Dense dashboard", detail: "Compact rows, aligned numbers, little padding."),
        Direction(id: "playful", label: "Playful", detail: "Warmer color, rounder shapes, light motion."),
        Direction(id: "reference", label: "Match a reference", detail: "A page or a screenshot to match."),
    ]

    /// A reference screenshot's size limit, decoded.
    public static let imageMaxBytes = 5 * 1024 * 1024

    /// The pick on a session's meta: its direction, the page URL and the screenshot's name.
    public struct Pick: Sendable, Hashable {
        public var direction: String
        public var url: String?
        public var image: String?
    }

    public static func read(_ meta: JSONObject?) -> Pick? {
        guard let d = meta?["design"]?.object, let dir = d["direction"]?.string, all.contains(where: { $0.id == dir }) else { return nil }
        let image = d["image"]?.object.flatMap { $0["mediaType"]?.string != nil ? ($0["name"]?.string ?? "screenshot") : nil }
        return Pick(direction: dir, url: d["url"]?.string, image: image)
    }

    /// What + says under "Design direction…".
    public static func plusDetail(_ meta: JSONObject?) -> String { read(meta) != nil ? "Set for this session" : "How UI changes should look" }

    /// The line after Save.
    public static func savedWords(_ direction: String?) -> String {
        guard let direction else { return "Design direction cleared." }
        return "Design direction: \(all.first { $0.id == direction }?.label ?? direction). The agent reads it on its next turn."
    }

    /// PATCH body: `design` null clears; a reference keeps its stored screenshot when `image` is nil, `.null` drops it.
    public static func patch(_ direction: String?, url: String?, image: JSONValue?) -> JSONValue {
        guard let direction else { return .object(["design": .null]) }
        var d: [String: JSONValue] = ["direction": .string(direction)]
        if let url { d["url"] = .string(url) }
        if let image { d["image"] = image }
        return .object(["design": .object(d)])
    }
}
