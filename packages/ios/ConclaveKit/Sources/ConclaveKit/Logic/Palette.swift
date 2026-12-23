import Foundation

// Search as the command palette (web components/CommandPalette.tsx, lib/palette.ts, lib/text.ts fuzzy):
// groups Actions, Chats, Sessions, Pages, Agents, Models, Memory; ">" limits to actions, "@" to chats
// and sessions, "#" to memory. Words match in any order, and the commands used lately come first.

public enum Palette {
    public enum Group: String, Sendable, CaseIterable {
        case recent = "Recent", actions = "Actions", chats = "Chats", sessions = "Sessions", pages = "Pages"
        case agents = "Agents", models = "Models", memory = "Memory"
        // the sub lists ("Switch style for this session", "Run a routine now"), each a list of its own
        case style = "Style", runRoutine = "Run routine", runWorkflow = "Run workflow"
    }

    /// One row. `id` says what it does ("go:inbox", "c:<session>", "model:<ref>"); the app runs it.
    public struct Item: Sendable, Hashable, Identifiable {
        public var id: String
        public var group: Group
        public var label: String
        public var detail: String?
        /// Words it is found by.
        public var text: String
        /// Shown with an empty query.
        public var top: Bool

        public init(id: String, group: Group, label: String, detail: String? = nil, text: String? = nil, top: Bool = false) {
            self.id = id
            self.group = group
            self.label = label
            self.detail = detail
            self.text = text ?? label
            self.top = top
        }
    }

    public static let recentMax = 8
    static let caps: [Group: Int] = [.chats: 6, .sessions: 8, .models: 6, .memory: 5, .agents: 5]

    /// The query's limit (">", "@", "#") and the words after it.
    public static func parse(_ q: String) -> (prefix: Character?, query: String) {
        if let c = q.first, ">@#".contains(c) { return (c, String(q.dropFirst()).trimmingCharacters(in: .whitespaces)) }
        return (nil, q.trimmingCharacters(in: .whitespaces))
    }

    /// A direct substring scores highest, near the start; else the letters in order. -1 for no match.
    public static func fuzzy(_ query: String, _ target: String) -> Double {
        let q = Array(query.lowercased().trimmingCharacters(in: .whitespaces))
        if q.isEmpty { return 0 }
        let t = Array(target.lowercased())
        if let at = firstIndex(of: q, in: t) { return 1000 - Double(at) * 2 - Double(t.count - q.count) * 0.1 }
        var score = 0.0, ti = 0, streak = 0
        for ch in q where ch != " " {
            guard let found = t[min(ti, t.count)...].firstIndex(of: ch) else { return -1 }
            streak = found == ti ? streak + 1 : 0
            score += 10 + Double(streak * 5) - Double(found - ti)
            if found == 0 || " /_-.".contains(t[found - 1]) { score += 8 }
            ti = found + 1
        }
        return score
    }

    private static func firstIndex(of q: [Character], in t: [Character]) -> Int? {
        guard q.count <= t.count else { return nil }
        for i in 0...(t.count - q.count) where t[i] == q[0] && Array(t[i..<(i + q.count)]) == q { return i }
        return nil
    }

    /// Each word matches somewhere; a whole-phrase match still wins.
    public static func fuzzyWords(_ query: String, _ target: String) -> Double {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        let whole = fuzzy(query, target)
        if words.count < 2 { return whole }
        var sum = 0.0
        for w in words {
            let s = fuzzy(w, target)
            if s < 0 { return whole }
            sum += s
        }
        return max(whole, sum / Double(words.count))
    }

    /// The id at the front, once, at most `recentMax`.
    public static func pushRecent(_ list: [String], _ id: String) -> [String] {
        Array(([id] + list.filter { $0 != id }).prefix(recentMax))
    }

    /// Best match first; a command used lately gets a lift.
    public static func rank(_ items: [Item], _ query: String, recent: [String]) -> [Item] {
        guard !query.isEmpty else { return items }
        let scored = items.compactMap { it -> (Item, Double)? in
            let s = fuzzyWords(query, it.text)
            guard s >= 0 else { return nil }
            let r = recent.firstIndex(of: it.id).map { Double((recentMax - $0) * 40) } ?? 0
            return (it, s + r)
        }
        return scored.enumerated().sorted { a, b in a.element.1 != b.element.1 ? a.element.1 > b.element.1 : a.offset < b.offset }.map(\.element.0)
    }

