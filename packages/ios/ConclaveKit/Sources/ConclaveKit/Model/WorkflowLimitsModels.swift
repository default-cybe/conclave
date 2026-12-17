import Foundation

// Workflow limits (#419): a run's own controls and waits (web workflows/RunLimits.tsx), and the routes,
// overflow and hub load of Settings > Workflows and subagents (web settings/workflows.tsx).

/// A run's own controls, kept in its meta (core client RunControls). Unset follows the hub.
public struct RunControls: Sendable, Hashable, Codable {
    public var overflow: Bool?
    /// low, normal or high
    public var priority: String?
    public var concurrency: Int?
    public init(overflow: Bool? = nil, priority: String? = nil, concurrency: Int? = nil) {
        self.overflow = overflow
        self.priority = priority
        self.concurrency = concurrency
    }
}

/// A call whose model request waits on a route now.
public struct RunWait: Sendable, Hashable, Codable {
    public var seq: Int
    public var route: String
    public var label: String
    /// Requests ahead of it in line.
    public var ahead: Int
    /// The route is backing off for this long.
    public var pauseMs: Int64?
    public init(seq: Int, route: String, label: String, ahead: Int, pauseMs: Int64? = nil) {
        self.seq = seq
        self.route = route
        self.label = label
        self.ahead = ahead
        self.pauseMs = pauseMs
    }
}

/// One route gate (core limits/routes.ts RouteSnapshot).
public struct RouteInfo: Sendable, Hashable, Decodable, Identifiable {
    public var key: String
    public var label: String
    public var limit = 0
    public var ceiling = 0
    public var inFlight = 0
    public var queued = 0
    public var p50Ms: Int64 = 0
    /// learning, ok, full, backing_off or cooling
    public var state = "ok"
    public var until: Int64?
    public var rateLimitsHour = 0
    public var overflowsHour = 0
    public var id: String { key }

    public init(key: String, label: String, limit: Int = 0, ceiling: Int = 0, inFlight: Int = 0, queued: Int = 0, p50Ms: Int64 = 0, state: String = "ok", until: Int64? = nil) {
        self.key = key
        self.label = label
        self.limit = limit
        self.ceiling = ceiling
        self.inFlight = inFlight
        self.queued = queued
        self.p50Ms = p50Ms
        self.state = state
        self.until = until
    }

    private enum K: String, CodingKey { case key, label, limit, ceiling, inFlight, queued, p50Ms, state, until, rateLimitsHour, overflowsHour }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.or(.label, key)
        limit = try c.or(.limit, 0)
        ceiling = try c.or(.ceiling, 0)
        inFlight = try c.or(.inFlight, 0)
        queued = try c.or(.queued, 0)
        // a sample can be a fraction of a millisecond
        p50Ms = Int64(((try? c.or(.p50Ms, 0.0)) ?? 0).rounded())
        state = try c.or(.state, "ok")
        until = try? c.opt(.until)
        rateLimitsHour = try c.or(.rateLimitsHour, 0)
        overflowsHour = try c.or(.overflowsHour, 0)
    }
}

/// GET /api/workflows/routes.
public struct WorkflowRoutes: Sendable, Hashable, Decodable {
    public struct Host: Sendable, Hashable, Decodable {
        public struct Commands: Sendable, Hashable, Decodable { public var running = 0; public var waiting = 0; public var cap = 0 }
        public struct Admission: Sendable, Hashable, Decodable { public var waiting = 0; public var busy = false }
        public var load1: Double = 0
        public var cores = 0
        public var memAvailable: Double = 0
        public var memTotal: Double = 0
        public var commands = Commands()
        public var admission = Admission()
    }

    /// prev: the old maximums the one-time migration cleared, until Undo or dismiss.
    public struct Migration: Sendable, Hashable, Decodable {
        public var done = false
        public var prev: [String: Int]?
        public init(done: Bool = false, prev: [String: Int]? = nil) {
            self.done = done
            self.prev = prev
        }
        private enum K: String, CodingKey { case done, prev }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            done = (try? c.or(.done, false)) ?? false
            prev = try? c.opt(.prev)
        }
    }

    public var adaptive = true
    public var routes: [RouteInfo] = []
    public var host: Host?
    public var liveAgents = 0
    public var hubMax = 0
    public var migration = Migration()

    public init(routes: [RouteInfo] = [], migration: Migration = Migration()) {
        self.routes = routes
        self.migration = migration
    }

    private enum K: String, CodingKey { case adaptive, routes, host, liveAgents, hubMax, migration }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        adaptive = try c.or(.adaptive, true)
        routes = try c.or(.routes, [])
        host = try? c.opt(.host)
        liveAgents = try c.or(.liveAgents, 0)
        hubMax = try c.or(.hubMax, 0)
        migration = (try? c.or(.migration, Migration())) ?? Migration()
    }
}

extension ConclaveClient {
    public func workflowRoutes() async throws -> WorkflowRoutes { try await get(["api", "workflows", "routes"]) }

    public func resetWorkflowRoute(_ key: String) async throws { try await sendUnit("POST", ["api", "workflows", "routes", key, "reset"]) }

    /// Undo puts the old caps back; dismiss keeps the new ones.
    public func limitsMigration(undo: Bool) async throws {
        try await sendUnit("POST", ["api", "workflows", "limits-migration", undo ? "undo" : "dismiss"])
    }

    /// PATCH a run's controls; a null field goes back to the hub's setting.
    public func setWorkflowControls(_ id: String, _ patch: JSONObject) async throws -> WorkflowRun {
        try await send("PATCH", ["api", "workflows", "runs", id, "controls"], JSONValue.object(patch))
    }
}

