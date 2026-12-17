import Foundation

/// The last hub seq the app applied. It outlives a socket: back from the background, the next socket
/// asks for what came after it ({"type":"since"}) instead of starting at the hub's seq now.
public struct LiveCursor: Sendable, Hashable {
    /// Nil until the first hello: 0 is a real seq (a hub with no events yet), not "never connected".
    public private(set) var seq: Int64?

    public init(seq: Int64? = nil) { self.seq = seq }

    /// After `e` was handled.
    public mutating func note(_ e: LiveEvent) {
        switch e {
        case .event(let env): seq = max(seq ?? 0, env.seq)
        // everything was read again up to here (a restarted hub counts lower)
        case .resync(let s): seq = s
        // the first socket: the snapshot just read stands for what came before
        case .hello(let s) where seq == nil: seq = s
        default: break
        }
    }
}

/// What a held chat needs after the socket was down: its tail read again (a reconnect), or the newest
/// page over everything (a resync: the hub could not replay what was missed).
public enum ChatRefresh: Int, Sendable, Hashable, Comparable {
    case catchUp, reload

    public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }

    /// Owed so far plus `next`: a reload covers a catch-up.
    public static func owed(_ owed: Self?, _ next: Self) -> Self { max(owed ?? next, next) }
}

public enum LiveSync {
    /// Chats kept in memory that are not on screen and hold nothing unsent; older ones are let go.
    public static let keepClean = 8

    /// The held chats a refresh reads now (on screen) and those it marks to read when they open.
    public static func plan(held: some Sequence<String>, visible: Set<String>) -> (now: [String], later: [String]) {
        var now: [String] = []
        var later: [String] = []
        for id in held { if visible.contains(id) { now.append(id) } else { later.append(id) } }
        return (now.sorted(), later.sorted())
    }

    /// The chats to let go: `used` runs from least to most recently used; `pinned` (on screen, a draft,
    /// a send not taken yet) are never let go, and the newest `keep` others stay.
    public static func evict(_ used: [String], keep: Int = LiveSync.keepClean, pinned: Set<String>) -> [String] {
        Array(used.filter { !pinned.contains($0) }.dropLast(keep))
    }
}

/// Which chat a workflow.* event is about: workflow.run names its run's session; the other events name
/// only the run, so the session is remembered by run id (and learned from a chat's runs list).
public struct WorkflowScopes: Sendable {
    private var sessions: [String: String] = [:]

    public init() {}

    public mutating func learn(_ runs: [WorkflowRun]) {
        for r in runs { sessions[r.id] = r.sessionId ?? "" }
    }

    /// The session whose run `env` is about ("" for a run no session started); nil when the run is not known.
    public mutating func session(_ env: EventEnvelope) -> String? {
        guard let id = env.runId else { return nil }
        if let s = env.runSession { sessions[id] = s }
        return sessions[id]
    }
}

/// Where a tapped banner goes (iPad has several windows): the window most recently in front that is
/// still in front or inactive. A window that went to the background or closed takes none. A tap before
/// any window is ready waits, and the next window to come to the front opens it.
public struct SceneRoutes<Route> {
    private var routes: [(id: UUID, route: Route)] = []
    /// The chat a tap asked for while no window could open it.
    public private(set) var pending: String?

    public init() {}

    public var current: Route? { routes.last?.route }

    /// Window `id` is in front with `route`; the chat waiting for a window, to open now.
    public mutating func add(_ id: UUID, _ route: Route) -> String? {
        routes.removeAll { $0.id == id }
        routes.append((id, route))
        defer { pending = nil }
        return pending
    }

    public mutating func remove(_ id: UUID) { routes.removeAll { $0.id == id } }

    /// The route to open `chat` with; nil keeps it for the next window.
    public mutating func open(_ chat: String) -> Route? {
        if let r = current { return r }
        pending = chat
        return nil
    }
}

/// The app's windows in front (iPad has several): the socket runs while any is, not only the last to change.
public struct ForegroundScenes: Sendable, Hashable {
    private var ids: Set<UUID> = []

    public init() {}

    /// Whether any window is in front once `id` is (or is not).
    public mutating func set(_ id: UUID, foreground: Bool) -> Bool {
        if foreground { ids.insert(id) } else { ids.remove(id) }
        return !ids.isEmpty
    }
}
