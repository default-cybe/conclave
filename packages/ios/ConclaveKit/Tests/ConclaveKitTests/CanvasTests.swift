import Foundation
import Testing
@testable import ConclaveKit

// Canvas read only: the file list's groups and a graph's phase sections (Android Canvas logic).
struct CanvasTests {
    @Test func filesAndGroups() throws {
        let lib = try JSONDecoder().decode([WorkflowSummary].self, from: Data(#"[{"id":"z-mine","name":"zeta","source":"user"},{"id":"b","name":"review-changes","source":"builtin"},{"id":"a-mine","name":"alpha","source":"project"}]"#.utf8))
        let runs = try JSONDecoder().decode([WorkflowRun].self, from: Data(#"[{"id":"r1","name":"review-changes","status":"running","createdAt":5},{"id":"r2","name":"alpha","status":"failed","createdAt":9}]"#.utf8))
        let f = CanvasWords.files(lib, runs: runs)
        // yours by name, then the library's, then runs newest first
        #expect(f.map(\.title) == ["alpha", "zeta", "review-changes", "alpha", "review-changes"])
        #expect(CanvasWords.groups(f).map(\.0) == ["Your workflows", "Library workflows", "Recent runs"])
        #expect(f[3].failed && f[4].live)
    }

    @Test func nodeRunsMatchByLinesLabelAndOrder() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"""
        {"nodes":[
          {"id":"read","kind":"code","span":{"start":1,"end":3}},
          {"id":"rev","kind":"parallel","span":{"start":4,"end":9},"phase":"Review"},
          {"id":"ver","kind":"agent","span":{"start":10,"end":12},"opts":{"label":{"value":"verify"}}},
          {"id":"help","kind":"code","fn":true,"span":{"start":20,"end":30},"calls":[{"name":"agent"}]}]}
        """#.utf8))
        let calls = try JSONDecoder().decode([WorkflowCall].self, from: Data(#"""
        [{"seq":1,"kind":"agent","state":"done","at":[5],"resultPreview":"looks fine"},
         {"seq":2,"kind":"agent","state":"failed","at":[6],"error":"timeout"},
         {"seq":3,"kind":"agent","state":"running","label":"verify","startedAt":7},
         {"seq":4,"kind":"agent","state":"done","parentSeq":3}]
        """#.utf8))
        let r = CanvasWords.nodeRuns(g, calls)
        // lines 5 and 6 sit in "rev": a failed call wins the card
        #expect(r["rev"]?.state == "failed" && r["rev"]?.error == "timeout")
        // the static label "verify" finds "ver"; a call under it (parentSeq 3) lights it too
        #expect(r["ver"]?.state == "running" && r["ver"]?.startedAt == 7)
        #expect(r["read"] == nil)
        #expect(CanvasWords.word("waiting").0 == "waiting for you")
    }

    @Test func programBlocksEditOps() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"{"nodes":[{"id":"items","kind":"block","block":"fetchUrl","declares":["items"],"args":{"url":{"value":"https://x.dev","start":1,"end":2},"n":{"value":3}},"source":"const items = await fetchUrl()"},{"id":"out","kind":"block","block":"log","declares":[],"args":{"text":{"ref":"items","field":"title"},"x":{"locked":"computed"}}}]}"#.utf8))
        #expect(g.nodes[0].args["url"]?.text == "https://x.dev" && g.nodes[0].args["n"]?.text == "3")
        #expect(g.nodes[1].args["text"]?.wire == "items.title" && g.nodes[1].args["x"]?.locked == "computed")
        // only blocks above can feed a wire
        #expect(CanvasWords.wireSources(g, before: "out") == ["items"])
        #expect(CanvasWords.wireSources(g, before: "items").isEmpty)
        #expect(CanvasWords.setting("4.5", widget: "number") == .number(4.5))
        #expect(CanvasWords.setting("four", widget: "number") == nil)
        #expect(FlowOp.insert(block: "log", after: "items").body(baseSha: "s1") == .object(["op": "insert", "block": "log", "after": "items", "baseSha": "s1"]))
        #expect(FlowOp.set(nodeId: "items", input: "n", value: 4).body(baseSha: "s1")["value"] == .number(4))
        let specs = try JSONDecoder().decode([FlowBlockSpec].self, from: Data(#"[{"block":"log","title":"Log","family":"Outputs","inputs":[{"name":"text","widget":"text","default":""}]},{"block":"value","title":"Value","family":"Inputs","inputs":[]}]"#.utf8))
        #expect(CanvasWords.families(specs).map(\.0) == ["Inputs", "Outputs"])
        // web editor.ts copyClip/pasteClip for one block: settings and wires again; a computed input cannot be copied
        let dup = CanvasWords.duplicateOps(g.nodes[0], newId: "items2")
        #expect(dup == [.set(nodeId: "items2", input: "n", value: 3), .set(nodeId: "items2", input: "url", value: "https://x.dev")])
        #expect(CanvasWords.duplicateOps(g.nodes[1], newId: "o2") == nil)
    }

    // web editor.ts copyClip/pasteClip/removeOps over several blocks, pasted into another file
    @Test func multiCopyPasteRemove() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"{"nodes":[{"id":"items","kind":"block","block":"fetchUrl","declares":["items"],"args":{"url":{"value":"https://x.dev"}}},{"id":"top","kind":"block","block":"askAi","declares":["top"],"args":{"input":{"ref":"items","field":"title"}}},{"id":"out","kind":"block","block":"log","declares":[],"args":{"x":{"locked":"computed"}}}]}"#.utf8))
        let clip = CanvasWords.copyClip(file: "triage", g, ids: ["top", "items", "out"])
        #expect(clip.blocks.map(\.id) == ["items", "top"] && clip.skipped == 1)
        // the wire to a pasted block follows its copy, and keeps its field
        #expect(CanvasWords.pasteOps(clip.blocks[1], newId: "top2", renamed: ["items": "items2"]) == [.connect(nodeId: "top2", input: "input", from: "items2.title")])
        #expect(CanvasWords.pasteOps(clip.blocks[1], newId: "top2", renamed: [:]) == [.connect(nodeId: "top2", input: "input", from: "items.title")])
        #expect(CanvasWords.removeOps(g, ids: ["items", "top"]) == [.remove(nodeId: "top"), .remove(nodeId: "items")])
        let r = try JSONDecoder().decode(WorkflowEditResult.self, from: Data(#"{"sha":"s2","diff":"+x","nodeId":"step2","view":{"sha":"s2","graph":{"nodes":[]}}}"#.utf8))
        #expect(r.nodeId == "step2" && r.view.sha == "s2")
    }

    // web graph/Inspector.tsx: an agent step's model, agent type and prompt parts decode for editing
    @Test func workflowStepFields() throws {
        let v = try JSONDecoder().decode(WorkflowGraphView.self, from: Data(#"{"sha":"s9","editable":true,"source":"user","graph":{"nodes":[{"id":"a","kind":"agent","label":"Review","opts":{"label":{"value":"Review"},"model":{"value":"openai/gpt-5.5"},"agentType":{"value":"reviewer"}},"promptParts":[{"value":"Review this diff."},{"value":"Be brief."}]},{"id":"b","kind":"agent","promptLocked":"Built in code."}]}}"#.utf8))
        #expect(v.sha == "s9" && v.editable)
        let a = v.graph.nodes[0]
        #expect(a.optModel == "openai/gpt-5.5" && a.optAgentType == "reviewer" && a.promptParts == ["Review this diff.", "Be brief."])
        #expect(v.graph.nodes[1].promptLocked == "Built in code." && v.graph.nodes[1].promptParts.isEmpty)
    }

    @Test func programRuns() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"{"nodes":[{"id":"a"},{"id":"b"},{"id":"c"}]}"#.utf8))
        let live = try JSONDecoder().decode(FlowRunView.self, from: Data(#"{"status":"running","nodes":{"a":{"ok":true,"summary":"12 items"}}}"#.utf8))
        let r = CanvasWords.programRuns(g, live)
        // a is answered; b, the first with no answer, runs; c waits with no word
        #expect(r["a"]?.state == "done" && r["a"]?.value == "12 items")
        #expect(r["b"]?.state == "running")
        #expect(r["c"] == nil)
        let failed = try JSONDecoder().decode(FlowRunView.self, from: Data(#"{"status":"failed","error":"boom","nodes":{"a":{"ok":false}}}"#.utf8))
        #expect(CanvasWords.programRuns(g, failed)["a"]?.error == "boom")
        #expect(CanvasWords.programRuns(g, nil).isEmpty)
    }

    @Test func sectionsAndPhaseState() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"{"nodes":[{"id":"1","phase":"Read"},{"id":"2","phase":"Read"},{"id":"h","fn":true},{"id":"3","phase":"Review"},{"id":"4","phase":"Read"}]}"#.utf8))
        let s = CanvasWords.sections(g)
        // helpers are no card; a phase that comes back starts a new section
        #expect(s.map(\.0) == ["Read", "Review", "Read"])
        #expect(s[0].1.map(\.id) == ["1", "2"])
        let calls = try JSONDecoder().decode([WorkflowCall].self, from: Data(#"[{"seq":1,"phase":"Read","state":"done"},{"seq":2,"phase":"Review","state":"running"}]"#.utf8))
        #expect(CanvasWords.phaseState("Read", calls: calls) == "done")
        #expect(CanvasWords.phaseState("Review", calls: calls) == "running")
        #expect(CanvasWords.phaseState("Verify", calls: calls) == nil)
    }
}
