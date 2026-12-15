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
    /// A program block: its catalog entry (fetchUrl, value, log...), the names it declares (the sources
    /// of wires), its inputs by name and the statement's text.
    public var block: String?
    public var declares: [String] = []
    public var args: [String: FlowArg] = [:]
    public var source = ""
    /// A workflow agent node: opts.model and opts.agentType when written as plain strings, the prompt's
    /// string parts, and why the prompt cannot be edited when it cannot (web FlowInspector Inspector).
    public var optModel: String?
    public var optAgentType: String?
    public var promptParts: [String] = []
    public var promptLocked: String?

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

    // source too: an edited block keeps its id, and its card must draw again
    public static func == (a: GraphNode, b: GraphNode) -> Bool { a.id == b.id && a.kind == b.kind && a.label == b.label && a.phase == b.phase && a.source == b.source }
    public func hash(into h: inout Hasher) { h.combine(id) }

    private struct Span: Decodable { var start = 0; var end = 0 }
    private struct Inner: Decodable { var name = ""; var label: String? }
    private struct Literal: Decodable { var value: JSONValue? }
    private enum K: String, CodingKey { case id, kind, label, phase, fn, span, calls, opts, block, declares, args, source, promptParts, promptLocked }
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
        optModel = opts?["model"]?.value?.string
        optAgentType = opts?["agentType"]?.value?.string
        promptParts = ((try? c.or(.promptParts, [Literal]())) ?? []).compactMap { $0.value?.string }
        promptLocked = try? c.opt(.promptLocked)
        block = try? c.opt(.block)
        declares = (try? c.or(.declares, [String]())) ?? []
        args = (try? c.or(.args, [String: FlowArg]())) ?? [:]
        source = (try? c.or(.source, "")) ?? ""
    }
}

/// One input of a program block (core client/graph.ts FlowArg): a setting, a wire from an earlier
/// block (`ref`, `ref.field`), or a value Canvas cannot edit (`locked` says why).
public struct FlowArg: Sendable, Hashable, Decodable {
    public var value: JSONValue?
    public var ref: String?
    public var field: String?
    public var locked: String?

    /// What a wire reads, "items.title", when it is one.
    public var wire: String? { ref.map { r in field.map { "\(r).\($0)" } ?? r } }

    /// The setting as words for its field.
    public var text: String {
        switch value {
        case .string(let s): s
        case .number(let n): n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
        case .bool(let b): b ? "true" : "false"
        default: ""
        }
    }

    private enum K: String, CodingKey { case value, ref, field, locked }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        value = try? c.opt(.value)
        ref = try? c.opt(.ref)
        field = try? c.opt(.field)
        locked = try? c.opt(.locked)
    }
}

/// A wire of the graph (core client/graph.ts GraphEdge): `name` is what it carries.
public struct GraphEdge: Sendable, Hashable, Decodable {
    public var from: String
    public var to: String
    public var name = ""

    public init(from: String, to: String, name: String = "") {
        self.from = from
        self.to = to
        self.name = name
    }

    private enum K: String, CodingKey { case from, to, name }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        from = try c.decode(String.self, forKey: .from)
        to = try c.decode(String.self, forKey: .to)
        name = try c.or(.name, "")
    }
}

/// A node's place on the free canvas, in canvas points (the layout side file `<name>.layout.json`).
public struct GraphPoint: Sendable, Hashable, Codable {
    public var x: Double
    public var y: Double

    public init(x: Double, y: Double) {
        self.x = x
        self.y = y
    }
}

public struct WorkflowGraph: Sendable, Hashable, Decodable {
    public var name = ""
    public var phases: [String] = []
    public var nodes: [GraphNode] = []
    public var edges: [GraphEdge] = []
    /// A script that does not parse says why.
    public var error: String?

    public init(name: String = "", phases: [String] = [], nodes: [GraphNode] = [], edges: [GraphEdge] = []) {
        self.name = name
        self.phases = phases
        self.nodes = nodes
        self.edges = edges
    }

