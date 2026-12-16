import Foundation
import Testing
@testable import ConclaveKit

// The Next look on iOS: the owner-only gate from /api/me, its prefs, chat folders and the Assistant's one chat.
struct NextTests {
    @Test func onlyTheOwnerTheHubOpenedItForGetsNext() throws {
        let owner = try decode(#"{"id":"owner","role":"owner","next":true,"preferences":{"next":{"look":"next","theme":"lichen","adaptive":true,"pet":"quiet"}}}"#, as: Me.self)
        #expect(Me.nextAllowed(owner))
        let p = try #require(owner.preferences.next)
        #expect(p.on && p.theme == "lichen" && p.adaptive && p.pet == "quiet")
        // no flag: Classic, even for the owner
        #expect(!Me.nextAllowed(try decode(#"{"id":"owner","role":"owner"}"#, as: Me.self)))
        // a member never, whatever the hub sends
        #expect(!Me.nextAllowed(try decode(#"{"id":"u2","role":"member","next":true}"#, as: Me.self)))
        #expect(!Me.nextAllowed(nil))
        // an unknown palette or look falls back instead of failing the whole /api/me
        let odd = try decode(#"{"role":"owner","next":true,"preferences":{"defaultModel":"x","next":{"look":"wild","theme":"neon"}}}"#, as: Me.self)
        #expect(odd.preferences.defaultModel == "x")
        #expect(odd.preferences.next == NextPrefs())
        // the owner's two picks and Dusk decode as themselves
        for t in ["magenta", "black", "dusk"] {
            let me = try decode(#"{"role":"owner","next":true,"preferences":{"next":{"look":"next","theme":"\#(t)"}}}"#, as: Me.self)
            #expect(me.preferences.next?.theme == t)
        }
    }

    @Test func savingPrefsSendsOnlyWhatThisAppChanges() {
        let p = NextPrefs(look: "next", theme: "cyanotype", adaptive: true)
        #expect(p.patch == ["next": .object(["look": .string("next"), "theme": .string("cyanotype"), "adaptive": .bool(true)])])
    }

    @Test func foldersHoldChatsOnceAndMoveThem() throws {
        let list = try decode(#"[{"id":"a","name":"Work","color":"blue","position":0,"sessions":["s1","s2"]},{"id":"b","name":"Home","position":1,"sessions":[]}]"#, as: [ChatFolder].self)
        #expect(ChatFolders.filed(list) == ["s1", "s2"])
        #expect(ChatFolders.folderOf(list, "s2")?.id == "a")
        let moved = ChatFolders.moved(list, "s2", to: "b")
        #expect(moved[0].sessions == ["s1"] && moved[1].sessions == ["s2"])
        #expect(ChatFolders.moved(moved, "s2", to: nil).allSatisfy { !$0.sessions.contains("s2") })
        #expect(ChatFolders.shifted(["a", "b", "c"], "c", by: -1) == ["a", "c", "b"])
        #expect(ChatFolders.shifted(["a", "b", "c"], "a", by: -5) == ["a", "b", "c"])
    }

    @Test func folderRoutesAndTheAssistantHome() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"id":"f1","name":"Work","position":0,"sessions":[]}"#, status: 201)
        _ = try await hub.client().createChatFolder(name: "Work", color: "teal")
        var r = try #require(hub.take())
        #expect(r.method == "POST" && r.path == "/api/chat-folders" && r.json == ["name": "Work", "color": "teal"])

        hub.enqueue(#"[{"id":"f1","name":"Work","sessions":["s1"]}]"#)
        let after = try await hub.client().fileChat("s1", folderId: "f1")
        r = try #require(hub.take())
        #expect(r.method == "PUT" && r.path == "/api/chat-folders/items/s1" && r.json == ["folderId": "f1"])
        #expect(after.first?.sessions == ["s1"])

        hub.enqueue(#"[]"#)
        _ = try await hub.client().fileChat("s1", folderId: nil)
        #expect(try #require(hub.take()).json == ["folderId": nil])

        hub.enqueue(#"[]"#)
        _ = try await hub.client().reorderChatFolders(["f2", "f1"])
        r = try #require(hub.take())
        #expect(r.method == "PUT" && r.path == "/api/chat-folders/order" && r.json == ["ids": ["f2", "f1"]])

        hub.enqueue(#"{"ok":true}"#)
        try await hub.client().deleteChatFolder("f1")
        r = try #require(hub.take())
        #expect(r.method == "DELETE" && r.path == "/api/chat-folders/f1")

        hub.enqueue(#"{"id":"home","title":"Assistant","status":"idle","model":"","cwd":"~","device":"local","agent":"assistant","createdAt":1,"updatedAt":1}"#)
        let home = try await hub.client().assistantHome()
        #expect(home.id == "home")
        #expect(try #require(hub.take()).path == "/api/assistant/home")
    }
}
