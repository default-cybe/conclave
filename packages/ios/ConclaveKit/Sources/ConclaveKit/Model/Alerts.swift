import Foundation

// Alerts: core/src/client/alerts.ts (Android model/Alerts.kt). Two live chats editing one file, and a
// turn that stopped making progress. They wait in the Inbox next to approvals and questions. Kinds and
// reasons stay strings, so one a newer hub adds still decodes.

public struct AlertItem: Sendable, Hashable, Decodable, Identifiable {
    public struct Ref: Sendable, Hashable, Decodable {
        public var id: String
        public var title: String
        private enum K: String, CodingKey { case id, title }
        public init(id: String, title: String = "") { self.id = id; self.title = title }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.or(.title, "")
        }
    }

    public var id: String
    /// "fileConflict" or "stuck".
    public var kind = ""
    /// The session it is about: the one that wrote second, or the stuck one.
    public var sessionId = ""
    public var text = ""
    public var createdAt: Int64 = 0
    public var sessions: [Ref] = []
    public var path: String?
    public var file: String?
    /// stuck: "idle" (no progress) or "loop" (the same failure several times in a row).
    public var reason: String?
    public var since: Int64?
    public var tool: String?
    public var count: Int?

    public var isConflict: Bool { kind == "fileConflict" }
    public var isLoop: Bool { kind == "stuck" && reason == "loop" }

    public init(id: String, kind: String, sessionId: String) { self.id = id; self.kind = kind; self.sessionId = sessionId }

    private enum K: String, CodingKey { case id, kind, sessionId, text, createdAt, sessions, path, file, reason, since, tool, count }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "")
        sessionId = try c.or(.sessionId, "")
        text = try c.or(.text, "")
        createdAt = try c.or(.createdAt, 0)
        sessions = try c.or(.sessions, [])
        path = try c.opt(.path)
        file = try c.opt(.file)
        reason = try c.opt(.reason)
        since = try c.opt(.since)
        tool = try c.opt(.tool)
        count = try c.opt(.count)
    }
}

/// Stop and Keep waiting for a stuck turn, Dismiss for a file conflict.
public enum AlertAction: String, Sendable, CaseIterable {
    case stop, wait, dismiss
    public var label: String { switch self { case .stop: "Stop"; case .wait: "Keep waiting"; case .dismiss: "Dismiss" } }
}

extension ConclaveClient {
    public func alerts() async throws -> [AlertItem] { try await get(["api", "alerts"]) }
    public func actOnAlert(_ id: String, _ action: AlertAction) async throws {
        try await sendUnit("POST", ["api", "alerts", id], ["action": action.rawValue])
    }
}

/// The Inbox's filter and Earlier (web chat/Earlier.tsx, Android logic/Inbox.kt).
public enum InboxFilter: String, CaseIterable, Sendable {
    case all, approvals, questions, alerts, friends, results
    public var label: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }

    public var empty: String {
        switch self {
        case .all: "Nothing is waiting on you. Approvals and questions from running sessions land here, with alerts about stuck sessions or two chats editing one file."
        case .approvals: "No approvals waiting."
        case .questions: "No questions waiting."
        case .alerts: "No alerts. A session that stops making progress, or two chats editing one file, shows up here."
        case .friends: "Nothing from friends. Their notes, shares and requests land here."
        case .results: "Nothing finished today."
        }
    }

    public func shows(_ f: InboxFilter) -> Bool { self == .all || self == f }

    /// What waits in the Inbox (web useInboxCount, Android rememberInboxCount): approvals, questions,
    /// alerts, import offers, and what friends sent (a note counts each).
    public static func waiting(approvals: Int, questions: Int, alerts: Int, offers: Int, friends: [FriendInboxRow]) -> Int {
        approvals + questions + alerts + offers + friends.reduce(0) { $0 + $1.count }
    }
}

extension InboxWords {
    /// "'Fix login' is editing auth.ts too", "Bash failed the same way 3 times", "No progress for 6 min".
    public static func alertLine(_ a: AlertItem, now: Int64) -> String {
        if a.isConflict {
            let file = ((a.file ?? a.path ?? "a file") as NSString).lastPathComponent
            if let other = a.sessions.first(where: { $0.id != a.sessionId }) { return "'\(other.title)' is editing \(file) too" }
            return "Another chat is editing \(file) too"
        }
        if a.isLoop { return "\(a.tool ?? "A tool") failed the same way \(a.count ?? 3) times" }
        guard let since = a.since, since > 0 else { return "No progress" }
        return "No progress for \(max(1, (now - since) / 60_000)) min"
    }

    public static func alertActions(_ a: AlertItem) -> [AlertAction] { a.isConflict ? [.dismiss] : [.stop, .wait] }

    /// Earlier today: sessions (not chats, not under a parent, not archived) that finished or failed
    /// since the day began or since Clear, newest first, at most `limit`.
    public static func results(_ sessions: [Session], dayStart: Int64, clearedAt: Int64, limit: Int = 20) -> [Session] {
        let from = max(dayStart, clearedAt)
        let done = sessions.filter {
            !$0.isChat && !$0.archived && !Delegated.underParent($0) && $0.updatedAt > from && ($0.status == .idle || $0.status == .error)
        }
        return Array(done.sorted { $0.updatedAt > $1.updatedAt }.prefix(limit))
    }

    public static func resultWord(_ s: Session) -> String { s.status == .error ? "Failed" : "Finished" }
}
