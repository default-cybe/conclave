import Foundation
import Testing
@testable import ConclaveKit

// Port of the Kotlin client's WorkTest (web test/tool-groups.test.tsx): a turn's work grouped.
struct WorkTests {
    private func msgs(_ json: String) throws -> [Message] { try Wire.decoder().decode([Message].self, from: Data(json.utf8)) }

    @Test func aStretchAcrossMessagesIsOneGroupAndTextSplitsIt() throws {
        let m = try msgs(#"""
        [{"id":"a1","role":"assistant","content":[{"type":"thinking","thinking":"plan","durationMs":15000},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"git log"}}]},
         {"id":"u1","role":"user","content":[{"type":"tool_result","toolUseId":"t1","content":"ok"}]},
         {"id":"a2","role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Read","input":{"file_path":"/w/a.ts"}},{"type":"tool_use","id":"t3","name":"Read","input":{"file_path":"/w/a.ts"}},{"type":"text","text":"Done."},{"type":"tool_use","id":"t4","name":"Bash","input":{"command":"ls"}},{"type":"tool_use","id":"t5","name":"Task","input":{"description":"x"}}]}]
        """#)
        let l = Work.layout(m)
        guard case .group(let steps)? = l["a1"]?.first else { Issue.record("no group"); return }
        #expect(steps.count == 4)
        #expect(Work.summary(steps) == "Thought for 15s, ran 1 command, read 1 file")
        // a2: the text, the lone Bash call, then the Task that stands alone
        #expect(l["a2"]?.count == 3)
        #expect(l["u1"] == nil)
        #expect(Work.summary([.call(steps.compactMap { if case .call(let u) = $0 { u } else { nil } }[0])]) == "Ran 1 command")
        #expect(Work.standsAlone("mcp__conclave__Workflow") && !Work.standsAlone("Bash"))
    }
}