    private enum K: String, CodingKey { case name, phases, nodes, edges, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.or(.name, "")
        phases = try c.or(.phases, [])
        nodes = try c.or(.nodes, [])
        edges = (try? c.or(.edges, [GraphEdge]())) ?? []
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
    /// The script's version: an edit names it, and a changed script answers 409.
    public var sha = ""
    /// Node positions the owner dragged; nodes not in it are laid out (GraphLayout.placed).
    public var layout: [String: GraphPoint]?

    private enum K: String, CodingKey { case graph, source, editable, readOnly, sha, layout }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        graph = try c.or(.graph, WorkflowGraph())
        source = try c.or(.source, "user")
        editable = try c.or(.editable, false)
        readOnly = try? c.opt(.readOnly)
        sha = (try? c.or(.sha, "")) ?? ""
        layout = try? c.opt(.layout)
    }
}

/// POST /api/workflows/:id/graph/edit's answer: the new version, its diff, and the graph again.
public struct WorkflowEditResult: Sendable, Hashable, Decodable {
    public var sha = ""
    public var diff = ""
    public var view: WorkflowGraphView
    /// graph/insert: the new step's id.
    public var nodeId: String?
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
        /// A workflow run: the node's call seqs, what Re-run from here replays (web nodeRuns seqs).
        public var seqs: [Int] = []
    }

    /// What Ask the agent sends (web canvas run.ts agentMessage): the file, the picked block, the last error, then the words.
    public static func agentMessage(_ text: String, file: String, selection: [(label: String, lines: String)] = [], error: String? = nil) -> String {
        var lines = ["Canvas: I am editing \(file). Edit that file to do what I ask; keep it a valid \(file.hasSuffix(".flow.ts") ? "flow" : "workflow script")."]
        if !selection.isEmpty { lines.append("Selected: " + selection.map { "\($0.label) (\($0.lines))" }.joined(separator: ", ") + ".") }
        if let error { lines.append("The last run failed: " + error.split(separator: "\n", omittingEmptySubsequences: false).prefix(6).joined(separator: "\n")) }
        return lines.joined(separator: "\n") + "\n\n" + text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The Ask the agent box's line above it (web AgentPanel): "With flows/x.flow.ts, Fetch, the last error".
    public static func agentWith(file: String, label: String?, error: Bool) -> String {
        "With " + [file, label ?? "", error ? "the last error" : ""].filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// The failed block whose Re-run and Ask the agent show: the tapped one when it failed, else the
    /// first failed one in the file's order.
    public static func firstFailed(_ g: WorkflowGraph, _ runs: [String: NodeRun], selected: String? = nil) -> (node: GraphNode, run: NodeRun)? {
        if let id = selected, let n = g.nodes.first(where: { $0.id == id }), let r = runs[id], r.state == "failed" { return (n, r) }
        for n in g.nodes { if let r = runs[n.id], r.state == "failed" { return (n, r) } }
        return nil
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
                value: list.last { ($0.state == .done || $0.state == .cached) && !($0.resultPreview ?? "").isEmpty }?.resultPreview.map { String($0.prefix(120)) },
                seqs: list.map(\.seq))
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
    /// The file's version: every edit names the one it was made on, and a changed file answers 409.
    public var sha = ""
    public var lastRun: FlowRunView?
    /// Block positions the owner dragged on the free canvas.
    public var layout: [String: GraphPoint]?

    private enum K: String, CodingKey { case name, path, graph, sha, lastRun, layout }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.or(.name, "")
        path = try c.or(.path, "")
        graph = try c.or(.graph, WorkflowGraph())
        sha = try c.or(.sha, "")
        lastRun = try? c.opt(.lastRun)
        layout = try? c.opt(.layout)
    }
}

/// One input of a block kind (core client/flows.ts FlowInputSpec). widget: text, number, toggle, combo.
public struct FlowInputSpec: Sendable, Hashable, Decodable {
    public var name: String
    public var widget = "text"
    public var defaultValue: JSONValue?
    public var options: [String] = []
    public var help: String?

    private enum K: String, CodingKey { case name, widget, defaultValue = "default", options, help }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decode(String.self, forKey: .name)
        widget = try c.or(.widget, "text")
        defaultValue = try? c.opt(.defaultValue)
        options = (try? c.or(.options, [String]())) ?? []
        help = try? c.opt(.help)
    }
}

