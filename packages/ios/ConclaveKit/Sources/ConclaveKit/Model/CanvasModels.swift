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
    /// The script lines it spans.
    public var start = 0
    public var end = 0
    /// The calls inside it (agent, parallel, lib.ask...), with their static labels.
    public var calls: [(name: String, label: String?)] = []
    /// opts.label when the call sets one in the script.
    public var optLabel: String?

    public init(id: String, kind: String = "code", label: String = "", phase: String? = nil, fn: Bool? = nil, start: Int = 0, end: Int = 0, calls: [(name: String, label: String?)] = [], optLabel: String? = nil) {
        self.id = id
        self.kind = kind
        self.label = label
        self.phase = phase
        self.fn = fn
        self.start = start
        self.end = end
        self.calls = calls
        self.optLabel = optLabel
    }

    public static func == (a: GraphNode, b: GraphNode) -> Bool { a.id == b.id && a.kind == b.kind && a.label == b.label && a.phase == b.phase }
    public func hash(into h: inout Hasher) { h.combine(id) }

    private struct Span: Decodable { var start = 0; var end = 0 }
    private struct Inner: Decodable { var name = ""; var label: String? }
    private struct Literal: Decodable { var value: JSONValue? }
    private enum K: String, CodingKey { case id, kind, label, phase, fn, span, calls, opts }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "code")
        label = try c.or(.label, "")
        phase = try? c.opt(.phase)
        fn = try? c.opt(.fn)
        let span: Span? = try? c.opt(.span)
        start = span?.start ?? 0
        end = span?.end ?? 0
        let inner: [Inner] = (try? c.opt(.calls)) ?? []
        calls = inner.map { ($0.name, $0.label) }
        let opts: [String: Literal]? = try? c.opt(.opts)
        optLabel = opts?["label"]?.value?.string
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
        public var id: String { sessionId.map { "prog:\($0):\(workflowId)" } ?? runId.map { "run:\($0)" } ?? "wf:\(workflowId)" }
        /// A workflow's id, or a program's name (flows/<name>.flow.ts).
        public let workflowId: String
        public let title: String
        public let group: String
        public let runId: String?
        public let live: Bool
        public let failed: Bool
        /// A program: the folder's Code session it is read through.
        public var sessionId: String? = nil

        public var isProgram: Bool { sessionId != nil }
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

    /// A node's calls rolled up (core client/graph.ts NodeRun): the worst state wins the card.
    public struct NodeRun: Sendable, Hashable {
        /// failed, waiting, running, parked, queued, done, cached, skipped
        public var state: String
        public var startedAt: Int64?
        public var error: String?
        public var value: String?
    }

    static let rank = ["failed", "waiting", "running", "parked", "queued", "done", "cached", "skipped"]

    static func stateOf(_ c: WorkflowCall) -> String {
        if c.waiting != nil || (c.kind == .ask && c.state == .running) { return "waiting" }
        return c.state.rawValue
    }

    /// The node a call belongs to: its parent workflow()'s, by call-site lines (blocks before helpers), else by label.
    static func nodeOf(_ call: WorkflowCall, _ g: WorkflowGraph, _ bySeq: [Int: WorkflowCall], depth: Int = 0) -> GraphNode? {
        if let p = call.parentSeq.flatMap({ bySeq[$0] }), p.seq != call.seq, depth < 32 { return nodeOf(p, g, bySeq, depth: depth + 1) }
        if let at = call.at, !at.isEmpty {
            for fn in [false, true] {
                for line in at {
                    if let n = g.nodes.first(where: { ($0.fn == true) == fn && line >= $0.start && line <= $0.end }) { return n }
                }
            }
        }
        guard let label = call.label else { return nil }
        return g.nodes.first { $0.optLabel == label } ?? g.nodes.first { n in n.calls.contains { c in c.label.map { label.hasPrefix($0) } ?? false } }
    }

    /// Whether a node can make a call of this kind.
    static func holds(_ n: GraphNode, _ kind: WorkflowCallKind) -> Bool {
        if n.fn == true { return false }
        let inner = { (names: Set<String>) in n.calls.contains { names.contains($0.name) } }
        switch kind {
        case .agent: return ["agent", "parallel", "pipeline"].contains(n.kind) || inner(["agent", "parallel", "pipeline", "lib.panel", "lib.judgePanel", "lib.loopUntilDry"])
        case .check: return n.kind == "check" || inner(["lib.runCheck", "lib.exec"])
        case .ask: return n.kind == "ask" || n.kind == "approve" || inner(["lib.ask", "lib.approve"])
        case .workflow: return n.kind == "workflow" || inner(["workflow"])
        default: return false
        }
    }

    /// Each node's calls rolled up (Android Canvas.nodeRuns): a call with no lines and no parent goes to
    /// the next node that can make it, in order.
    public static func nodeRuns(_ g: WorkflowGraph, _ calls: [WorkflowCall]) -> [String: NodeRun] {
        let bySeq = Dictionary(calls.map { ($0.seq, $0) }, uniquingKeysWith: { a, _ in a })
        var acc: [String: [WorkflowCall]] = [:]
        var order: [String] = []
        var cursor = 0
        for c in calls {
            var n = nodeOf(c, g, bySeq)
            if n == nil, (c.at ?? []).isEmpty, c.parentSeq == nil {
                let fits = { (x: GraphNode) in holds(x, c.kind) && (c.phase == nil || x.phase == nil || x.phase == c.phase) && !(x.kind == "agent" && acc[x.id] != nil) }
                n = g.nodes.dropFirst(cursor).first(where: fits) ?? g.nodes.first(where: fits)
            }
            guard let node = n else { continue }
            if node.fn != true, let i = g.nodes.firstIndex(where: { $0.id == node.id }) { cursor = max(cursor, i) }
            if acc[node.id] == nil { order.append(node.id) }
            acc[node.id, default: []].append(c)
        }
        var out: [String: NodeRun] = [:]
        for id in order {
            let list = acc[id] ?? []
            let states = list.map(stateOf)
            var state = states.min { (rank.firstIndex(of: $0) ?? 99) < (rank.firstIndex(of: $1) ?? 99) } ?? "done"
            // all cached stays cached; cached next to live answers reads as done
            if state == "cached", states.contains("done") { state = "done" }
            let live = list.filter { ["running", "waiting"].contains(stateOf($0)) }
            out[id] = NodeRun(
                state: state,
                startedAt: live.compactMap(\.startedAt).min(),
                error: list.first { $0.state == .failed }?.error,
                value: list.last { ($0.state == .done || $0.state == .cached) && !($0.resultPreview ?? "").isEmpty }?.resultPreview.map { String($0.prefix(120)) })
        }
        return out
    }

    /// A block's word and tone (Android BlockState).
    public static func word(_ state: String) -> (String, String) {
        switch state {
        case "queued": ("queued", "dim")
        case "running": ("running", "signal")
        case "waiting": ("waiting for you", "warn")
        case "parked": ("waiting for the limit", "warn")
        case "done": ("done", "ok")
        case "cached": ("cached", "dim")
        case "failed": ("failed", "fault")
        case "skipped": ("skipped", "dim")
        default: ("", "dim")
        }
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

/// The last value or error a program block had in a run.
public struct FlowNodeLive: Sendable, Hashable, Decodable {
    public var ok = false
    public var summary: String?
    public var value: String?
    public var error: String?

    private enum K: String, CodingKey { case ok, summary, value, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        ok = try c.or(.ok, false)
        summary = try? c.opt(.summary)
        value = try? c.opt(.value)
        error = try? c.opt(.error)
    }
}

/// A program's run (GET/POST /api/sessions/:id/flows/:name/run). status: approval, running, done, failed, stopped, refused.
public struct FlowRunView: Sendable, Hashable, Decodable {
    public var runId = ""
    public var status = "done"
    public var output = ""
    /// By node id: present once the block ended.
    public var nodes: [String: FlowNodeLive] = [:]
    public var error: String?

    public var live: Bool { status == "running" || status == "approval" }

    private enum K: String, CodingKey { case runId, status, output, nodes, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        runId = try c.or(.runId, "")
        status = try c.or(.status, "done")
        output = try c.or(.output, "")
        nodes = (try? c.or(.nodes, [String: FlowNodeLive]())) ?? [:]
        error = try? c.opt(.error)
    }
}

/// GET /api/sessions/:id/flows/:name/graph: a program, flows/<name>.flow.ts, and its last run.
public struct FlowView: Sendable, Hashable, Decodable {
    public var name = ""
    public var path = ""
    public var graph = WorkflowGraph()
    public var lastRun: FlowRunView?

    private enum K: String, CodingKey { case name, path, graph, lastRun }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.or(.name, "")
        path = try c.or(.path, "")
        graph = try c.or(.graph, WorkflowGraph())
        lastRun = try? c.opt(.lastRun)
    }
}

