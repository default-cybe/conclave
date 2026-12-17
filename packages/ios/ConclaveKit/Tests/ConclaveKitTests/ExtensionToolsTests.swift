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

// web extensions/Tools.tsx TestForm and CheckResult: the tool-rule tester, nothing executed
struct ToolCheckTests {
    @Test func inputAndResultWords() throws {
        #expect(ToolCheckWords.input(tool: "Bash", command: "  git status ", json: "") == .success(["command": .string("git status")]))
        #expect(ToolCheckWords.input(tool: "Bash", command: " ", json: "") == .failure(.init("Type a command to check, for example git push origin main.")))
        #expect(ToolCheckWords.input(tool: "Read", command: "", json: "") == .success([:]))
        #expect(ToolCheckWords.input(tool: "Read", command: "", json: #"{"file_path":"/etc/hosts"}"#) == .success(["file_path": .string("/etc/hosts")]))
        #expect((try? ToolCheckWords.input(tool: "Read", command: "", json: "[1]").get()) == nil)

        let r = try JSONDecoder().decode(ToolCheckResult.self, from: Data(#"{"decision":"ask","reason":"rule matched","rule":"Bash(git push:*)","ruleSource":"config","dangerous":false,"hooks":1}"#.utf8))
        #expect(ToolCheckWords.word(r) == "Asks first")
        #expect(r.dangerous == nil)
        let lines = ToolCheckWords.lines(r, tool: "Bash")
        #expect(lines.map(\.0) == ["Reason", "Rule", "Defined in", "Dangerous command guard", "Hooks"])
        #expect(lines[2].1 == "~/.conclave/config.json")
        #expect(lines[3].1 == "Did not fire.")
        #expect(lines[4].1.hasPrefix("1 PreToolUse hook would run first."))
        let d = try JSONDecoder().decode(ToolCheckResult.self, from: Data(#"{"decision":"ask","reason":"r","dangerous":"Deletes files.","hooks":0}"#.utf8))
        #expect(ToolCheckWords.lines(d, tool: "Bash").map(\.0) == ["Reason", "Rule", "Dangerous command guard", "Hooks"])
        #expect(ToolCheckWords.lines(d, tool: "Bash")[2].1.hasPrefix("Fired. Deletes files."))
    }

    // an Allowed for git status must not stay on screen once the command, agent, mode or folder changes
    @Test func aResultBelongsToItsCall() {
        let k = { (c: String, j: String, a: String, m: String, w: String?) in ToolCheckWords.key(tool: "Bash", command: c, json: j, agent: a, mode: m, cwd: w) }
        let allowed = k("git status", "", "", "default", "/p")
        #expect(k(" git status ", "", "", "default", "/p") == allowed)
        #expect(k("git status", "{\"x\":1}", "", "default", "/p") == allowed)
        #expect(k("git status && rm -rf /", "", "", "default", "/p") != allowed)
        #expect(k("git status", "", "security", "default", "/p") != allowed)
        #expect(k("git status", "", "", "bypass", "/p") != allowed)
        #expect(k("git status", "", "", "default", "/q") != allowed)
        #expect(k("git status", "", "", "default", nil) != allowed)
        #expect(ToolCheckWords.key(tool: "Read", command: "", json: "{}", agent: "", mode: "default", cwd: nil)
            != ToolCheckWords.key(tool: "Read", command: "", json: #"{"file_path":"/etc/shadow"}"#, agent: "", mode: "default", cwd: nil))
    }
}