/// A block kind of the catalog (GET /api/graph/nodes?use=program).
public struct FlowBlockSpec: Sendable, Hashable, Decodable, Identifiable {
    public var block: String
    public var title = ""
    public var help = ""
    /// Inputs, Data, Outputs, Libraries, AI
    public var family = "Data"
    public var inputs: [FlowInputSpec] = []

    public var id: String { block }

    private enum K: String, CodingKey { case block, title, help, family, inputs }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        block = try c.decode(String.self, forKey: .block)
        title = try c.or(.title, block)
        help = try c.or(.help, "")
        family = try c.or(.family, "Data")
        inputs = try c.or(.inputs, [])
    }
}

/// POST /api/sessions/:id/flows/:name/graph/op: the file as the hub wrote it, and the new block's id.
public struct FlowEditResult: Sendable, Hashable, Decodable {
    public var sha = ""
    public var view: FlowView
    public var nodeId: String?

    private enum K: String, CodingKey { case sha, view, nodeId }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sha = try c.or(.sha, "")
        view = try c.decode(FlowView.self, forKey: .view)
        nodeId = try? c.opt(.nodeId)
    }
}

/// One edit of a program (core client/flows.ts FlowOp); the hub rewrites the .flow.ts file.
public enum FlowOp: Sendable, Hashable {
    case set(nodeId: String, input: String, value: JSONValue)
    case connect(nodeId: String, input: String, from: String)
    case disconnect(nodeId: String, input: String)
    case insert(block: String, after: String?)
    case remove(nodeId: String)
    case rename(nodeId: String, name: String)

    /// The request body with the version it was made on.
    public func body(baseSha: String) -> JSONValue {
        var o: [String: JSONValue] = ["baseSha": .string(baseSha)]
        switch self {
        case let .set(n, i, v): o.merge(["op": "set", "nodeId": .string(n), "input": .string(i), "value": v]) { $1 }
        case let .connect(n, i, f): o.merge(["op": "connect", "nodeId": .string(n), "input": .string(i), "from": .string(f)]) { $1 }
        case let .disconnect(n, i): o.merge(["op": "disconnect", "nodeId": .string(n), "input": .string(i)]) { $1 }
        case let .insert(b, after): o.merge(["op": "insert", "block": .string(b)]) { $1 }; if let after { o["after"] = .string(after) }
        case let .remove(n): o.merge(["op": "remove", "nodeId": .string(n)]) { $1 }
        case let .rename(n, name): o.merge(["op": "rename", "nodeId": .string(n), "name": .string(name)]) { $1 }
        }
        return .object(o)
    }
}

extension CanvasWords {
    /// Duplicate a block (web editor.ts copyClip and pasteClip for one block): after the new block is
    /// inserted under `newId`, the ops that give it the same settings and wires. Nil when it cannot be
    /// copied: not a block, or an input computed from code there is no op to write.
    public static func duplicateOps(_ n: GraphNode, newId: String) -> [FlowOp]? {
        guard n.kind == "block", n.block != nil, !n.args.values.contains(where: { $0.locked != nil }) else { return nil }
        var ops: [FlowOp] = []
        for (input, a) in n.args.sorted(by: { $0.key < $1.key }) {
            if let w = a.wire { ops.append(.connect(nodeId: newId, input: input, from: w)) }
            else if let v = a.value { ops.append(.set(nodeId: newId, input: input, value: v)) }
        }
        return ops
    }

    /// Copied blocks (web editor.ts Clip): blocks of one file, in file order. A block with an input
    /// computed from code is left out and counted, since no op writes it.
    public struct Clip: Sendable, Hashable {
        public var file: String
        public var blocks: [GraphNode]
        public var skipped: Int
    }

    public static func copyClip(file: String, _ g: WorkflowGraph, ids: Set<String>) -> Clip {
        let picked = g.nodes.filter { ids.contains($0.id) }
        let blocks = picked.filter { duplicateOps($0, newId: "") != nil }
        return Clip(file: file, blocks: blocks, skipped: picked.count - blocks.count)
    }

