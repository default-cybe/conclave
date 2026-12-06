import Foundation
import Testing
@testable import ConclaveKit

// Port of the Kotlin client's Diffs cases: the hub's diff first, else one from the call's input.
struct DiffsTests {
    @Test func hubDiffWinsAndInputBuildsTheRest() throws {
        let edit = ToolUseBlock(id: "t1", name: "Edit", input: ["old_string": "a\nb", "new_string": "c"])
        #expect(Diffs.forTool(edit, nil)?.map(\.text) == ["-a", "-b", "+c"])
        let hub = ToolResultBlock(toolUseId: "t1", meta: ["diff": "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+c\n ctx\n"])
        #expect(Diffs.forTool(edit, hub)?.map(\.kind) == [.meta, .meta, .hunk, .del, .add, .context])
        let multi = ToolUseBlock(id: "t2", name: "MultiEdit", input: ["edits": [["old_string": "", "new_string": "x"]]])
        #expect(Diffs.forTool(multi, nil)?.map(\.text) == ["@@ edit 1 @@", "+x"])
        #expect(Diffs.forTool(ToolUseBlock(id: "t3", name: "Bash", input: ["command": "ls"]), nil) == nil)
        #expect(Diffs.isEditTool("Write") && !Diffs.isEditTool("Read"))
    }
}
