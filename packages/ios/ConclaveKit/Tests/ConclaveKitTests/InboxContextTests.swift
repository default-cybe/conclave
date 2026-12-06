import Foundation
import Testing
@testable import ConclaveKit

// web home/SessionContext.tsx: the last words, then the tool calls after them.
struct InboxContextTests {
    @Test func lastWordsAndTools() throws {
        let list = try Wire.decoder().decode([Message].self, from: Data(#"""
        [{"id":"a","role":"assistant","content":[{"type":"text","text":"Old words"}],"createdAt":1},
         {"id":"b","role":"assistant","content":[{"type":"text","text":"## Plan\nRun the **tests** first."},{"type":"tool_use","id":"t1","name":"Grep","input":{"pattern":"auth"}},{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"bun test"}},{"type":"tool_use","id":"t3","name":"mcp__gh__x","input":{}}],"createdAt":2},
         {"id":"c","role":"user","content":[{"type":"tool_result","toolUseId":"t1","content":"a\nb\nc"},{"type":"tool_result","toolUseId":"t3","content":"x","isError":true}],"createdAt":3}]
        """#.utf8))
        let c = try #require(InboxContext.of(list, pending: "t2"))
        #expect(c.said?.id == "b" && c.saidText == "Plan\nRun the tests first.")
        #expect(c.tools.map(\.verb) == ["Search", "Bash", "MCP"])
        #expect(c.tools.map(\.result) == ["3 lines", "waiting on you", "failed"])
        #expect(c.tools[1].target == "bun test" && c.tools[1].tone == "warn" && c.hidden == 0)
        #expect(InboxContext.of([], pending: nil) == nil)
    }
}
