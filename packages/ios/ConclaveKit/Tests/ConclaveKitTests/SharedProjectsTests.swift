import Foundation
import Testing
@testable import ConclaveKit

// web lib/sharedProjects.ts: list order, words, repo parsing; the project and add-by-address payloads.
struct SharedProjectsTests {
    @Test func orderWordsAndLines() throws {
        let json = #"[{"id":"a","name":"Old","role":"member","state":"ended","owner":{"name":"Maya"},"updatedAt":9},{"id":"b","name":"Mine","role":"owner","state":"active","owner":{"name":"Kai","you":true},"members":[{"fingerprint":"me","name":"Kai","role":"owner","you":true},{"fingerprint":"s","name":"Sam","friendId":"f2"},{"fingerprint":"r","name":"Ria","state":"invited"}],"updatedAt":5},{"id":"c","name":"Invite","state":"invited","owner":{"name":"Jon"},"updatedAt":1},{"id":"d","name":"New","state":"active","unread":3,"owner":{"name":"Jon"},"updatedAt":2}]"#
        let list = try JSONDecoder().decode([SharedProject].self, from: Data(json.utf8))
        #expect(SharedProjectWords.ordered(list).map(\.id) == ["c", "d", "b", "a"])
        #expect(SharedProjectWords.word(list[3]).0 == "3 new")
        #expect(SharedProjectWords.word(list[1]).0 == "Yours")
        #expect(SharedProjectWords.word(list[0]).0 == "Ended")
        #expect(SharedProjectWords.closed(list[0]))
        #expect(SharedProjectWords.ownerLine(list[1]) == "You own it. With Sam, 1 invite waiting.")
        #expect(SharedProjectWords.ownerLine(list[3]) == "Jon owns it.")
        #expect(SharedProjectWords.memberLine(list[1].members[2]) == "Member, invited, through the owner")
        #expect(SharedProjectWords.names(["A", "B", "C"]) == "A, B and C")
    }

    @Test func repoAndItems() throws {
        #expect(SharedProjectWords.repo("https://github.com/default-cybe/conclave.git") == "default-cybe/conclave")
        #expect(SharedProjectWords.repo("git@github.com:a/b") == "a/b")
        #expect(SharedProjectWords.repo("gitlab.com/a/b") == nil)
        #expect(SharedProjectWords.repo("a/b/c") == nil)
        let p = try JSONDecoder().decode(SharedProject.self, from: Data(#"{"id":"x","name":"X","items":[{"id":"1","kind":"note","text":"old","updatedAt":1},{"id":"2","kind":"note","text":"new","version":3,"authorName":"Sam","updatedAt":5},{"id":"3","kind":"note","deleted":true,"updatedAt":9},{"id":"4","kind":"chat","chat":{"shareId":"s","kind":"session","summary":{"messages":4},"receivedId":"r"},"updatedAt":2}]}"#.utf8))
        #expect(SharedProjectWords.items(p, "note").map(\.id) == ["2", "1"])
        #expect(SharedProjectWords.byLine(p.items[1]) == "From Sam's hub, version 3")
        #expect(p.items[3].chat?.messages == 4)
        #expect(SharedProjectWords.secrets(2) == "2 secrets were taken out before they left your hub.")
        let r = try JSONDecoder().decode(AddFriendResult.self, from: Data(#"{"sent":false,"reason":"Their hub does not take requests by address.","invite":{"link":"https://h/f#x","expiresAt":1},"mailto":"mailto:a@b"}"#.utf8))
        #expect(!r.sent && r.inviteLink == "https://h/f#x" && r.mailto == "mailto:a@b")
    }
}
