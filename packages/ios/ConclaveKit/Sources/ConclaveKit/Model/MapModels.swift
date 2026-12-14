import Foundation

// The Map (GET /api/map, core client/map.ts; Android model/Map.kt) and the memory map
// (GET /api/memory/graph, owner only). Kinds and states stay strings.

public struct MapTool: Sendable, Hashable, Decodable {
    public var id: String?
    public var name = ""
    public var target: String?
    public var startedAt: Int64 = 0
    /// nil while it runs
    public var durationMs: Int64?
    public var error = false

    public init(name: String, target: String? = nil, startedAt: Int64 = 0, durationMs: Int64? = nil, error: Bool = false) {
        self.name = name
        self.target = target
        self.startedAt = startedAt
        self.durationMs = durationMs
        self.error = error
    }

    private enum K: String, CodingKey { case id, name, target, startedAt, durationMs, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try? c.opt(.id)
        name = try c.or(.name, "")
        target = try? c.opt(.target)
        startedAt = try c.or(.startedAt, 0)
        durationMs = try? c.opt(.durationMs)
        error = try c.or(.error, false)
    }
}

public struct MapUsage: Sendable, Hashable, Decodable {
    public var inputTokens: Int64 = 0
    public var outputTokens: Int64 = 0
    public var cacheReadTokens: Int64 = 0
    public var cacheWriteTokens: Int64 = 0
    public var costUsd: Double = 0

    public init() {}

    private enum K: String, CodingKey { case inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        inputTokens = try c.or(.inputTokens, 0)
        outputTokens = try c.or(.outputTokens, 0)
        cacheReadTokens = try c.or(.cacheReadTokens, 0)
        cacheWriteTokens = try c.or(.cacheWriteTokens, 0)
        costUsd = try c.or(.costUsd, 0)
    }
}

/// A finished child folded into its parent node.
public struct MapFoldedNode: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var title = ""
    /// done or failed
    public var state = "done"
    public var endedAt: Int64?
    public var error: String?

    private enum K: String, CodingKey { case id, title, state, endedAt, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.or(.title, "")
        state = try c.or(.state, "done")
        endedAt = try? c.opt(.endedAt)
        error = try? c.opt(.error)
    }
}

public struct MapFolded: Sendable, Hashable, Decodable {
    public var done = 0
    public var failed = 0
    public var usage = MapUsage()
    public var nodes: [MapFoldedNode] = []

    public init(done: Int, failed: Int) {
        self.done = done
        self.failed = failed
    }

    private enum K: String, CodingKey { case done, failed, usage, nodes }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        done = try c.or(.done, 0)
        failed = try c.or(.failed, 0)
        usage = try c.or(.usage, MapUsage())
        nodes = try c.or(.nodes, [])
    }
}

/// A project, a folder without one, or the chats. A project on two devices is two groups.
public struct MapGroup: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// project, folder or chats
    public var kind = "folder"
    public var name = ""
    public var device = "local"

    public init(id: String, kind: String = "folder", name: String, device: String = "local") {
        self.id = id
        self.kind = kind
        self.name = name
        self.device = device
    }

    private enum K: String, CodingKey { case id, kind, name, device }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "folder")
        name = try c.or(.name, "")
        device = try c.or(.device, "local")
    }
}

public struct MapNode: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// chat, session, subagent, workflow or agent
    public var kind = "session"
    public var title = ""
    /// running, waiting, idle, done, failed or paused
    public var state = "idle"
    public var waitingOn: String?
    public var agent: String?
    public var model: String?
    public var device = "local"
    public var cwd: String?
    public var parentId: String?
    public var runId: String?
    public var startedAt: Int64 = 0
    public var tool: MapTool?
    /// MapGroup.id; empty from an older hub
    public var group = ""
    public var lastActivityAt: Int64 = 0
    public var endedAt: Int64?
    /// The last tools, newest first, at most 5.
    public var tools: [MapTool] = []
    public var usage = MapUsage()
    public var tokensPerMin: Double = 0
    public var rate: Double = 0
    public var error: String?
    public var resumeAt: Int64?
    public var stuckSince: Int64?
    public var folded: MapFolded?

    public init(id: String, kind: String = "session", title: String = "", state: String = "idle", device: String = "local", parentId: String? = nil) {
        self.id = id
        self.kind = kind
        self.title = title
        self.state = state
        self.device = device
        self.parentId = parentId
    }

    private enum K: String, CodingKey {
        case id, kind, title, state, waitingOn, agent, model, device, cwd, parentId, runId, startedAt, tool
        case group, lastActivityAt, endedAt, tools, usage, tokensPerMin, rate, error, resumeAt, stuckSince, folded
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "session")
        title = try c.or(.title, "")
        state = try c.or(.state, "idle")
        waitingOn = try? c.opt(.waitingOn)
        agent = try? c.opt(.agent)
        model = try? c.opt(.model)
        device = try c.or(.device, "local")
        cwd = try? c.opt(.cwd)
        parentId = try? c.opt(.parentId)
        runId = try? c.opt(.runId)
        startedAt = try c.or(.startedAt, 0)
        tool = try? c.opt(.tool)
        group = try c.or(.group, "")
        lastActivityAt = try c.or(.lastActivityAt, startedAt)
        endedAt = try? c.opt(.endedAt)
        tools = try c.or(.tools, [])
        usage = try c.or(.usage, MapUsage())
        tokensPerMin = try c.or(.tokensPerMin, 0)
        rate = try c.or(.rate, 0)
        error = try? c.opt(.error)
        resumeAt = try? c.opt(.resumeAt)
        stuckSince = try? c.opt(.stuckSince)
        folded = try? c.opt(.folded)
    }
}

