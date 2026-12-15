import Foundation
import Testing
@testable import ConclaveKit

// The iPad's free graph canvas (web features/graph/layout.ts) and Ask the agent for a workflow (web canvas run.ts).
struct GraphLayoutTests {
    private func graph(_ json: String) throws -> WorkflowGraph { try JSONDecoder().decode(WorkflowGraph.self, from: Data(json.utf8)) }

    @Test func wiresPutNodesInColumnsInsideTheirBand() throws {
        let g = try graph(#"{"nodes":[{"id":"a","phase":"Read"},{"id":"b","phase":"Read"},{"id":"c","phase":"Read"},{"id":"d","phase":"Write"}],"edges":[{"from":"a","to":"c","name":"a"},{"from":"c","to":"d","name":"c"}]}"#)
        let l = GraphLayout.layout(g)
        // a and b feed nothing in the band before them: first column, stacked; c one column right of a
        #expect(l.pos["a"] == GraphPoint(x: 16, y: 40))
        #expect(l.pos["b"] == GraphPoint(x: 16, y: 40 + 92 + 20))
        #expect(l.pos["c"] == GraphPoint(x: 16 + 248 + 112, y: 40))
        // two phases: two bands, the second right of the first with the gap
        #expect(l.bands.map(\.title) == ["Read", "Write"])
        #expect(l.bands[1].x == l.bands[0].w + 56)
        #expect(l.pos["d"]?.x == l.bands[1].x + 16)
    }

    @Test func onePhaseDrawsNoBandAndAPhoneGetsOneColumn() throws {
        let g = try graph(#"{"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"from":"a","to":"b"}]}"#)
        #expect(GraphLayout.layout(g).bands.isEmpty)
        let v = GraphLayout.layout(g, vertical: true)
        #expect(v.pos["a"]?.x == v.pos["b"]?.x)
        #expect(v.pos["b"]!.y - v.pos["a"]!.y == 92 + 36)
    }

    @Test func draggedNodesStayInTheirBandAndOffOthers() throws {
        let g = try graph(#"{"nodes":[{"id":"a","phase":"P"},{"id":"b","phase":"P"},{"id":"c","phase":"Q"}]}"#)
        let auto = GraphLayout.layout(g)
        // b dropped on a: it moves down until clear; c dragged far left stays in its own band
        let l = GraphLayout.placed(g, saved: ["b": GraphPoint(x: 20, y: 40), "c": GraphPoint(x: -500, y: 0)])
        #expect(l.pos["a"] == auto.pos["a"])
        #expect(l.pos["b"]!.y >= 40 + 92 + 20)
        #expect(l.pos["c"]!.x == auto.bands[1].x + 16)
        #expect(l.pos["c"]!.y == 40)
        // the phone ignores saved positions
        #expect(GraphLayout.placed(g, vertical: true, saved: ["b": GraphPoint(x: 900, y: 900)]) == GraphLayout.layout(g, vertical: true))
        // a lone phase's block stays where it was dropped
        let one = try graph(#"{"nodes":[{"id":"a"},{"id":"b"}]}"#)
        #expect(GraphLayout.placed(one, saved: ["b": GraphPoint(x: 900, y: 600)]).pos["b"] == GraphPoint(x: 900, y: 600))
    }

    @Test func firstViewIsReadable() {
        // fits: centred at up to full size
        let small = GraphLayout.deskViewport((0, 0, 400, 100), focus: nil, canvas: (1000, 600))
        #expect(small.zoom == 1 && small.x == 300)
        // too tall: never under the read zoom, the focus in the middle
        let tall = GraphLayout.deskViewport((0, 0, 3000, 4000), focus: GraphPoint(x: 0, y: 2000), canvas: (1000, 600))
        #expect(tall.zoom == GraphLayout.readZoom)
        #expect(abs(tall.y - (300 - (2000 + 46) * 0.55)) < 0.001)
        // an empty file: the origin top left
        #expect(GraphLayout.deskViewport((0, 0, 0, 0), focus: nil, canvas: (1000, 600)) == GraphLayout.Viewport(x: 24, y: 24, zoom: 1))
        #expect(GraphLayout.snap(GraphPoint(x: 13, y: 19)) == GraphPoint(x: 16, y: 16))
    }

    @Test func layoutAndEdgesDecode() throws {
        let v = try JSONDecoder().decode(WorkflowGraphView.self, from: Data(#"{"sha":"s","graph":{"nodes":[{"id":"a"}],"edges":[{"from":"a","to":"b","name":"x"}]},"layout":{"a":{"x":10,"y":20}}}"#.utf8))
        #expect(v.graph.edges == [GraphEdge(from: "a", to: "b", name: "x")])
        #expect(v.layout?["a"] == GraphPoint(x: 10, y: 20))
        let body = try JSONEncoder().encode(LayoutBody(nodes: ["a": GraphPoint(x: 1, y: 2)]))
        #expect(String(decoding: body, as: UTF8.self).contains(#""nodes":{"a":"#))
    }

    @Test func aBlockDraggedAboveTheOriginStaysInTheBox() throws {
        // a lone phase keeps a drop anywhere: the box (minimap, Fit) must still have height
        let one = try graph(#"{"nodes":[{"id":"a"}]}"#)
        let b = GraphLayout.bounds(GraphLayout.placed(one, saved: ["a": GraphPoint(x: 0, y: -800)]))
        #expect(b.y == -800)
        #expect(b.h == 800)
        let empty = GraphLayout.bounds(GraphLayout.Layout(pos: [:], bands: []))
        #expect(empty.w == 0 && empty.h == 0)
    }

    @Test func theHubsRenumberedLayoutIsKeptAndUndoneWithTheEdit() {
        // an insert renumbers the saved positions (hub shiftLayout): the next drag saves over the hub's map
        var ed = CanvasEdits(positions: ["step-2": GraphPoint(x: 10, y: 10)])
        let before = ed.positions
        ed.took(["step-3": GraphPoint(x: 10, y: 10)])
        ed.wrote(base: "v1", before: before)
        #expect(ed.moved("step-2", to: GraphPoint(x: 40, y: 40)) == ["step-3": GraphPoint(x: 10, y: 10), "step-2": GraphPoint(x: 40, y: 40)])
        // Undo takes back the drag first, then the insert with the positions from before it
        #expect(ed.undo == [.edit(sha: "v1", layout: ["step-2": GraphPoint(x: 10, y: 10)]), .move(layout: ["step-3": GraphPoint(x: 10, y: 10)])])
        // an edit that leaves the positions alone does not touch them on Undo; an answer with no layout keeps the map
        var plain = CanvasEdits(positions: ["a": GraphPoint(x: 1, y: 1)])
        plain.took(nil)
        plain.wrote(base: "v2", before: plain.positions)
        #expect(plain.positions == ["a": GraphPoint(x: 1, y: 1)])
        #expect(plain.undo == [.edit(sha: "v2", layout: nil)])
    }

    @Test func layoutSavesRunOneAtATimeNewestOnly() async throws {
        let log = SaveLog()
        let saver = SerialSave<Int>()
        let write: SerialSave<Int>.Write = { v in
            await log.begin(v)
            if v == 1 { try await Task.sleep(for: .milliseconds(300)) }
            await log.end(v)
        }
        async let first: Void = try saver.save(1, write)
        try await Task.sleep(for: .milliseconds(50))
        // two drops while the first PUT is out: only the newest goes, after it
        try await saver.save(2, write)
        try await saver.save(3, write)
        try await first
        #expect(await log.events == ["+1", "-1", "+3", "-3"])
        #expect(await log.overlapped == false)
        // a failed write is reported; the next one goes again
        await #expect(throws: SaveBoom.self) { try await saver.save(4) { _ in throw SaveBoom() } }
        try await saver.save(5, write)
        #expect(await log.events.last == "-5")
    }

    @Test func askWaitsForTheCopysFolderAndAFailedRunLightsAWorkflowOfYours() throws {
        // GET /api/workflows/:id: the path Ask works in, and the last run whose calls light the steps
        let info = try JSONDecoder().decode(WorkflowFileInfo.self, from: Data(#"{"id":"nightly","path":"/home/me/.conclave/workflows/nightly.ts","lastRun":{"id":"wfr_9","status":"failed"}}"#.utf8))
        #expect(info.path == "/home/me/.conclave/workflows/nightly.ts")
        #expect(info.lastRunId == "wfr_9")
        #expect(try JSONDecoder().decode(WorkflowFileInfo.self, from: Data("{}".utf8)).lastRunId == nil)
        // Send waits for a folder: none while the lookup failed, none for a library script
        #expect(!CanvasWords.askReady(program: false, path: nil))
        #expect(!CanvasWords.askReady(program: false, path: "builtin:bug-hunt"))
        #expect(CanvasWords.askReady(program: false, path: info.path))
        #expect(CanvasWords.askReady(program: true, path: nil))
        // the run's failed call lights its step, so the failed card and Ask name its lines and error
        let g = try graph(#"{"nodes":[{"id":"w1","kind":"code","phase":"Read"},{"id":"w2","kind":"agent","label":"Write the notes","phase":"Write","span":{"start":12,"end":18}}]}"#)
        let calls = try JSONDecoder().decode([WorkflowCall].self, from: Data(#"[{"seq":1,"kind":"agent","label":"Write the notes","state":"failed","at":[14],"error":"usage limit reached"}]"#.utf8))
        let f = try #require(CanvasWords.firstFailed(g, CanvasWords.nodeRuns(g, calls)))
        #expect(f.node.id == "w2" && f.node.start == 12 && f.node.end == 18)
        #expect(f.run.error == "usage limit reached")
    }

    @Test func askTheAgentForAWorkflow() throws {
        #expect(CanvasWords.folderOf("/home/me/.conclave/workflows/nightly.ts") == "/home/me/.conclave/workflows")
        #expect(CanvasWords.folderOf("builtin:review-changes") == nil)
        #expect(CanvasWords.folderOf(nil) == nil)
        #expect(CanvasWords.folderOf("nightly.ts") == nil)
        #expect(CanvasWords.agentTitle("/a/b/nightly.ts") == "Canvas: nightly.ts")
        // one Code session per file, kept across launches
        let store = try #require(UserDefaults(suiteName: "graph-layout-tests"))
        store.removePersistentDomain(forName: "graph-layout-tests")
        #expect(CanvasWords.agentSession("/a/x.ts", store) == nil)
        CanvasWords.rememberAgentSession("/a/x.ts", "s9", store)
        CanvasWords.rememberAgentSession("/a/y.ts", "s10", store)
        #expect(CanvasWords.agentSession("/a/x.ts", store) == "s9")
        #expect(CanvasWords.agentSession("/a/y.ts", store) == "s10")
    }
}

/// What the layout writes did, in order, and whether two were ever out at once.
private actor SaveLog {
    var events: [String] = []
    var overlapped = false
    private var open = 0
    func begin(_ v: Int) {
        open += 1
        if open > 1 { overlapped = true }
        events.append("+\(v)")
    }
    func end(_ v: Int) {
        open -= 1
        events.append("-\(v)")
    }
}

private struct SaveBoom: Error {}
