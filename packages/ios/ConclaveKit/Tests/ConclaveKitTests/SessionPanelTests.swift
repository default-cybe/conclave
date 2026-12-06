import Foundation
import Testing
@testable import ConclaveKit

// web features/chat/panel.ts (cards, backgroundShells), lib/text.ts parseDiff, ContextPanel checkpointLabel.
struct SessionPanelTests {
    @Test func cardsByKind() {
        var chat = Session(id: "c", kind: .chat)
        chat.agent = "coder"
        #expect(SessionPanel.cards(chat) == [.context, .memory])
        var assistant = Session(id: "a")
        assistant.agent = "assistant"
        #expect(!SessionPanel.cards(assistant).contains(.environment))
        #expect(!SessionPanel.cards(assistant).contains(.changes))
        var code = Session(id: "s")
        code.agent = "coder"
        #expect(SessionPanel.cards(code) == PanelCard.allCases)
    }

    @Test func mcpOffToggle() {
        var s = Session(id: "s")
        s.meta = ["mcpOff": ["notion"]]
        #expect(SessionPanel.mcpOff(s) == ["notion"])
        #expect(SessionPanel.mcpOff(["notion"], "notion", on: true) == nil)
        #expect(SessionPanel.mcpOff(["notion"], "github", on: false) == ["notion", "github"])
        #expect(SessionPanel.mcpOff(["notion"], "notion", on: false) == ["notion"])
    }

    @Test func diffFilesCountsAndHunkHeaders() {
        let diff = """
        diff --git a/src/a.ts b/src/a.ts
        index 1..2 100644
        --- a/src/a.ts
        +++ b/src/a.ts
        @@ -1,3 +1,3 @@
         keep
        -old
        +new
        --- a removed line that looks like a header
        diff --git a/b.md b/b.md
        new file mode 100644
        --- /dev/null
        +++ b/b.md
        @@ -0,0 +1,2 @@
        +one
        +two
        """
        let files = SessionPanel.diffFiles(diff)
        #expect(files.map(\.path) == ["src/a.ts", "b.md"])
        #expect(files[0].added == 1 && files[0].removed == 2)
        #expect(files[1].added == 2 && files[1].removed == 0)
        #expect(files[0].lines.first?.kind == .hunk)
        #expect(SessionPanel.diffFiles("").isEmpty)
    }

    @Test func checkpointLabels() throws {
        let list = try Wire.decoder().decode([Message].self, from: Data(#"""
        [{"id":"a","seq":3,"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"/w/src/auth.ts"}}]},
         {"id":"b","seq":8,"role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"git commit -m x"}}]}]
        """#.utf8))
        #expect(SessionPanel.checkpointLabel(Checkpoint(id: "1", seq: 2, commit: "abcdef123"), list) == "Before editing auth.ts")
        #expect(SessionPanel.checkpointLabel(Checkpoint(id: "2", seq: 5, commit: "abcdef123"), list) == "Before git commit")
        #expect(SessionPanel.checkpointLabel(Checkpoint(id: "3", seq: 9, commit: "abcdef123"), list) == "Checkpoint abcdef1")
    }

    @Test func memoryUsedFromRecalledAndLearned() throws {
        let list = try Wire.decoder().decode([Message].self, from: Data(#"[{"id":"a","seq":1,"role":"user","content":[],"meta":{"recalled":["m1"]}}]"#.utf8))
        var learned = MemoryEntry(id: "m3")
        learned.sourceSessionId = "s"
        let used = SessionPanel.memoryUsed([MemoryEntry(id: "m1"), MemoryEntry(id: "m2"), learned], messages: list, sessionId: "s")
        #expect(used.map(\.id) == ["m1", "m3"])
    }

    @Test func shellsFromTranscriptAndHub() throws {
        let list = try Wire.decoder().decode([Message].self, from: Data(#"""
        [{"id":"a","seq":1,"role":"assistant","createdAt":10,"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"bun dev","run_in_background":true}},{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"tail -f log","run_in_background":true}}]},
         {"id":"b","seq":2,"role":"user","content":[{"type":"tool_result","toolUseId":"t1","content":"Started with id bash_1"},{"type":"tool_result","toolUseId":"t2","content":"x","meta":{"shellId":"bash_2"}}]},
         {"id":"c","seq":3,"role":"assistant","createdAt":20,"content":[{"type":"tool_use","id":"t3","name":"KillShell","input":{"shell_id":"bash_2"}}]},
         {"id":"d","seq":4,"role":"user","content":[{"type":"tool_result","toolUseId":"t3","content":"Killed bash_2"}]}]
        """#.utf8))
        let plain = SessionPanel.shells(list, hub: nil)
        #expect(plain.map(\.id) == ["bash_1", "bash_2"] || plain.map(\.id) == ["bash_2", "bash_1"])
        #expect(plain.first { $0.id == "bash_1" }?.state == .running)
        #expect(plain.first { $0.id == "bash_2" }?.word == "stopped")
        // the hub lost bash_1 (a restart) and holds one the transcript lost to compaction
        let hub = [ShellInfo(id: "bash_1", command: "make watch", toolUseId: "t9", status: "running", startedAt: 30)]
        let merged = SessionPanel.shells(list, hub: hub)
        #expect(merged.first { $0.toolUseId == "t1" }?.state == .gone)
        #expect(merged.last?.command == "make watch")
        #expect(merged.last?.state == .running)
    }
}
