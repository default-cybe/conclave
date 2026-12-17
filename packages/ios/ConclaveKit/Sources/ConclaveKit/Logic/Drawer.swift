import Foundation

// The sidebar's grouping and search (Android logic/Drawer.kt and Panel.kt).
// Delegated work and Imported follow Android (logic/Imported.swift). shortcut: the device's home
// folder is not known here (MachineInfo has no home), so "~/x" is not matched to a project location.

/// Chat, Assistant, Code or Security (web lib/sidebar.ts sideModeOf, Android Start.modeOf).
public enum StartMode: String, Sendable, Hashable, CaseIterable {
    case chat, assistant, code, security

    public static let assistantAgent = "assistant"
    public static let securityAgent = "security"
    public static let codeAgent = "coder"

    public static func of(_ s: Session) -> StartMode {
        s.isChat ? .chat : s.agent == assistantAgent ? .assistant : s.agent == securityAgent ? .security : .code
    }

    /// Code and Security list by project, in folders on computers.
    public var inFolders: Bool { self == .code || self == .security }

    /// What New says in this mode (web NEW_WORDS).
    public var newWords: String {
        switch self {
        case .chat: "New chat"
        case .assistant: "Message assistant"
        case .code: "New session"
        case .security: "New hunt"
        }
    }

    /// The empty list's words (web Sidebar ModeSessions).
    public var emptyWords: String {
        switch self {
        case .chat: "No chats."
        case .assistant: "No assistant conversations."
        case .code: "No sessions. They are listed by project."
        case .security: "No hunts. They are listed by project."
        }
    }
}

public enum GroupBy: String, Sendable, CaseIterable {
    case project, device, time

    public var label: String {
        switch self {
        case .project: "Project"
        case .device: "Device"
        case .time: "Time"
        }
    }

    /// The stored choice; Project when nothing, or something unknown, is stored.
    public static func from(_ wire: String?) -> GroupBy { wire.flatMap(GroupBy.init(rawValue:)) ?? .project }
}

/// The order inside each group: newest activity (every app's only order before), newest created, or
/// by name. Pinned stays first. The owner asked for it; web and Android have no sort order yet.
public enum SortBy: String, Sendable, CaseIterable {
    case activity, created, name

    public var label: String {
        switch self {
        case .activity: "Last activity"
        case .created: "Date created"
        case .name: "Name"
        }
    }

    /// Few words for the list heading: "newest", "created", "A to Z".
    public var short: String {
        switch self {
        case .activity: "newest"
        case .created: "created"
        case .name: "A to Z"
        }
    }

    public static func from(_ wire: String?) -> SortBy { wire.flatMap(SortBy.init(rawValue:)) ?? .activity }

    /// The time this order goes by; a session from before createdAt was sent counts its last activity.
    public func stamp(_ s: Session) -> Int64 { self == .created && s.createdAt > 0 ? s.createdAt : s.updatedAt }

    /// True when `a` comes before `b`; ties keep the list's order.
    public func before(_ a: Session, _ b: Session) -> Bool {
        if self == .name {
            let r = Panel.title(a).localizedCaseInsensitiveCompare(Panel.title(b))
            if r != .orderedSame { return r == .orderedAscending }
        }
        return stamp(a) > stamp(b)
    }
}

/// Which conversations the list shows: all, unread, running or waiting on you, or pinned only.
public enum ShowFilter: String, Sendable, CaseIterable {
    case all, unread, active, pinned

    public var label: String {
        switch self {
        case .all: "All"
        case .unread: "Unread"
        case .active: "Running or waiting"
        case .pinned: "Pinned only"
        }
    }

    /// The empty list's words under this filter.
    public var emptyWords: String {
        switch self {
        case .all: "Nothing here."
        case .unread: "Nothing unread."
        case .active: "Nothing is running or waiting on you."
        case .pinned: "Nothing is pinned."
        }
    }

    public static func from(_ wire: String?) -> ShowFilter { wire.flatMap(ShowFilter.init(rawValue:)) ?? .all }

    public func keeps(_ s: Session, waiting: Set<String> = []) -> Bool {
        switch self {
        case .all: true
        case .unread: Panel.unread(s)
        case .active: waiting.contains(s.id) || [.running, .waitingApproval, .waitingInput, .waitingReset].contains(s.status)
        case .pinned: s.pinned
        }
    }
}

/// A row's state word (web SessionList SessionRow): approve and answer in amber, failed in red,
/// resumes HH:MM after a limit, running in signal; waiting when the hub holds an ask for it.
public enum RecentDot: Sendable, Hashable { case none, running, waiting, approve, answer, failed, resumes(Int64?) }

/// One row of the sidebar.
public struct Recent: Sendable, Hashable, Identifiable {
    public var id: String
    public var title: String
    public var isChat: Bool
    public var dot: RecentDot
    /// Finished after it was last opened: the title is bold (hub core session/unread.ts).
    public var unread = false
    /// Quiet words at the row's end: an imported chat's source and date, a delegated job's who and where.
    public var note: String?
    /// A quiet second line: where delegated work came from ("from Capstone chat").
    public var sub: String?
}

