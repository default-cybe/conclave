import Foundation
import Testing
@testable import ConclaveKit

// The "/" menu (Android Start.slashMatches/commandOf) and the command routes (routes.ts).
struct SlashTests {
    private let hubList = [
        CommandDef(name: "clear", chat: true), CommandDef(name: "compact", argumentHint: "[instructions]", chat: true),
        CommandDef(name: "cost", chat: true), CommandDef(name: "init"), CommandDef(name: "export", chat: true),
        CommandDef(name: "review"), CommandDef(name: "deploy", source: "user"), CommandDef(name: "btw", source: "user"),
    ]

    @Test func builtinsWinAndChatModeTrims() {
        let code = Slash.items(chat: false, skills: [], commands: hubList, agent: nil)
        // the app's own built-ins; the hub's copies and a custom /btw do not show twice
        #expect(code.filter { $0.name == "btw" }.count == 1)
        #expect(code.filter { $0.section == .custom }.map(\.name) == ["deploy"])
        #expect(code.map(\.name).contains("init"))
        let chat = Slash.items(chat: true, skills: [], commands: hubList, agent: nil).map(\.name)
        #expect(!chat.contains("init") && !chat.contains("review"))
        #expect(chat.contains("compact") && chat.contains("deploy"))
    }

    @Test func skillsInEveryModeUnlessDisallowed() throws {
        let skills = try JSONDecoder().decode([SkillInfo].self, from: Data(#"[{"name":"pdf"},{"name":"deploy"},{"name":"ctf-web","description":"Web CTF"}]"#.utf8))
        for chat in [false, true] {
            let list = Slash.items(chat: chat, skills: skills, commands: hubList, agent: nil)
            #expect(list.filter { $0.section == .skills }.map(\.name) == ["ctf-web", "pdf"])
            // the custom /deploy wins over the skill of that name
            #expect(list.filter { $0.name == "deploy" }.map(\.section) == [.custom])
            // a bare "/" shows skills after the top commands
            #expect(Slash.menuList(list, query: "").contains { $0.name == "pdf" })
            // "/<skill> args" goes to the hub, which runs it through the Skill tool
            #expect(Slash.route("/pdf notes.pdf", files: 0, items: list) == .hub)
            #expect(Slash.menuList(list, query: "ctf").map(\.name) == ["ctf-web"])
        }
        let agents = try JSONDecoder().decode([AgentDef].self, from: Data(#"[{"name":"a","disallowedTools":["Skill"]},{"name":"b","tools":["Read"]}]"#.utf8))
        #expect(!Slash.items(chat: true, skills: skills, commands: hubList, agent: agents[0]).contains { $0.section == .skills })
        #expect(Slash.items(chat: true, skills: skills, commands: hubList, agent: agents[1]).contains { $0.section == .skills })
    }

    @Test func queryAndRoute() {
        let all = Slash.items(chat: false, skills: [], commands: hubList, agent: nil)
        #expect(Slash.query("/co") == "co")
        #expect(Slash.query("/compact now") == nil)
        #expect(Slash.query("hello") == nil)
        #expect(Slash.route(" /compact keep the plan ", files: 0, items: all) == .hub)
        #expect(Slash.route("/nope", files: 0, items: all) == .message)
        #expect(Slash.route("compact", files: 0, items: all) == .message)
        #expect(Slash.argument("/btw why is it slow? ") == "why is it slow?")
        #expect(Slash.argument("/btw") == "")
    }

    @Test func routes() async throws {
        let hub = MockHub()
        let c = hub.client()
        hub.enqueue(#"[{"name":"compact","description":"Summarize","argumentHint":"[instructions]","source":"builtin","chat":true,"body":""},{"name":"deploy","body":"x"}]"#)
        let list = try await c.commands()
        #expect(list.map(\.name) == ["compact", "deploy"])
        #expect(list[0].chat && list[1].source == "user" && !list[1].chat)
        #expect(hub.take()?.url.query == "builtins=1")

        hub.enqueue(#"{"ok":true,"output":"Compacted."}"#)
        #expect(try await c.runCommand("s1", line: "/compact").output == "Compacted.")
        let cmd = try #require(hub.take())
        #expect(cmd.path == "/api/sessions/s1/command")

        hub.enqueue(#"[{"id":"cp1","sessionId":"s1","seq":4,"commit":"abcdef1234","files":2,"createdAt":9}]"#)
        let cps = try await c.checkpoints("s1")
        #expect(cps.first?.files == 2 && cps.first?.commit == "abcdef1234")
        #expect(hub.take()?.path == "/api/sessions/s1/checkpoints")
        hub.enqueue(#"{"ok":true}"#)
        try await c.restoreCheckpoint("s1", checkpointId: "cp1")
        #expect(hub.take()?.path == "/api/sessions/s1/checkpoints/cp1/restore")

        hub.enqueue(#"{"answer":"Because of X."}"#)
        #expect(try await c.btw("s1", text: "why?").answer == "Because of X.")
        #expect(hub.take()?.path == "/api/sessions/s1/btw")
    }
}
