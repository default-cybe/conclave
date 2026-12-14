import Foundation

/// All conversations (web features/chat/SessionList.tsx, lib/grouping.ts): every chat and session,
/// grouped Recent (state groups first), by Project, Device, Agent or Task; Pinned only; Archived.
public enum Conversations {
    public enum By: String, Sendable, CaseIterable {
        case recent = "date", project, device, agent, task

        public var label: String {
            switch self {
            case .recent: "Recent"
            case .project: "Project"
            case .device: "Device"
            case .agent: "Agent"
            case .task: "Task"
            }
        }

        /// "by project" in the note line; Recent is "state and time".
        public var words: String { self == .recent ? "state and time" : label.lowercased() }

        public static func from(_ wire: String?) -> By { wire.flatMap(By.init(rawValue:)) ?? .recent }
    }

    public struct Group: Sendable, Hashable, Identifiable {
        public var key: String
        public var title: String
        /// Waiting on you is amber.
        public var warn = false
        public var items: [Session]
        public var id: String { key }
        /// Today, This week and Earlier show no count (web SessionList).
        public var counted: Bool { !["today", "week", "earlier"].contains(key) }
    }

    private static let day: Int64 = 86_400_000

    /// The list a view of the page shows: not incognito, not under a parent (a search finds delegated
    /// work too), archived or not (imported chats not continued yet are not the archive), pinned only.
    public static func shown(_ s: Session, archived: Bool, pinnedOnly: Bool, query: String) -> Bool {
        let needle = !query.trimmingCharacters(in: .whitespaces).isEmpty
        let place = archived ? s.archived && !Imported.inImported(s) : !s.archived || Imported.inImported(s)
        let duplicate = s.meta?["import"]?["duplicateOf"]?.string != nil
        return !s.isIncognito && (!Delegated.underParent(s) || (needle && Delegated.isDelegated(s))) && place && (!pinnedOnly || s.pinned) && !duplicate
    }

    /// Title, agent, model, tags and device name hold every word of `query` (case-insensitive).
    public static func matches(_ s: Session, _ query: String, devices: [String: Device] = [:]) -> Bool {
        let hay = [s.title, s.agent, ModelRefs.displayName(s.model), s.tags.joined(separator: " "), devices[s.device]?.name ?? ""]
            .joined(separator: " ").lowercased()
        return query.lowercased().split(separator: " ").allSatisfy { hay.contains($0) }
    }

    public static func groups(
        _ sessions: [Session], by: By, sort: SortBy = .activity, archived: Bool = false, pinnedOnly: Bool = false, query: String = "",
        projects: [Project] = [], devices: [Device] = [], tasks: [String: String] = [:],
        now: Int64 = nowMs(), zone: TimeZone = .current
    ) -> [Group] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let byDevice = Dictionary(devices.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let list = sessions.filter { shown($0, archived: archived, pinnedOnly: pinnedOnly, query: q) && (q.isEmpty || matches($0, q, devices: byDevice)) }
            .enumerated().sorted { sort.before($0.element, $1.element) || (!sort.before($1.element, $0.element) && $0.offset < $1.offset) }.map(\.element)
        let imported = list.filter(Imported.inImported).sorted { Imported.date($0) > Imported.date($1) }
        let tail = imported.isEmpty ? [] : [Group(key: Imported.key, title: Imported.words, items: imported)]
        var out: [Group] = []
        func push(_ key: String, _ title: String, _ s: Session, warn: Bool = false) {
            if let i = out.firstIndex(where: { $0.key == key }) { out[i].items.append(s) } else { out.append(Group(key: key, title: title, warn: warn, items: [s])) }
        }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let today = Int64(cal.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000)).timeIntervalSince1970 * 1000)
        for s in list where !Imported.inImported(s) {
            switch by {
            case .project:
                // web lib/grouping.ts: chats and folderless sessions share one Chats group, last
                let (k, t) = Drawer.projectGroup(s, projects: projects)
                k == Drawer.noProject ? push(Drawer.chats, "Chats", s) : push(k, t, s)
            case .device:
                let (k, t) = Drawer.deviceGroup(s, byDevice)
                push(k, t, s)
            case .agent:
                push("a:\(s.agent)", s.agent.isEmpty ? "chat" : s.agent, s)
            case .task:
                push("t:\(s.taskId ?? "")", s.taskId.map { tasks[$0] ?? "Task" } ?? "No task", s)
            case .recent:
                let st = archived ? nil : state(s)
                if st == "waiting" { push("waiting", "Waiting on you", s, warn: true) }
                else if st == "running" { push("running", "Running", s) }
                else if st == "reset" { push("reset", "Waiting for reset", s) }
                else if s.pinned && !archived { push("pinned", "Pinned", s) }
                else if sort.stamp(s) >= today { push("today", "Today", s) }
                else if sort.stamp(s) >= today - 6 * day { push("week", "This week", s) }
                else { push("earlier", "Earlier", s) }
            }
        }
        if by == .recent {
            let order = ["waiting", "running", "reset", "pinned", "today", "week", "earlier"]
            out.sort { (order.firstIndex(of: $0.key) ?? 9) < (order.firstIndex(of: $1.key) ?? 9) }
        } else if by == .project {
            if sort == .name { out.sort { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending } }
            out = out.filter { $0.key != Drawer.chats } + out.filter { $0.key == Drawer.chats }
        }
        return out + tail
    }

    private static func state(_ s: Session) -> String? {
        switch s.status {
        case .waitingApproval, .waitingInput: "waiting"
        case .running: "running"
        case .waitingReset: "reset"
        default: nil
        }
    }

    /// "Use Caddy." -> "Caddy": the jury's or debate's verdict as a short phrase, nil when it is not
    /// one (web util.ts splitVerdict and verdictWord).
    public static func verdict(_ s: Session) -> String? {
        guard s.mode == .jury || s.mode == .debate, let text = s.meta?["verdict"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        var sentence = ""
        if let r = text.range(of: #"^\*\*(.+?)\*\*"#, options: .regularExpression) {
            sentence = String(text[r]).replacingOccurrences(of: "**", with: "")
        } else if let r = text.range(of: #"^[^.!?\n]{4,140}[.!?]"#, options: .regularExpression) {
            sentence = String(text[r])
        }
        let w = sentence.replacingOccurrences(of: #"^(use|go with|pick|choose|keep|run)\s+"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"[.!?]+$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        return w.isEmpty || w.count > 28 ? nil : w
    }
}
