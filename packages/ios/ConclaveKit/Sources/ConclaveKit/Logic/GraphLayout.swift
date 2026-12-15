import Foundation

/// Where each node of a graph sits on the free canvas (web features/graph/layout.ts, a straight port):
/// statement order left to right in phase bands, a node one column right of the nodes in its band that
/// feed it. `vertical` is the phone's one column. Positions the owner dragged go over the auto layout.
public enum GraphLayout {
    public static let nodeW: Double = 248
    public static let nodeH: Double = 92
    static let rowGap: Double = 20
    static let colGap: Double = 112
    static let vGap: Double = 36
    static let bandGap: Double = 56
    static let bandHead: Double = 40
    static let bandPad: Double = 16
    static let rows = 5
    /// The zoom the first view never goes under (web canvas/model.ts READ_ZOOM).
    public static let readZoom: Double = 0.55

    public struct Band: Sendable, Hashable {
        public var title: String
        public var x: Double
        public var y: Double
        public var w: Double
        public var h: Double
    }

    public struct Layout: Sendable, Hashable {
        public var pos: [String: GraphPoint]
        public var bands: [Band]
    }

    public struct Viewport: Sendable, Hashable {
        public var x: Double
        public var y: Double
        public var zoom: Double

        public init(x: Double, y: Double, zoom: Double) {
            self.x = x
            self.y = y
            self.zoom = zoom
        }
    }

    /// The runs of nodes in one phase, in statement order: one band each.
    static func phaseRuns(_ g: WorkflowGraph) -> [(title: String, ids: [String])] {
        var runs: [(title: String, ids: [String])] = []
        for n in g.nodes {
            let title = n.phase ?? "Start"
            if let last = runs.last, last.title == title { runs[runs.count - 1].ids.append(n.id) } else { runs.append((title, [n.id])) }
        }
        return runs
    }

    /// One phase (or none) draws no band: the blocks sit on the bare dot grid.
    static func bare(_ l: Layout, _ runs: Int) -> Layout { runs > 1 ? l : Layout(pos: l.pos, bands: []) }

    public static func layout(_ g: WorkflowGraph, vertical: Bool = false) -> Layout { bare(framed(g, vertical), phaseRuns(g).count) }

    static func framed(_ g: WorkflowGraph, _ vertical: Bool) -> Layout {
        var pos: [String: GraphPoint] = [:]
        var bands: [Band] = []
        let runs = phaseRuns(g)
        if vertical {
            var y = 0.0
            for r in runs {
                for (i, id) in r.ids.enumerated() { pos[id] = GraphPoint(x: bandPad, y: y + bandHead + Double(i) * (nodeH + vGap)) }
                let n = Double(r.ids.count)
                let h = bandHead + n * nodeH + (n - 1) * vGap + bandPad
                bands.append(Band(title: r.title, x: 0, y: y, w: nodeW + bandPad * 2, h: h))
                y += h + rowGap
            }
            return Layout(pos: pos, bands: bands)
        }
        var into: [String: [String]] = [:]
        for e in g.edges { into[e.to, default: []].append(e.from) }
        var x = 0.0
        for r in runs {
            let here = Set(r.ids)
            var depth: [String: Int] = [:]
            // statement order: a node's sources inside the band come before it
            for id in r.ids { depth[id] = ((into[id] ?? []).filter(here.contains).map { depth[$0] ?? -1 }.max() ?? -1) + 1 }
            var cols: [[String]] = []
            for id in r.ids {
                let d = depth[id]!
                while cols.count <= d { cols.append([]) }
                cols[d].append(id)
            }
            // a column of many independent nodes wraps after `rows`, into columns of its own
            let placed = cols.filter { !$0.isEmpty }.flatMap { c in stride(from: 0, to: c.count, by: rows).map { Array(c[$0..<min($0 + rows, c.count)]) } }
            for (ci, c) in placed.enumerated() {
                for (ri, id) in c.enumerated() { pos[id] = GraphPoint(x: x + bandPad + Double(ci) * (nodeW + colGap), y: bandHead + Double(ri) * (nodeH + rowGap)) }
            }
            let rowsN = Double(placed.map(\.count).max() ?? 0)
            let cn = Double(placed.count)
            let w = bandPad * 2 + cn * nodeW + (cn - 1) * colGap
            bands.append(Band(title: r.title, x: x, y: 0, w: w, h: bandHead + rowsN * nodeH + (rowsN - 1) * rowGap + bandPad))
            x += w + bandGap
        }
        return Layout(pos: pos, bands: bands)
    }

    static func overlaps(_ a: GraphPoint, _ b: GraphPoint) -> Bool { abs(a.x - b.x) < nodeW + 8 && abs(a.y - b.y) < nodeH + 8 }

