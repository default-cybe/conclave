import Foundation
import Testing
@testable import ConclaveKit

// What a 0.4.132 hub sends when a chat opens, built by hand from packages/core/src/types.ts at v0.4.132:
// every chat decodes, and a call core denied (meta.denied is "user", "rule", "hook" or "extension") reads denied.
struct OldHubShapesTests {
    @Test func aChatFromA0_4_132HubOpens() throws {
        let session = """
        {"id":"s1","accountId":"owner","title":"Fix the build","agent":"general","model":"cliproxy/a/model-1",
         "mode":"agent","permissionMode":"default","cwd":"/work/app","device":"local","status":"idle",
         "tags":[],"pinned":false,"archived":false,"createdAt":1,"updatedAt":2,
         "stats":{"messages":4,"inputTokens":10,"outputTokens":20,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":0,"apiValueUsd":0.1},
         "meta":{"workMs":5,"backgroundTasks":true,"seenAt":3},"chat":{"webSearch":true,"memory":true,"thinking":"high"},"projectId":"p1"}
        """
        #expect(try Wire.decoder().decode(Session.self, from: Data(session.utf8)).id == "s1")
        let messages = """
        [{"id":"m1","sessionId":"s1","seq":1,"role":"assistant","kind":"normal","createdAt":2,
          "usage":{"inputTokens":1,"outputTokens":2,"cacheReadTokens":0,"cacheWriteTokens":0,"cacheWrite1hTokens":0,"costUsd":0,"apiValueUsd":0},
          "content":[{"type":"tool_use","id":"b1","name":"Bash","input":{"command":"make","offset":"2"}}]},
         {"id":"m2","sessionId":"s1","seq":2,"role":"user","kind":"normal","createdAt":3,
          "content":[{"type":"tool_result","toolUseId":"b1","content":"Permission denied: rule Bash(rm *)","isError":true,"meta":{"durationMs":1,"denied":"rule"}},
                     {"type":"tool_result","toolUseId":"b2","content":"started","meta":{"shellId":"sh1","background":true,"readMark":{"path":"a","mtimeMs":1,"sha256":"x"}}}],
          "meta":{"trimmed":[{"index":0,"bytes":10}],"level":"info","auto":true}}]
        """
        let msgs = try Wire.decoder().decode([Message].self, from: Data(messages.utf8))
        let results = msgs[1].content.compactMap(\.toolResult)
        #expect(results.count == 2)
        #expect(ToolRowWords.status(results[0], running: false, waiting: false) == .denied)
        #expect(ToolRowWords.status(results[1], running: false, waiting: false) == .done)
        let todos = #"[{"content":"a","activeForm":"doing a","status":"in_progress"}]"#
        #expect(try Wire.decoder().decode([Todo].self, from: Data(todos.utf8)).count == 1)
    }
}
