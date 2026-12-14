import Foundation
import Testing
@testable import ConclaveKit

// The words of a tool row, the memory rows, generated images and a Workflow call's row, as the web says them.
struct ToolRowWordsTests {
    @Test func endWords() {
        let edit = ToolUseBlock(id: "e", name: "Edit", input: ["old_string": "a\nb", "new_string": "c"])
        let diff = Diffs.forTool(edit, nil)
        #expect(ToolRowWords.end(edit, ToolResultBlock(toolUseId: "e"), status: .done, since: nil, diff: diff) == .counts(added: 1, removed: 2))
        let bash = ToolUseBlock(id: "b", name: "Bash", input: ["command": "false"])
        #expect(ToolRowWords.end(bash, ToolResultBlock(toolUseId: "b", meta: ["exitCode": 2]), status: .done, since: nil, diff: nil) == .fault("exit 2"))
        #expect(ToolRowWords.end(bash, ToolResultBlock(toolUseId: "b", meta: ["durationMs": 3200]), status: .done, since: nil, diff: nil) == .text("done in 3.2s"))
        let read = ToolUseBlock(id: "r", name: "Read", input: ["file_path": "/x"])
        #expect(ToolRowWords.end(read, ToolResultBlock(toolUseId: "r", content: "a\nb\n"), status: .done, since: nil, diff: nil) == .text("2 lines"))
        #expect(ToolRowWords.end(bash, nil, status: .waiting, since: nil, diff: nil) == .warn("waiting on you"))
        #expect(ToolRowWords.end(bash, nil, status: .running, since: 5, diff: nil) == .running(since: 5))
    }

    @Test func statusDeniedAndWaiting() {
        let denied = ToolResultBlock(toolUseId: "x", content: "Denied by the owner", isError: true)
        #expect(ToolRowWords.status(denied, running: false, waiting: false) == .denied)
        #expect(ToolRowWords.status(ToolResultBlock(toolUseId: "x", content: "boom", isError: true), running: false, waiting: false) == .failed)
        #expect(ToolRowWords.status(nil, running: true, waiting: true) == .waiting)
        #expect(ToolRowWords.troubleWords(failed: 2, denied: 1) == "2 failed, 1 denied")
    }

    @Test func terminalAndLinks() {
        let out = (1...50).map(String.init).joined(separator: "\n")
        let t = ToolRowWords.terminal(out, all: false)
        #expect(t.hidden == 18 && t.lines.count == 33 && t.lines[16] == nil)
        #expect(ToolRowWords.tail(out, 2) == "49\n50")
        #expect(ToolRowWords.webLink("javascript:alert(1)") == nil)
        let r = ToolResultBlock(toolUseId: "w", meta: ["results": [["title": "Caddy", "url": "https://caddyserver.com"], ["url": "file:///etc"]]])
        #expect(ToolRowWords.webResults(r).map(\.title) == ["Caddy"])
        let lines = Diffs.forTool(ToolUseBlock(id: "e", name: "Edit"), ToolResultBlock(toolUseId: "e", meta: ["diff": "@@ -3 +3 @@\n-a\n+b\n c\n"])) ?? []
        #expect(ToolRowWords.lineNumbers(lines) == [nil, 3, 3, 4])
    }

    @Test func anOpenRunningCommandShowsItsLiveOutput() {
        #expect(ToolRowWords.terminalOutput(nil, running: true, progress: "building\n") == "building\n")
        #expect(ToolRowWords.terminalOutput(ToolResultBlock(toolUseId: "b", content: "done"), running: false, progress: "building") == "done")
        #expect(ToolRowWords.terminalOutput(nil, running: false, progress: "stale") == nil)
        #expect(ToolRowWords.terminalOutput(nil, running: true, progress: nil) == nil)
    }

    @Test func pauseHereGivesWayToAnotherDevicesResume() {
        // paused here: the answer shows while the refreshed run still says running
        #expect(RunningTasks.status(server: .running, local: (.running, .paused)) == .paused)
        // another device resumed after the pause landed: the server's word wins
        #expect(RunningTasks.status(server: .paused, local: (.running, .paused)) == .paused)
        #expect(RunningTasks.status(server: .running, local: (.paused, .running)) == .running)
        #expect(RunningTasks.status(server: .done, local: (.running, .paused)) == .done)
        #expect(RunningTasks.status(server: .running, local: nil) == .running)
        // paused here, the server says paused, then another device resumes: Pause shows, not Resume
        var local: (was: WorkflowRunStatus, now: WorkflowRunStatus)? = (.running, .paused)
        for s in [WorkflowRunStatus.paused, .running] { local = RunningTasks.reconcile(local, server: s) }
        #expect(local == nil)
        #expect(RunningTasks.status(server: .running, local: local) == .running)
    }