/// GET /api/sessions/:id/flows: one program in the session's folder.
public struct FlowSummary: Sendable, Hashable, Decodable {
    public var name: String
    public var path = ""

    private enum K: String, CodingKey { case name, path }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        path = try c.or(.path, "")
    }
}

extension CanvasWords {
    /// The newest Code session of each folder (device and cwd), newest folder first: programs are read
    /// through it (Android Canvas.folderSessions).
    public static func folderSessions(_ sessions: [Session], max: Int = 12) -> [Session] {
        var best: [String: Session] = [:]
        for s in sessions where !s.archived && s.parentId == nil && StartMode.of(s) == .code && !s.cwd.isEmpty {
            let key = s.device + "\u{0}" + s.cwd
            if (best[key]?.updatedAt ?? .min) < s.updatedAt { best[key] = s }
        }
        return Array(best.values.sorted { $0.updatedAt > $1.updatedAt }.prefix(max))
    }

    /// A program's list row, under its folder's name.
    public static func program(_ name: String, in s: Session) -> File { program(name, sessionId: s.id, cwd: s.cwd) }

    public static func program(_ name: String, sessionId: String, cwd: String) -> File {
        File(workflowId: name, title: "\(name).flow.ts", group: FolderWords.baseName(cwd), runId: nil, live: false, failed: false, sessionId: sessionId)
    }