    /// The auto layout with the dragged positions over it (web placedGraph): a dragged node stays in its
    /// phase's band and moves down off any node it was dropped on. The phone's column ignores them.
    public static func placed(_ g: WorkflowGraph, vertical: Bool = false, saved: [String: GraphPoint]? = nil) -> Layout {
        let runs = phaseRuns(g)
        let auto = framed(g, vertical)
        guard !vertical, let saved, g.nodes.contains(where: { saved[$0.id] != nil }) else { return bare(auto, runs.count) }
        var pos = auto.pos
        var bands: [Band] = []
        for (i, b) in auto.bands.enumerated() {
            let ids = runs[i].ids
            var fixed = ids.filter { saved[$0] == nil }.compactMap { pos[$0] }
            for id in ids {
                guard let s = saved[id] else { continue }
                let next = i + 1 < auto.bands.count ? auto.bands[i + 1] : nil
                let maxX = max(b.x + b.w - bandPad - nodeW, next.map { $0.x - bandGap / 2 - bandPad - nodeW } ?? .infinity)
                var p = runs.count > 1 ? GraphPoint(x: min(max(s.x, b.x + bandPad), maxX), y: max(s.y, bandHead)) : s
                while fixed.contains(where: { overlaps(p, $0) }) { p.y = fixed.filter { overlaps(p, $0) }.map(\.y).max()! + nodeH + rowGap }
                fixed.append(p)
                pos[id] = p
            }
            let bottom = ids.compactMap { pos[$0]?.y }.max().map { $0 + nodeH + bandPad } ?? 0
            let right = ids.compactMap { pos[$0]?.x }.max().map { $0 + nodeW + bandPad } ?? 0
            bands.append(Band(title: b.title, x: b.x, y: b.y, w: max(b.w, right - b.x), h: max(b.h, bottom)))
        }
        return bare(Layout(pos: pos, bands: bands), runs.count)
    }

    /// Everything drawn, bands and nodes: the box the minimap and the first view fit. A lone phase's
    /// block can be dragged above or left of the origin, so the box reaches it there too.
    public static func bounds(_ l: Layout) -> (x: Double, y: Double, w: Double, h: Double) {
        let boxes = l.bands.map { ($0.x, $0.y, $0.w, $0.h) } + l.pos.values.map { ($0.x, $0.y, nodeW, nodeH) }
        let left = min(0, boxes.map(\.0).min() ?? 0)
        let top = min(0, boxes.map(\.1).min() ?? 0)
        return (left, top, max(0, boxes.map { $0.0 + $0.2 }.max() ?? 0) - left, max(0, boxes.map { $0.1 + $0.3 }.max() ?? 0) - top)
    }

    /// A computer's first view (web canvas/model.ts deskViewport): readable, centred when it fits, else
    /// the focus (the failed or running node) or the top in the middle.
    public static func deskViewport(_ g: (x: Double, y: Double, w: Double, h: Double), focus: GraphPoint?, canvas: (w: Double, h: Double), pad: Double = 24) -> Viewport {
        if g.w == 0, g.h == 0 { return Viewport(x: pad, y: pad, zoom: 1) }
        let zoom = max(readZoom, min(1, (canvas.h - pad * 2) / max(g.h, 1)))
        let x = g.w * zoom <= canvas.w - pad * 2 ? (canvas.w - g.w * zoom) / 2 - g.x * zoom : pad - g.x * zoom
        let y = g.h * zoom <= canvas.h - pad * 2 ? (canvas.h - g.h * zoom) / 2 - g.y * zoom : focus.map { canvas.h / 2 - ($0.y + nodeH / 2) * zoom } ?? pad - g.y * zoom
        return Viewport(x: x, y: y, zoom: zoom)
    }

    /// A drop snapped to the 8 point grid (web CanvasPage snap).
    public static func snap(_ p: GraphPoint) -> GraphPoint { GraphPoint(x: (p.x / 8).rounded() * 8, y: (p.y / 8).rounded() * 8) }
}

extension CanvasWords {
    /// Ask the agent for a workflow (web run.ts folderOf): the folder its script lives in; nil for a built-in.
    public static func folderOf(_ path: String?) -> String? {
        guard let path, !path.hasPrefix("builtin:"), let i = path.lastIndex(of: "/"), i > path.startIndex else { return nil }
        return String(path[..<i])
    }

    /// The Code session Ask the agent started for a file (web run.ts agentSessionOf), kept per file.
    static let agentKey = "conclave.canvas.agent"
    public static func agentSession(_ file: String, _ store: UserDefaults = .standard) -> String? {
        (store.dictionary(forKey: agentKey) as? [String: String])?[file]
    }
    public static func rememberAgentSession(_ file: String, _ id: String, _ store: UserDefaults = .standard) {
        var m = (store.dictionary(forKey: agentKey) as? [String: String]) ?? [:]
        m[file] = id
        store.set(m, forKey: agentKey)
    }
    /// The new session's title (web AgentPanel createSession).
    public static func agentTitle(_ file: String) -> String { "Canvas: " + (file.split(separator: "/").last.map(String.init) ?? file) }
}