    /// After a copied block is inserted as `newId`: its settings and wires. A wire to another pasted
    /// block goes to that block's copy (`renamed`, old name to new id); any other wire stays as it was.
    public static func pasteOps(_ n: GraphNode, newId: String, renamed: [String: String]) -> [FlowOp] {
        (duplicateOps(n, newId: newId) ?? []).map { op in
            guard case let .connect(id, input, from) = op else { return op }
            let head = from.split(separator: ".", maxSplits: 1).map(String.init)
            guard let to = renamed[head[0]] else { return op }
            return .connect(nodeId: id, input: input, from: head.count > 1 ? "\(to).\(head[1])" : to)
        }
    }

    /// Remove ops for a selection, last block first, so a block is gone before the one it reads.
    public static func removeOps(_ g: WorkflowGraph, ids: Set<String>) -> [FlowOp] {
        g.nodes.filter { ids.contains($0.id) }.reversed().map { .remove(nodeId: $0.id) }
    }

    /// The kinds of step a workflow adds (core graph.ts INSERT_KINDS), with their menu words.
    public static let stepKinds: [(kind: String, title: String)] = [
        ("agent", "Agent step"), ("parallel", "Parallel agents"), ("check", "Run a check"), ("approve", "Ask to approve"), ("ask", "Ask a question"),
    ]

    /// The names a block can be wired from: those declared by the blocks above it (web FlowInspector earlier).
    public static func wireSources(_ g: WorkflowGraph, before id: String) -> [String] {
        guard let i = g.nodes.firstIndex(where: { $0.id == id }) else { return [] }
        return g.nodes[..<i].flatMap(\.declares)
    }

    /// A typed setting as the JSON its widget writes: a number field sends a number, a bad one nothing.
    public static func setting(_ text: String, widget: String) -> JSONValue? {
        if widget == "number" { return Double(text.trimmingCharacters(in: .whitespaces)).map(JSONValue.number) }
        return .string(text)
    }

    /// The catalog by family, in the web's order.
    public static func families(_ specs: [FlowBlockSpec]) -> [(String, [FlowBlockSpec])] {
        let order = ["Inputs", "Data", "AI", "Libraries", "Outputs"]
        let by = Dictionary(grouping: specs, by: \.family)
        return (order + by.keys.filter { !order.contains($0) }.sorted()).compactMap { f in by[f].map { (f, $0) } }
    }
}