public struct MapDevice: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name = ""
    public var online: Bool?

    private enum K: String, CodingKey { case id, name, online }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, "")
        online = try? c.opt(.online)
    }
}

/// A file two agents change at once (core MapConflict).
public struct MapConflict: Sendable, Hashable, Decodable {
    public var a: String
    public var b: String
    public var file: String
}

public struct MapSnapshot: Sendable, Hashable, Decodable {
    /// The time it shows.
    public var at: Int64 = 0
    public var hubName = ""
    public var devices: [MapDevice] = []
    public var groups: [MapGroup] = []
    public var nodes: [MapNode] = []
    public var conflicts: [MapConflict] = []

    public init(nodes: [MapNode], groups: [MapGroup] = [], devices: [MapDevice] = []) {
        self.nodes = nodes
        self.groups = groups
        self.devices = devices
    }

    private struct Hub: Decodable { var name: String? }
    private enum K: String, CodingKey { case at, hub, devices, groups, nodes, conflicts }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        at = try c.or(.at, 0)
        hubName = (try? c.decode(Hub.self, forKey: .hub))?.name ?? ""
        devices = try c.or(.devices, [])
        groups = try c.or(.groups, [])
        nodes = try c.or(.nodes, [])
        conflicts = (try? c.decode([MapConflict].self, forKey: .conflicts)) ?? []
    }
}

public enum MapWords {
    /// "Both change src/auth.ts with Explore auth flow": each file this node shares with another (web map-conflict title).
    public static func conflicts(_ s: MapSnapshot, _ id: String) -> [String] {
        s.conflicts.compactMap { x in
            guard x.a == id || x.b == id else { return nil }
            let other = s.nodes.first { $0.id == (x.a == id ? x.b : x.a) }?.title ?? "another agent"
            return "Both change \(x.file) with \(other)"
        }
    }

    /// What runs, by computer: the hub first, then devices by name; each row's work, live first.
    public static func byDevice(_ s: MapSnapshot) -> [(MapDevice?, String, [MapNode])] {
        let top = s.nodes.filter { $0.parentId == nil }
        let ids = Array(Set(top.map(\.device))).sorted { a, b in
            if a == "local" { return b != "local" }
            if b == "local" { return false }
            return name(a, s) < name(b, s)
        }
        return ids.map { d in
            let rows = top.filter { $0.device == d }.sorted { rank($0.state) != rank($1.state) ? rank($0.state) < rank($1.state) : $0.startedAt > $1.startedAt }
            return (s.devices.first { $0.id == d }, name(d, s), rows)
        }
    }

    static func name(_ id: String, _ s: MapSnapshot) -> String {
        if let d = s.devices.first(where: { $0.id == id }), !d.name.isEmpty { return d.name }
        return id == "local" ? "This hub" : id
    }

    static func rank(_ state: String) -> Int {
        switch state {
        case "running": 0
        case "waiting": 1
        case "paused": 2
        case "failed": 3
        case "idle": 4
        default: 5
        }
    }

    /// "Running bun test", "Waiting on you", "Done".
    public static func line(_ n: MapNode) -> String {
        switch n.state {
        case "running":
            if let t = n.tool { return t.target.map { "\(t.name) \($0)" } ?? t.name }
            return "Working"
        case "waiting": return n.waitingOn.map { "Waiting on \($0)" } ?? "Waiting on you"
        case "paused": return "Paused"
        case "failed": return "Failed"
        case "done": return "Done"
        default: return "Idle"
        }
    }

    /// How many subagents work under `id` now.
    public static func children(_ s: MapSnapshot, of id: String) -> Int {
        s.nodes.filter { $0.parentId == id && $0.state == "running" }.count
    }
}

public struct MemoryGraphNode: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// fact, profile, procedure, episode, note, tag or session
    public var kind = "note"
    public var title = ""
    public var memoryId: String?
    public var sessionId: String?
    public var area = ""
    public var degree = 0
    /// When it was written or last changed, epoch ms; nil for items with no date.
    public var at: Int64?

    private enum K: String, CodingKey { case id, kind, title, memoryId, sessionId, area, degree, at }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "note")
        title = try c.or(.title, "")
        memoryId = try? c.opt(.memoryId)
        sessionId = try? c.opt(.sessionId)
        area = try c.or(.area, "")
        degree = try c.or(.degree, 0)
        at = try? c.opt(.at)
    }
}