public struct DrawerGroup: Sendable, Hashable, Identifiable {
    public var key: String
    public var title: String
    public var items: [Recent]
    public var id: String { key }
}

public enum Panel {
    /// Not archived, not incognito, not a subagent (unless moved to the main list), not a workflow's, a routine's or a `conclave run` (web sidebar.ts modeSessions).
    public static func shown(_ s: Session) -> Bool {
        let moved = s.meta?["movedFrom"]?.object != nil
        return !s.archived && !s.isIncognito && !(s.parentId != nil && !moved) && !headless(s) && s.routineId == nil
    }

    /// A workflow's agent or a `conclave run` one-shot (tagged cli-run): nobody opened it by hand.
    public static func headless(_ s: Session) -> Bool {
        let workflow = s.meta?["workflow"].map { $0 != .null } ?? false
        return workflow || s.tags.contains("workflow") || s.tags.contains("cli-run")
    }

    /// Waiting on you wins over running.
    public static func dot(_ s: Session, asked: Bool = false) -> RecentDot {
        switch s.status {
        case .waitingApproval: return .approve
        case .waitingInput: return .answer
        case _ where asked: return .waiting
        case .error: return .failed
        case .waitingReset: return .resumes(s.resumeAt)
        case .running: return .running
        default: return .none
        }
    }

    /// The hub stamps meta.doneAt when a turn stops and meta.seenAt when it is opened; unread is done
    /// after seen. Sessions from before have no doneAt and read as seen (Android Unread.kt).
    public static func unread(_ s: Session) -> Bool {
        guard let done = s.meta?["doneAt"]?.number else { return false }
        guard let seen = s.meta?["seenAt"]?.number else { return true }
        return done > seen
    }

    /// The session's own title, or "New chat" and "New session" until it has one.
    public static func title(_ s: Session) -> String {
        let t = s.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? (s.isChat ? "New chat" : "New session") : t
    }
}

public enum Drawer {
    public static let pinned = "pinned"
    public static let chats = "chats"
    public static let noProject = "none"

    /// The conversations of `mode` (all when nil) grouped by `by`: Pinned first, then the groups
    /// newest first (by name: A to Z), each in `sort` order; by project, sessions without a folder and
    /// then chats go last; by time, Today to Older on the `sort` stamp. `show` filters the rows.
    /// `query` keeps titles that have it, or for a session its agent, folder or project name.
    public static func groups(
        _ sessions: [Session], mode: StartMode? = nil, by: GroupBy, sort: SortBy = .activity, show: ShowFilter = .all,
        waiting: Set<String> = [], projects: [Project] = [], devices: [Device] = [],
        query: String = "", now: Int64 = nowMs(), zone: TimeZone = .current
    ) -> [DrawerGroup] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let list = sessions.filter { Panel.shown($0) && (mode == nil || StartMode.of($0) == mode) && show.keeps($0, waiting: waiting) }
            .enumerated().sorted { sort.before($0.element, $1.element) || (!sort.before($1.element, $0.element) && $0.offset < $1.offset) }.map(\.element)
        let byDevice = Dictionary(devices.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var out: [DrawerGroup] = []
        for s in list {
            // the assistant's: its home conversation, then History (web sideGroups)
            let home = s.meta?["home"].map { $0 != .null && $0 != .bool(false) } ?? false
            let (key, title) = mode == .assistant ? (home ? ("home", "Assistant") : ("history", "History"))
                : s.pinned ? (pinned, "Pinned")
                : by == .project ? projectGroup(s, projects: projects)
                : by == .device ? deviceGroup(s, byDevice)
                : timeGroup(sort.stamp(s), now: now, zone: zone)
            // a project's or a device's name finds its sessions; Today, Pinned or No project does not
            let named = key.hasPrefix("p:") || key.hasPrefix("d:")
            if !needle.isEmpty && !matches(s, needle, named ? title : "") { continue }
            let row = Recent(id: s.id, title: Panel.title(s), isChat: s.isChat, dot: Panel.dot(s, asked: waiting.contains(s.id)), unread: Panel.unread(s))
            if let i = out.firstIndex(where: { $0.key == key }) { out[i].items.append(row) } else { out.append(DrawerGroup(key: key, title: title, items: [row])) }
        }
        // imported chats not continued yet: a group of their own, last, by their original date (Android Drawer.kt)
        let imported = sessions
            .filter { show == .all && Imported.inImported($0) && !Delegated.underParent($0) && (mode == nil || StartMode.of($0) == mode) && (needle.isEmpty || matches($0, needle, "")) }
            .sorted { Imported.date($0) > Imported.date($1) }
            .prefix(Imported.limit)
            .map { Recent(id: $0.id, title: Panel.title($0), isChat: $0.isChat, dot: Panel.dot($0, asked: waiting.contains($0.id)), note: Imported.label($0, now: now, zone: zone)) }
        let last = imported.isEmpty ? [] : [DrawerGroup(key: Imported.key, title: Imported.words, items: Array(imported))]
        let tail = [noProject, chats]
        if mode == .assistant { return out.filter { $0.key == "home" } + out.filter { $0.key == "history" } + last }
        var middle = out.filter { $0.key != pinned && !tail.contains($0.key) }
        let days = ["today", "yesterday", "week", "older"]
        if by == .time { middle.sort { (days.firstIndex(of: $0.key) ?? 9) < (days.firstIndex(of: $1.key) ?? 9) } }
        else if sort == .name { middle.sort { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending } }
        return out.filter { $0.key == pinned } + middle + tail.flatMap { k in out.filter { $0.key == k } } + last
    }