    /// What the palette lists for this query, in groups. Empty: the commands used lately, the newest
    /// conversations, then the usual actions. With words: the group with the best match first.
    /// `sub`: a sub list (Pick a model) is ranked whole, at most 80, as the web's.
    public static func shown(_ items: [Item], _ q: String, recent: [String], sub: Bool = false) -> [(group: Group, items: [Item])] {
        if sub {
            let list = Array(rank(items, q.trimmingCharacters(in: .whitespaces), recent: recent).prefix(80))
            var order: [Group] = []
            for i in list where !order.contains(i.group) { order.append(i.group) }
            return order.map { g in (g, list.filter { $0.group == g }) }
        }
        let (prefix, query) = parse(q)
        let pool: [Item] = switch prefix {
        case ">": items.filter { $0.group == .actions }
        case "@": items.filter { $0.group == .chats || $0.group == .sessions }
        case "#": items.filter { $0.group == .memory }
        default: items
        }
        var out: [Item]
        if query.isEmpty {
            if prefix != nil {
                out = Array(pool.prefix(40))
            } else {
                let convo: (Item) -> Bool = { $0.group == .chats || $0.group == .sessions }
                let used = recent.compactMap { k in pool.first { $0.id == k && !convo($0) } }.prefix(5)
                let shownIds = Set(used.map(\.id))
                let latest = pool.filter { convo($0) && $0.top }
                let actions = pool.filter { $0.group == .actions && $0.top && !shownIds.contains($0.id) }.prefix(6)
                out = (used + latest).map { var i = $0; i.group = .recent; return i } + actions
            }
        } else {
            let base = rank(prefix == nil ? pool.filter { $0.group != .memory || query.count >= 2 } : pool, query, recent: recent)
            var count: [Group: Int] = [:]
            out = base.filter { i in
                count[i.group, default: 0] += 1
                return count[i.group]! <= (caps[i.group] ?? 12)
            }
        }
        var order: [Group] = []
        for g in (query.isEmpty ? [] : out.map(\.group)) + Group.allCases where !order.contains(g) { order.append(g) }
        return order.compactMap { g in
            let list = out.filter { $0.group == g }
            return list.isEmpty ? nil : (g, list)
        }
    }

    /// The hub owner's pages (web nav.ts OWNER_PAGES): a member's Search leaves them out, Recent too.
    public static let ownerPages: Set<String> = ["friends", "shares", "remote"]

    /// The pages this person may open; Meetings, and Security's Bug dashboard, only while they are on.
    public static func pages(member: Bool, meetings: Bool, security: Bool = true) -> [(page: String, label: String, words: String)] {
        pages.filter { (!member || !ownerPages.contains($0.page)) && (meetings || $0.page != "meetings") && (security || $0.page != "bugs") }
    }

    /// The rows that open a sub list instead of running (web CommandPalette `keep`), and the list each opens.
    public static let subLists: [String: String] = ["run": "routine", "workflow": "workflow", "model": "model", "agent": "agent", "mode": "mode"]

    /// Extensions actions, the hub owner's only (web CommandPalette `ext:`): id "ext:<tab>", label.
    public static let extensionActions: [(tab: String, label: String)] = [
        ("discover", "Find extensions on GitHub"), ("plugins", "Install a plugin"), ("mcp", "Add an MCP server"),
        ("tools", "Test a tool call against the permission rules"), ("sources", "Sync skills and agents to other CLIs"),
    ]

    /// New sessions that start in a style (web CommandPalette "New plan session"): id "style:<mode>".
    public static let styles: [(mode: String, label: String)] = [("plan", "Plan"), ("jury", "Jury"), ("debate", "Debate"), ("loop", "Loop")]

    /// The pages the palette opens: the app's page name, its label, and the words people search for.
    public static let pages: [(page: String, label: String, words: String)] = [
        ("inbox", "Inbox", "approvals questions alerts"), ("today", "Today", "day plan"),
        ("conversations", "All conversations", "archived list"), ("split", "Side by side", "sessions split"),
        ("tasks", "Tasks", "board todo"), ("workflows", "Workflows", "run library"), ("agents", "Agents", "subagents"),
        ("routines", "Routines", "schedule cron"), ("goals", "Goals", "progress"), ("memory", "Memory", "facts import"),
        ("extensions", "Extensions", "skills hooks mcp plugins discover"), ("map", "Map", "running live"),
        ("files", "Files", "documents"), ("canvas", "Canvas", "flows programs"), ("meetings", "Meetings", "notes transcript"),
        ("friends", "Friends", "other hubs share"), ("shares", "Shares", "friends sent received"), ("usage", "Usage", "cost tokens spend"), ("devices", "Devices", "computers pair"),
        ("settings", "Settings", "preferences"), ("providers", "Providers", "keys api plans logins"),
        // web CommandPalette SETTINGS_SECTIONS accounts and limit-fallback
        ("accounts", "Accounts", "accounts plan order priority limits reset budget try now prefix window providers keys api logins subscriptions sign in cliproxyapi models health"),
        ("limitfallback", "Usage fallback", "limit fallback usage limit quota fallback chain next model"),
        ("subscriptions", "Subscriptions", "cliproxyapi plans"), ("people", "People", "members invite family"),
        ("remote", "Remote access", "phone away tunnel tailscale cloudflare"), ("secrets", "Secrets", "passwords keys"),
        ("gateway", "Gateway keys", "claude code codex"), ("audit", "Audit log", "history blocked"),
        ("assistant", "Assistant", "proactive heartbeat quiet hours"), ("updates", "Updates", "version"),
        ("backup", "Backup", "restore"), ("calmail", "Calendar and mail", "events email"),
        ("bugs", "Bug dashboard", "security reports status severity cwe"),
    ]
}
