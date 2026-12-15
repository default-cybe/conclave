import Foundation
import Testing
@testable import ConclaveKit

// web test/fan-out.test.tsx in short: one card per message, later news folded into its line.
struct FanOutTests {
    private func msgs(_ json: String) throws -> [Message] { try Wire.decoder().decode([Message].self, from: Data(json.utf8)) }

    @Test func callsOfAMessageAreOneCardAndTheNoticeFolds() throws {
        let m = try msgs(#"""
        [{"id":"a1","seq":1,"role":"assistant","content":[{"type":"text","text":"Splitting."},{"type":"tool_use","id":"ta","name":"Task","input":{"description":"Trace it"}},{"type":"tool_use","id":"tb","name":"Delegate","input":{"prompt":"Run the repro\nthen report"}}]},
         {"id":"u1","seq":2,"role":"user","content":[{"type":"tool_result","toolUseId":"ta","content":"Found it in redirect.ts","meta":{"sessionId":"c-a"}},{"type":"tool_result","toolUseId":"tb","content":"Started","meta":{"sessionId":"c-b","background":true}}]},
         {"id":"a2","seq":3,"role":"assistant","content":[{"type":"tool_use","id":"tw","name":"TaskWait","input":{"ids":["c-b"]}}]},
         {"id":"n1","seq":4,"role":"assistant","kind":"notice","content":[{"type":"text","text":"Background task failed"}],"meta":{"kind":"agent-result","agentResult":{"type":"subagent","id":"c-b","label":"Run the repro","state":"failed"}}},
         {"id":"u2","seq":5,"role":"user","content":[{"type":"text","text":"<system-reminder>\n<subagent_result session=\"c-b\" agent=\"coder\" state=\"failed\" description=\"Run the repro\">\nNo Safari here.\n</subagent_result>\n</system-reminder>"}]}]
        """#)
        let idx = FanOut.index(m)
        #expect(idx.folded == ["tw"])
        #expect(idx.notices["n1"]?.hide == true)
        #expect(idx.byTool["tb"]?.label == "Run the repro")
        #expect(idx.byTool["tb"]?.report == "No Safari here.")
        #expect(idx.byTool["ta"]?.report == "Found it in redirect.ts")
        let states = ["ta", "tb"].map { FanOut.lineState(.running, idx.byTool[$0]) }
        #expect(FanOut.words(states) == "2 subagents, 1 running, 1 failed")
        let l = Work.layout(m, hide: idx.folded)
        guard case .fanout(let calls)? = l["a1"]?.last else { Issue.record("no card"); return }
        #expect(calls.map(\.id) == ["ta", "tb"])
        #expect(l["a2"] == nil)
        #expect(FanOut.firstLine("## **Found** it\nmore") == "Found it")
    }

    @Test func runningTasksAndPlan() throws {
        let kids = try Wire.decoder().decode([Session].self, from: Data(#"[{"id":"c1","agent":"explore","title":"Find auth","status":"running"},{"id":"c2","status":"waiting_input"},{"id":"c3","status":"idle"}]"#.utf8))
        let items = RunningTasks.items(children: kids, runs: [])
        #expect(items.count == 2)
        #expect(RunningTasks.line(items) == "2 running tasks, waiting on you")
        #expect(RunningTasks.title(kids[0]) == "Subagent explore: Find auth")
        // a paused or limit-waiting subagent stays listed, so it can be resumed from the list
        let held = try Wire.decoder().decode([Session].self, from: Data(#"[{"id":"p1","status":"paused"},{"id":"p2","status":"waiting_reset"}]"#.utf8))
        #expect(RunningTasks.items(children: held, runs: []).map(\.id).sorted() == ["p1", "p2"])
        // the pet: waiting when one waits on you, else the busiest job (web agentGlyphs.test)
        #expect(PetPose.forTasks(items) == .waiting)
        #expect(PetPose.forTasks(RunningTasks.items(children: [kids[0]], runs: [])) == .researching)
        #expect(PetPose.busiestKind(["coder", "tester", "build"]) == "builder")
        #expect(PetPose.kind("Web-Searcher") == "researcher")
        #expect(PetPose.of(kind: nil) == .thinking)
        let todos = try Wire.decoder().decode([Todo].self, from: Data(#"[{"content":"A","status":"completed"},{"content":"B","activeForm":"Doing B","status":"in_progress"},{"content":"C"}]"#.utf8))
        #expect(RunningTasks.plan(todos)?.count == "1 of 3")
        #expect(RunningTasks.plan(todos)?.now == "Doing B")
        #expect(RunningTasks.plan([]) == nil)
    }
}