/// One runaway guard (web settings/workflows.tsx ROWS; core WORKFLOW_LIMITS). `def` nil: blank is no cap.
public struct LimitRow: Sendable, Hashable {
    public let key: String
    public let label: String
    public let help: String
    public let def: Int?
    public let max: Int
}

/// The web's words and checks for workflow limits.
public enum WorkflowLimits {
    public static let rows: [LimitRow] = [
        LimitRow(key: "concurrency", label: "At once in one run", help: "Live agents one workflow run keeps going. Blank: no cap, the routes decide. Applies to running runs at once.", def: nil, max: 1000),
        LimitRow(key: "perProvider", label: "Most requests per plan or key", help: "Model requests in flight on one plan or key. A route never learns past this times its ready plans.", def: 8, max: 256),
        LimitRow(key: "hubMax", label: "Most live agents on this hub", help: "Workflow agents alive at the same time on the whole hub, waiting or working. Applies at once.", def: 128, max: 1024),
        LimitRow(key: "maxAgents", label: "Most agents one run can start", help: "When a run reaches it, its next agent call fails.", def: 1000, max: 10_000),
    ]
    public static let ultra = LimitRow(key: "autoApproveTokens", label: "Start Ultra runs without asking under", help: "In Ultra, a run estimated under this many tokens starts at once; a bigger one asks first.", def: 2_000_000, max: 100_000_000)

    /// Model families overflow may use, in the default order.
    public static let families: [(id: String, name: String)] = [
        ("anthropic", "Claude"), ("openai", "GPT"), ("gemini", "Gemini"), ("zai", "GLM"),
        ("deepseek", "DeepSeek"), ("moonshot", "Kimi"), ("qwen", "Qwen"), ("minimax", "MiniMax"),
    ]

    /// What a typed limit means: a value to save, blank for no cap, or not valid.
    public enum Typed: Equatable { case value(Int), clear, invalid }

    /// A whole number from 1 to the row's max; blank clears a cap with no default.
    public static func limitValue(_ row: LimitRow, _ raw: String) -> Typed {
        let t = raw.trimmingCharacters(in: .whitespaces)
        if t.isEmpty && row.def == nil { return .clear }
        guard !t.isEmpty, t.allSatisfy(\.isASCII), t.allSatisfy(\.isNumber), let n = Int(t), n >= 1, n <= row.max else { return .invalid }
        return .value(n)
    }

    /// "6 waiting on Claude plans, backing off 40 s", one line per route, in first-seen order.
    public static func waitStrip(_ waits: [RunWait]?) -> [String] {
        var order: [String] = []
        var by: [String: (label: String, n: Int, pause: Int64)] = [:]
        for w in waits ?? [] {
            if by[w.route] == nil { order.append(w.route) }
            let g = by[w.route] ?? (w.label, 0, 0)
            by[w.route] = (g.label, g.n + 1, Swift.max(g.pause, w.pauseMs ?? 0))
        }
        return order.compactMap { by[$0] }.map { g in
            "\(g.n) waiting on \(g.label)" + (g.pause > 0 ? ", backing off \((g.pause + 999) / 1000) s" : "")
        }
    }

    /// "backing off 40 s", "cooling until 14:20", or the state word.
    public static func routeState(_ r: RouteInfo, now: Int64 = Int64(Date().timeIntervalSince1970 * 1000), timeZone: TimeZone = .current) -> String {
        switch r.state {
        case "backing_off": return "backing off \(Swift.max(1, ((r.until ?? now) - now + 999) / 1000)) s"
        case "cooling":
            guard let u = r.until else { return "cooling" }
            let f = DateFormatter()
            f.dateFormat = "HH:mm"
            f.timeZone = timeZone
            return "cooling until " + f.string(from: Date(timeIntervalSince1970: Double(u) / 1000))
        default: return r.state
        }
    }

    /// "850 ms" or "4 s".
    public static func secs(_ ms: Int64) -> String { ms < 1000 ? "\(ms) ms" : "\(Int((Double(ms) / 1000).rounded())) s" }

    /// Families in the owner's order, then the rest in the default order.
    public static func familyOrder(_ order: [String]?) -> [(id: String, name: String)] {
        var seen = Set<String>()
        let first = (order ?? []).compactMap { id in families.first { $0.id == id } }.filter { seen.insert($0.id).inserted }
        return first + families.filter { !seen.contains($0.id) }
    }

    public static func moveFamily(_ ids: [String], from: Int, to: Int) -> [String] {
        var next = ids
        next.insert(next.remove(at: from), at: to)
        return next
    }

    /// The one-time #419 banner, or nil when nothing was cleared.
    public static func migrationLine(_ prev: [String: Int]?) -> String? {
        guard let prev, prev["concurrency"] != nil || prev["hubMax"] != nil else { return nil }
        let what = [prev["concurrency"].map { "\($0) agents at once per run" }, prev["hubMax"].map { "\($0) on the hub" }].compactMap { $0 }.joined(separator: " and ")
        let now = [prev["concurrency"] != nil ? "no per-run cap" : nil, prev["hubMax"] != nil ? "up to 128 live agents" : nil].compactMap { $0 }.joined(separator: " and ")
        return "Limits are adaptive now. Your old caps of \(what) were the old maximums, so they were cleared: \(now). Undo puts them back."
    }

    /// The controls patch for a change: a value equal to the hub's setting (or normal priority) clears it.
    /// nil hub (its mode not read yet): send the choice as is, so it cannot fall back to an unknown hub mode.
    public static func overflowPatch(_ v: Bool, hub: Bool?) -> JSONObject { ["overflow": v == hub ? .null : .bool(v)] }
    public static func priorityPatch(_ v: String) -> JSONObject { ["priority": v == "normal" ? .null : .string(v)] }
}
