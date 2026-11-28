import Foundation

// Canvas, read only (docs/design/CANVAS-MODE.md; Android logic/Canvas.kt and model/Canvas.kt, web
// features/canvas): workflows as their graph of blocks under phase headers. Editing stays on the web.

public struct GraphNode: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// agent, parallel, code, ... (core client/graph.ts); stays a string so a new kind still decodes
    public var kind = "code"
    public var label = ""
    public var phase: String?
    /// A helper function: its calls light the node that called it, it is no card of its own.
    public var fn: Bool?

    public init(id: String, kind: String = "code", label: String = "", phase: String? = nil, fn: Bool? = nil) {
        self.id = id
        self.kind = kind
        self.label = label
        self.phase = phase
        self.fn = fn
    }

    private enum K: String, CodingKey { case id, kind, label, phase, fn }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "code")
        label = try c.or(.label, "")
        phase = try? c.opt(.phase)
        fn = try? c.opt(.fn)
    }
}

public struct WorkflowGraph: Sendable, Hashable, Decodable {
    public var name = ""
    public var phases: [String] = []
    public var nodes: [GraphNode] = []
    /// A script that does not parse says why.
    public var error: String?

    public init(name: String = "", phases: [String] = [], nodes: [GraphNode] = []) {
        self.name = name
        self.phases = phases
        self.nodes = nodes
    }

    private enum K: String, CodingKey { case name, phases, nodes, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.or(.name, "")
        phases = try c.or(.phases, [])
        nodes = try c.or(.nodes, [])
        error = try? c.opt(.error)
    }
}

/// GET /api/workflows/:id/graph and GET /api/workflows/runs/:id/graph.
public struct WorkflowGraphView: Sendable, Hashable, Decodable {
    public var graph = WorkflowGraph()
    public var source = "user"
    public var editable = false
    /// Why it cannot be edited here, when it cannot.
    public var readOnly: String?

    private enum K: String, CodingKey { case graph, source, editable, readOnly }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        graph = try c.or(.graph, WorkflowGraph())
        source = try c.or(.source, "user")
        editable = try c.or(.editable, false)
        readOnly = try? c.opt(.readOnly)
    }
}

public enum CanvasWords {
    /// A Canvas file in the list: a workflow (yours or the library's) or one run of it.
    public struct File: Sendable, Hashable, Identifiable {
        public var id: String { runId.map { "run:\($0)" } ?? "wf:\(workflowId)" }
        public let workflowId: String
        public let title: String
        public let group: String
        public let runId: String?
        public let live: Bool
        public let failed: Bool
    }

    static let library: Set<String> = ["builtin", "plugin", "claude-code"]

    /// Your workflows, then the library's, each by name; then the `maxRuns` newest runs (Android Canvas.workflowFiles).
    public static func files(_ library: [WorkflowSummary], runs: [WorkflowRun], maxRuns: Int = 8) -> [File] {
        let wf = library.map { w in
            File(workflowId: w.id, title: w.name.isEmpty ? w.id : w.name, group: Self.library.contains(w.source) ? "Library workflows" : "Your workflows", runId: nil, live: false, failed: false)
        }
        .sorted { ($0.group == "Library workflows" ? 1 : 0, $0.title.lowercased()) < ($1.group == "Library workflows" ? 1 : 0, $1.title.lowercased()) }
        let rs = runs.sorted { $0.createdAt > $1.createdAt }.prefix(maxRuns).map { r in
            File(workflowId: r.name, title: r.name.isEmpty ? r.id : r.name, group: "Recent runs", runId: r.id, live: WorkflowWords.isLive(r.status), failed: r.status == .failed)
        }
        return wf + rs
    }

    /// The groups in order of first appearance.
    public static func groups(_ files: [File]) -> [(String, [File])] {
        var order: [String] = []
        var by: [String: [File]] = [:]
        for f in files {
            if by[f.group] == nil { order.append(f.group) }
            by[f.group, default: []].append(f)
        }
        return order.map { ($0, by[$0] ?? []) }
    }

    /// A phase's state from its calls: running, failed, done, or nil before the run reached it.
    public static func phaseState(_ phase: String?, calls: [WorkflowCall]) -> String? {
        let mine = calls.filter { $0.phase == phase }
        if mine.isEmpty { return nil }
        if mine.contains(where: { $0.state == .running || $0.state == .queued }) { return "running" }
        if mine.contains(where: { $0.state == .failed }) { return "failed" }
        return "done"
    }

    /// The cards to draw: helper functions left out, consecutive blocks of one phase under one header.
    public static func sections(_ g: WorkflowGraph) -> [(String?, [GraphNode])] {
        var out: [(String?, [GraphNode])] = []
        for n in g.nodes where n.fn != true {
            if let last = out.last, last.0 == n.phase { out[out.count - 1].1.append(n) } else { out.append((n.phase, [n])) }
        }
        return out
    }
}

extension ConclaveClient {
    public func workflowGraph(_ id: String) async throws -> WorkflowGraphView { try await get(["api", "workflows", id, "graph"]) }
    public func workflowRunGraph(_ runId: String) async throws -> WorkflowGraphView { try await get(["api", "workflows", "runs", runId, "graph"]) }
}