struct LayoutBody: Encodable { var nodes: [String: GraphPoint] }
struct WorkflowPathOnly: Decodable { var path: String? }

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
    /// With a device and folder: New in folder, a member's only way (their programs live on their computers).
    public func newCanvasProgram(device: String? = nil, cwd: String? = nil) async throws -> NewCanvasProgram {
        var b: JSONObject = [:]
        if let device { b["device"] = .string(device) }
        if let cwd { b["cwd"] = .string(cwd) }
        return try await send("POST", ["api", "canvas", "programs"], JSONValue.object(b))
    }
    /// Rename a program's file; the hub answers with the program under its new name.
    public func renameFlow(_ sessionId: String, _ name: String, to: String) async throws -> FlowView {
        try await send("POST", ["api", "sessions", sessionId, "flows", name, "rename"], JSONValue.object(["to": .string(to)]))
    }
    public func canvasQueue() async throws -> [CanvasQueuedRun] { try await get(["api", "canvas", "queue"]) }
    public func cancelCanvasRun(_ id: String) async throws { try await sendUnit("DELETE", ["api", "canvas", "queue", id]) }

    public func flows(_ sessionId: String) async throws -> [FlowSummary] { try await get(["api", "sessions", sessionId, "flows"]) }
    public func flowGraph(_ sessionId: String, _ name: String) async throws -> FlowView { try await get(["api", "sessions", sessionId, "flows", name, "graph"]) }
    public func runFlow(_ sessionId: String, _ name: String) async throws -> FlowRunView { try await call("POST", ["api", "sessions", sessionId, "flows", name, "run"]) }
    public func stopFlow(_ sessionId: String, _ name: String) async throws { try await sendUnit("POST", ["api", "sessions", sessionId, "flows", name, "stop"]) }
    /// The block catalog Canvas adds from (a member does not get the owner-only ones).
    public func flowBlocks() async throws -> [FlowBlockSpec] { try await get(["api", "graph", "nodes"], query: [("use", "program")]) }
    /// One edit; 409 when the file changed since `baseSha`.
    public func editFlow(_ sessionId: String, _ name: String, _ op: FlowOp, baseSha: String) async throws -> FlowEditResult {
        try await send("POST", ["api", "sessions", sessionId, "flows", name, "graph", "op"], op.body(baseSha: baseSha))
    }
    /// Undo: the file back to `sha`, if it is still `baseSha`.
    public func restoreFlow(_ sessionId: String, _ name: String, sha: String, baseSha: String) async throws -> FlowEditResult {
        try await send("POST", ["api", "sessions", sessionId, "flows", name, "graph", "restore"], JSONValue.object(["sha": .string(sha), "baseSha": .string(baseSha)]))
    }
    /// Run a workflow from Canvas: it waits in the hub's queue when another file runs.
    public func queueWorkflowRun(_ workflow: String) async throws { try await sendUnit("POST", ["api", "canvas", "queue"], JSONValue.object(["workflow": .string(workflow)])) }

    public func workflowGraph(_ id: String) async throws -> WorkflowGraphView { try await get(["api", "workflows", id, "graph"]) }
    /// A library workflow copied into your workflows under the same name, so the same id then opens the copy.
    public func copyWorkflow(_ id: String) async throws { try await sendUnit("POST", ["api", "workflows", id, "copy"]) }
    /// Edit one field of a workflow agent node: model, agentType, label, or one string part of its prompt.
    public func editWorkflowGraph(_ id: String, nodeId: String, field: String, value: String, part: Int? = nil, baseSha: String) async throws -> WorkflowEditResult {
        var b: JSONObject = ["nodeId": .string(nodeId), "field": .string(field), "value": .string(value), "baseSha": .string(baseSha)]
        if let part { b["part"] = .number(Double(part)) }
        return try await send("POST", ["api", "workflows", id, "graph", "edit"], JSONValue.object(b))
    }
    public func workflowRunGraph(_ runId: String) async throws -> WorkflowGraphView { try await get(["api", "workflows", "runs", runId, "graph"]) }
    /// A new step (agent, parallel, check, approve, ask) under `after`, or before the script's return.
    public func insertWorkflowStep(_ id: String, kind: String, after: String?, baseSha: String) async throws -> WorkflowEditResult {
        var b: JSONObject = ["kind": .string(kind), "baseSha": .string(baseSha)]
        if let after { b["after"] = .string(after) }
        return try await send("POST", ["api", "workflows", id, "graph", "insert"], JSONValue.object(b))
    }
    public func removeWorkflowStep(_ id: String, nodeId: String, baseSha: String) async throws -> WorkflowEditResult {
        try await send("POST", ["api", "workflows", id, "graph", "remove"], JSONValue.object(["nodeId": .string(nodeId), "baseSha": .string(baseSha)]))
    }
    /// The free canvas's dragged positions (PUT .../graph/layout); the whole map each time.
    public func saveWorkflowLayout(_ id: String, _ nodes: [String: GraphPoint]) async throws {
        try await sendUnit("PUT", ["api", "workflows", id, "graph", "layout"], LayoutBody(nodes: nodes))
    }
    public func saveFlowLayout(_ sessionId: String, _ name: String, _ nodes: [String: GraphPoint]) async throws {
        try await sendUnit("PUT", ["api", "sessions", sessionId, "flows", name, "graph", "layout"], LayoutBody(nodes: nodes))
    }
    /// One workflow with its script's path (GET /api/workflows/:id): Ask the agent works in that folder.
    public func workflowPath(_ id: String) async throws -> String? { (try await get(["api", "workflows", id]) as WorkflowPathOnly).path }
    /// Undo: the script back to `sha`, if it is still `baseSha`.
    public func restoreWorkflowGraph(_ id: String, sha: String, baseSha: String) async throws -> WorkflowEditResult {
        try await send("POST", ["api", "workflows", id, "graph", "restore"], JSONValue.object(["sha": .string(sha), "baseSha": .string(baseSha)]))
    }
}
