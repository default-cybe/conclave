import Foundation
import Testing
@testable import ConclaveKit

// web units.ts greeting, people.ts greetingName, incognito.tsx toggleIncognito, NewChatSheet.tsx create
struct NewChatTests {
    @Test func greetingByHourAndName() {
        #expect(NewChat.greeting("Kai", hour: 9) == "Good morning, Kai.")
        #expect(NewChat.greeting(" ", hour: 13) == "Good afternoon.")
        #expect(NewChat.greeting(nil, hour: 3) == "Good evening.")
        #expect(NewChat.needWords(0) == nil)
        #expect(NewChat.needWords(1) == "1 needs you")
        #expect(NewChat.needWords(2) == "2 need you")
        var me = Me(name: "sam", role: "member")
        me.displayName = "Sam Lee"
        #expect(NewChat.name(me, uiName: "Kai") == "Sam Lee")
        #expect(NewChat.name(Me(name: "owner"), uiName: " Kai ") == "Kai")
    }

    @Test func incognitoStartsMemoryAtUseOnly() throws {
        var f = NewChat.Form()
        f.toggleIncognito()
        #expect(f.incognito && f.memory == .use)
        let i = f.input
        #expect(i.incognito == true && i.chat?.memory == true && i.chat?.memorySave == false)
        f.toggleIncognito()
        #expect(!f.incognito && f.memory == .save && f.input.chat == nil && f.input.incognito == nil)
    }

    @Test func juryAndLoopSendTheirSettings() throws {
        var f = NewChat.Form()
        f.mode = .jury
        f.judge = "openai/gpt-5.5"
        f.prompt = "  Which is right?  "
        let i = f.input
        #expect(i.agent == nil && i.permissionMode == nil && i.prompt == "Which is right?")
        let jury = i.modeConfig?["jury"]
        #expect(jury?["judge"]?.string == "openai/gpt-5.5")
        #expect(jury?["jurors"] == .array(NewChat.defaultJurors.map { .string($0) }))
        let body = String(decoding: try JSONEncoder().encode(i), as: UTF8.self)
        #expect(body.contains("\"modeConfig\""))
        f.mode = .loop
        f.untilCommand = ""
        #expect(f.input.modeConfig?["loop"]?["untilCommand"] == nil)
        #expect(f.input.permissionMode == .default && f.input.agent == "assistant")
        f.mode = .chat
        #expect(f.input.permissionMode == nil && f.input.modeConfig == nil)
    }
}