    /// Delegated work, in every mode: Delegate calls' sessions not archived and not moved to the main
    /// list, newest first, at most `limit`. `query` keeps rows whose title, who and where, or origin has it.
    public static func delegated(
        _ sessions: [Session], waiting: Set<String> = [], devices: [Device] = [], query: String = "", show: ShowFilter = .all, limit: Int = Delegated.limit
    ) -> DrawerGroup? {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let byDevice = Dictionary(devices.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let rows = sessions.filter { !$0.archived && Delegated.isDelegated($0) && show.keeps($0, waiting: waiting) }
            .sorted { $0.updatedAt > $1.updatedAt }
            .map { s in
                Recent(id: s.id, title: Panel.title(s), isChat: false, dot: Panel.dot(s, asked: waiting.contains(s.id)), unread: Panel.unread(s),
                       note: Delegated.who(s, devices: byDevice), sub: Delegated.from(s.parentId.flatMap { byId[$0] }))
            }
            .filter { r in needle.isEmpty || [r.title, r.note, r.sub].compactMap { $0 }.contains { $0.lowercased().contains(needle) } }
            .prefix(limit)
        return rows.isEmpty ? nil : DrawerGroup(key: Delegated.key, title: Delegated.words, items: Array(rows))
    }

    /// Today, Yesterday, This week (the 7 days before), Older.
    public static func timeGroup(_ ts: Int64, now: Int64 = nowMs(), zone: TimeZone = .current) -> (String, String) {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let day = { (ms: Int64) in cal.startOfDay(for: Date(timeIntervalSince1970: Double(ms) / 1000)) }
        let days = cal.dateComponents([.day], from: day(ts), to: day(now)).day ?? 0
        switch days {
        case ...0: return ("today", "Today")
        case 1: return ("yesterday", "Yesterday")
        case 2..<7: return ("week", "This week")
        default: return ("older", "Older")
        }
    }

    /// A chat under its project, else Chats; a session under its project, else the project with a
    /// location on its device that holds its folder (the deepest), else its folder; no folder under No
    /// project (Android projectGroup; web and Android put every chat under Chats).
    public static func projectGroup(_ s: Session, projects: [Project] = []) -> (String, String) {
        let cwd = trim(s.cwd)
        let none = cwd.isEmpty || cwd == "~" || cwd == "/" || cwd == "."
        let folder = lastSegment(cwd)
        let named = { (p: Project) in p.name.trimmingCharacters(in: .whitespaces).isEmpty ? (folder.isEmpty ? "Project" : folder) : p.name.trimmingCharacters(in: .whitespaces) }
        if let id = s.projectId, let p = projects.first(where: { $0.id == id }) { return ("p:\(p.id)", named(p)) }
        if s.isChat { return (chats, "Chats") }
        if !none {
            var best: (Project, Int)?
            for p in projects {
                for l in p.locations where l.device == s.device && !l.path.isEmpty && inside(cwd, l.path) {
                    let len = trim(l.path).count
                    if best == nil || len > best!.1 { best = (p, len) }
                }
            }
            if let b = best { return ("p:\(b.0.id)", named(b.0)) }
        }
        if none { return (noProject, "No project") }
        // a project the list has not loaded yet still keeps its sessions together
        if let p = s.projectId { return ("p:\(p)", folder) }
        return ("f:\(folder.lowercased())", folder)
    }

    /// The device's name; "Hub" for the hub itself when the list has no name for it (Android deviceGroup).
    public static func deviceGroup(_ s: Session, _ devices: [String: Device]) -> (String, String) {
        let id = s.device.isEmpty ? "local" : s.device
        let name = devices[id]?.name.trimmingCharacters(in: .whitespaces)
        return ("d:\(id)", name.flatMap { $0.isEmpty ? nil : $0 } ?? (id == "local" ? "Hub" : id))
    }

    private static func inside(_ path: String, _ root: String) -> Bool {
        let r = trim(root)
        return path == r || path.hasPrefix(r + "/") || path.hasPrefix(r + "\\")
    }

    private static func matches(_ s: Session, _ needle: String, _ group: String) -> Bool {
        if Panel.title(s).lowercased().contains(needle) { return true }
        if s.isChat { return false }
        return [s.agent, lastSegment(trim(s.cwd)), group].contains { $0.lowercased().contains(needle) }
    }

    private static func trim(_ p: String) -> String {
        var s = p
        while s.count > 1, s.last == "/" || s.last == "\\" { s.removeLast() }
        return s
    }

    private static func lastSegment(_ path: String) -> String {
        path.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? path
    }
}