    /// A program block's run (Android programBlocks): a live run marks blocks with no answer yet as running.
    public static func programRuns(_ g: WorkflowGraph, _ run: FlowRunView?) -> [String: NodeRun] {
        guard let run else { return [:] }
        var out: [String: NodeRun] = [:]
        for n in g.nodes where n.fn != true {
            if let v = run.nodes[n.id] {
                out[n.id] = NodeRun(state: v.ok ? "done" : "failed", startedAt: nil, error: v.ok ? nil : (v.error ?? run.error ?? "failed"), value: v.ok ? (v.summary ?? v.value).map { String($0.prefix(120)) } : nil)
            } else if run.live {
                // the first block with no answer is the one running; later ones wait
                if !out.values.contains(where: { $0.state == "running" }) { out[n.id] = NodeRun(state: "running", startedAt: nil, error: nil, value: nil) }
            }
        }
        return out
    }
}

/// A run waiting in Canvas's queue on the hub: one file runs at a time. file is workflow:<id> or program:<session>:<name>.
public struct CanvasQueuedRun: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var kind = "workflow"
    public var workflow: String?
    public var flow: String?
    public var createdAt: Int64 = 0

    public var title: String { flow.map { "\($0).flow.ts" } ?? workflow ?? id }

    private enum K: String, CodingKey { case id, kind, workflow, flow, createdAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "workflow")
        workflow = try? c.opt(.workflow)
        flow = try? c.opt(.flow)
        createdAt = try c.or(.createdAt, 0)
    }
}

/// POST /api/canvas/programs: the blank program and the folder's session it is read through.
public struct NewCanvasProgram: Sendable, Hashable, Decodable {
    public var sessionId = ""
    public var cwd = ""
    public var view: FlowView?

    private enum K: String, CodingKey { case sessionId, cwd, view }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sessionId = try c.or(.sessionId, "")
        cwd = try c.or(.cwd, "")
        view = try? c.opt(.view)
    }
}

extension ConclaveClient {
    /// Canvas's New: a blank flows/untitled-N.flow.ts in the owner's Canvas folder (a member gets 400).
    public func newCanvasProgram() async throws -> NewCanvasProgram { try await send("POST", ["api", "canvas", "programs"], JSONValue.object([:])) }
    public func canvasQueue() async throws -> [CanvasQueuedRun] { try await get(["api", "canvas", "queue"]) }
    public func cancelCanvasRun(_ id: String) async throws { try await sendUnit("DELETE", ["api", "canvas", "queue", id]) }

    public func flows(_ sessionId: String) async throws -> [FlowSummary] { try await get(["api", "sessions", sessionId, "flows"]) }
    public func flowGraph(_ sessionId: String, _ name: String) async throws -> FlowView { try await get(["api", "sessions", sessionId, "flows", name, "graph"]) }
    public func runFlow(_ sessionId: String, _ name: String) async throws -> FlowRunView { try await call("POST", ["api", "sessions", sessionId, "flows", name, "run"]) }
    public func stopFlow(_ sessionId: String, _ name: String) async throws { try await sendUnit("POST", ["api", "sessions", sessionId, "flows", name, "stop"]) }
    /// Run a workflow from Canvas: it waits in the hub's queue when another file runs.
    public func queueWorkflowRun(_ workflow: String) async throws { try await sendUnit("POST", ["api", "canvas", "queue"], JSONValue.object(["workflow": .string(workflow)])) }

    public func workflowGraph(_ id: String) async throws -> WorkflowGraphView { try await get(["api", "workflows", id, "graph"]) }
    public func workflowRunGraph(_ runId: String) async throws -> WorkflowGraphView { try await get(["api", "workflows", "runs", runId, "graph"]) }
}
