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