    @Test func memoryRows() {
        let search = ToolUseBlock(id: "s", name: "MemorySearch", input: ["query": "pnpm"])
        let found = ToolResultBlock(toolUseId: "s", content: "[m1] (fact) The owner uses pnpm\n[m2] Likes short answers")
        let msg = Message(id: "a", content: [.toolUse(search)])
        #expect(MemoryRows.row(search, found, live: false, messages: [msg], results: ["s": found]) ==
            .found("Checked memory, 2 notes", [.init(id: "m1", text: "The owner uses pnpm"), .init(id: "m2", text: "Likes short answers")]))
        let forget = ToolUseBlock(id: "f", name: "MemoryForget", input: ["id": "m1"])
        #expect(MemoryRows.row(forget, ToolResultBlock(toolUseId: "f"), live: false, messages: [msg], results: ["s": found]) == .retired("The owner uses pnpm"))
        let save = ToolUseBlock(id: "v", name: "MemorySave", input: ["content": "Uses bun"])
        #expect(MemoryRows.row(save, nil, live: true, messages: [], results: [:]) == .hidden)
        #expect(MemoryRows.row(save, ToolResultBlock(toolUseId: "v", meta: ["memoryId": "m9"]), live: false, messages: [], results: [:]) == .saved(fact: "Uses bun", id: "m9"))
    }

    @Test func generatedImages() {
        let use = ToolUseBlock(id: "g", name: "GenerateImage")
        let r = ToolResultBlock(toolUseId: "g", meta: ["files": [["name": "a.png", "mediaType": "image/png"], ["name": "b.txt", "mediaType": "text/plain"]], "images": ["/out/A.png"]])
        #expect(GeneratedImages.of(use, r).map(\.name) == ["a.png"])
        #expect(GeneratedImages.names([Message(id: "m", content: [.toolUse(use)])], ["g": r]) == ["a.png"])
        #expect(GeneratedImages.words(running: false, failed: false, count: 2) == "Made 2 images")
    }

    @Test func aGeneratedPictureSharedInItsReplyShowsOnceOutsideTheFold() throws {
        let m = try Wire.decoder().decode([Message].self, from: Data(#"""
        [{"id":"u0","seq":1,"role":"user","content":[{"type":"text","text":"draw a fox"}]},
         {"id":"a1","seq":2,"role":"assistant","content":[{"type":"tool_use","id":"g","name":"GenerateImage","input":{}},{"type":"tool_use","id":"b","name":"Bash","input":{"command":"ls"}}]},
         {"id":"a2","seq":3,"role":"assistant","content":[{"type":"tool_use","id":"s","name":"ShareFile","input":{"path":"/out/fox.png"}}]},
         {"id":"u1","seq":4,"role":"user","content":[{"type":"text","text":"again"}]},
         {"id":"a3","seq":5,"role":"assistant","content":[{"type":"tool_use","id":"s2","name":"ShareFile","input":{"path":"/out/fox.png"}}]}]
        """#.utf8))
        let results = [
            "g": ToolResultBlock(toolUseId: "g", meta: ["files": [["name": "fox.png", "mediaType": "image/png"]], "images": ["/out/fox.png"]]),
            "s": ToolResultBlock(toolUseId: "s", meta: ["file": ["name": "fox.png", "mediaType": "image/png"]]),
            "s2": ToolResultBlock(toolUseId: "s2", meta: ["file": ["name": "fox.png", "mediaType": "image/png"]]),
        ]
        let calls = m[1...2].flatMap { $0.content.compactMap { b -> ToolUseBlock? in if case .toolUse(let u) = b { u } else { nil } } }
        // the group's grid outside the fold holds the picture
        #expect(ToolPictures.generated(calls, results: results).map(\.name) == ["fox.png"])
        // the share of it in the same reply adds no second thumbnail, from the group's owner or a later message
        for owner in [m[1], m[2]] {
            let made = GeneratedImages.madeInReply(m, message: owner, results)
            #expect(ToolPictures.row(calls, results: results, tools: true, made: made) { "f:\($0)" }.isEmpty)
        }
        // a later reply sharing the same name still shows it
        let later = GeneratedImages.madeInReply(m, message: m[4], results)
        let s2 = m[4].content.compactMap { b -> ToolUseBlock? in if case .toolUse(let u) = b { u } else { nil } }
        #expect(ToolPictures.row(s2, results: results, tools: true, made: later) { "f:\($0)" }.count == 1)
    }

    @Test func workflowRow() {
        let use = ToolUseBlock(id: "w", name: "Workflow", input: ["script": "export const meta = { name: 'deep-research' }"])
        #expect(WorkflowRow.name(use.input) == "deep-research")
        var run = WorkflowRun(id: "r1", name: "deep-research", status: .running, counts: WorkflowCounts(agents: 6, running: 3))
        #expect(WorkflowRow.runId(use, nil, runs: [run]) == "r1")
        #expect(WorkflowRow.state(run: run, result: nil) == .init(detail: "3 of 6 agents running", sep: ", ", tone: .signal, running: true))
        run.status = .done
        run.startedAt = 0
        run.finishedAt = 240_000
        let s = WorkflowRow.state(run: run, result: nil, runResult: ["summary": "## Use Caddy."])
        #expect(s.detail == "Use Caddy." && s.sep == ": " && s.word == "done in 4m")
        #expect(WorkflowRow.state(run: nil, result: ToolResultBlock(toolUseId: "w", content: "no such workflow", isError: true)).word == "did not start")
    }
}
