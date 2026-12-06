import Foundation
import Testing
@testable import ConclaveKit

// web extensions/Overview.tsx mergeConflicts and problemRow; hooks import merge
struct ExtensionToolsTests {
    @Test func problemsMergeConflictsAndSort() {
        let rows = ExtensionOverviewWords.rows([
            ExtensionProblem(kind: "conflict", name: "review", message: "skill defined in claude user is shadowed by user"),
            ExtensionProblem(kind: "event", event: "Stop", message: "No Stop hook fired in a week."),
            ExtensionProblem(kind: "conflict", name: "review", message: "skill defined in opencode user is shadowed by user"),
            ExtensionProblem(kind: "mcp", name: "notion", message: "401 from the server"),
        ])
        #expect(rows.map(\.state) == ["failed", "not fired", "shadowed"])
        #expect(rows[0].meta == "401 from the server.")
        #expect(rows[2].title == "review is defined three times")
        #expect(rows[2].meta == "Skill. In use: the user copy. Shadowed: the Claude Code user copy and the OpenCode user copy.")
    }

    @Test func loadedCountsAndHookMerge() throws {
        let ov = try JSONDecoder().decode(ExtensionsOverview.self, from: Data(#"{"counts":{"tools":20,"mcpTools":5,"skills":0,"plugins":{"installed":2,"enabled":1},"mcpServers":{"enabled":0,"connected":0}},"clis":{"codex":"0.9","gemini":null}}"#.utf8))
        let rows = ExtensionOverviewWords.loaded(ov.counts!)
        #expect(rows[0].1 == "15 built in, 5 from MCP servers")
        #expect(rows[1].1 == "None yet")
        #expect(rows[4].1 == "1 of 2 on")
        #expect(ov.clis?["gemini"] == .some(nil))
        let a: JSONObject = ["Stop": .array([.object(["hooks": .array([.object(["type": .string("command")])])])])]
        let b: JSONObject = ["Stop": .array([.object(["hooks": .array([.object(["type": .string("prompt")])])])]), "PreToolUse": .array([.object(["hooks": .array([.null, .null])])])]
        let m = HookEdit.merge(a, b)
        #expect(m["Stop"]?.array?.count == 2)
        #expect(HookEdit.count(m) == 4)
    }
}