/// Every memory item once; links as [from, to, label] indexes into nodes and labels.
public struct MemoryGraph: Sendable, Hashable, Decodable {
    public var nodes: [MemoryGraphNode] = []
    public var edges: [[Int]] = []
    public var labels: [String] = []

    public init() {}

    private enum K: String, CodingKey { case nodes, edges, labels }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        nodes = try c.or(.nodes, [])
        edges = try c.or(.edges, [])
        labels = try c.or(.labels, [])
    }

    /// The links that point at real nodes, as (from, to) index pairs.
    public var links: [(Int, Int)] {
        edges.compactMap { e in
            guard e.count >= 2, nodes.indices.contains(e[0]), nodes.indices.contains(e[1]), e[0] != e[1] else { return nil }
            return (e[0], e[1])
        }
    }

    /// Rings: every item on one circle, grouped by kind so a kind is one arc; angles in radians.
    public func ringAngles() -> [Double] {
        let order = nodes.indices.sorted { a, b in nodes[a].kind != nodes[b].kind ? nodes[a].kind < nodes[b].kind : nodes[a].degree > nodes[b].degree }
        var out = [Double](repeating: 0, count: nodes.count)
        for (slot, i) in order.enumerated() { out[i] = Double(slot) / Double(max(nodes.count, 1)) * 2 * .pi }
        return out
    }

    /// Tree (Android MemoryGraphModel buildTree, web graph-model.ts): the brain's areas, Other last,
    /// then by size and name; each area's items by links, most first. Indexes into `nodes`.
    public func areas() -> [(name: String, items: [Int])] {
        var members: [String: [Int]] = [:]
        for i in nodes.indices { members[nodes[i].area.isEmpty ? "Other" : nodes[i].area, default: []].append(i) }
        let ranked = members.map { name, ids in
            (name: name, items: ids.sorted { nodes[$0].degree != nodes[$1].degree ? nodes[$0].degree > nodes[$1].degree : nodes[$0].id < nodes[$1].id })
        }
        return ranked.sorted { a, b in
            if (a.name == "Other") != (b.name == "Other") { return b.name == "Other" }
            return a.items.count != b.items.count ? a.items.count > b.items.count : a.name < b.name
        }
    }

    /// Tree around one item: its links grouped by label, the most used label first; each group's items
    /// by links, most first.
    public func linkGroups(_ i: Int) -> [(label: String, items: [Int])] {
        var groups: [String: [Int]] = [:]
        for e in edges where e.count >= 2 {
            let other = e[0] == i ? e[1] : e[1] == i ? e[0] : -1
            guard nodes.indices.contains(other), other != i else { continue }
            let label = e.count > 2 && labels.indices.contains(e[2]) ? labels[e[2]] : "linked"
            if !(groups[label]?.contains(other) ?? false) { groups[label, default: []].append(other) }
        }
        return groups.map { label, ids in (label: label, items: ids.sorted { nodes[$0].degree > nodes[$1].degree }) }
            .sorted { $0.items.count != $1.items.count ? $0.items.count > $1.items.count : $0.label < $1.label }
    }

    /// The items linked to `i`, with the link's label.
    public func neighbours(_ i: Int) -> [(MemoryGraphNode, String)] {
        edges.compactMap { e in
            guard e.count >= 2 else { return nil }
            let other = e[0] == i ? e[1] : e[1] == i ? e[0] : -1
            guard nodes.indices.contains(other), other != i else { return nil }
            let label = e.count > 2 && labels.indices.contains(e[2]) ? labels[e[2]] : ""
            return (nodes[other], label)
        }
    }
}

extension ConclaveClient {
    /// `at`: the hub as it was then (Map replay, the last 24 hours); nil is live.
    public func map(at: Int64? = nil) async throws -> MapSnapshot {
        // minutes behind UTC, as JavaScript's getTimezoneOffset (Android MapWords.tzOffset)
        let mins = -TimeZone.current.secondsFromGMT() / 60
        return try await get(["api", "map"], query: [("at", at.map(String.init)), ("tz", String(mins))])
    }

    public func memoryGraph() async throws -> MemoryGraph { try await get(["api", "memory", "graph"]) }
}

extension MapWords {
    /// "14:05", or "Yesterday 22:40" when it is not today (web map/model.ts clockWords).
    public static func clock(_ t: Int64, now: Int64, calendar: Calendar = .current) -> String {
        let d = Date(timeIntervalSince1970: Double(t) / 1000)
        let c = calendar.dateComponents([.hour, .minute], from: d)
        let hm = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
        return calendar.isDate(d, inSameDayAs: Date(timeIntervalSince1970: Double(now) / 1000)) ? hm : "Yesterday \(hm)"
    }
}
