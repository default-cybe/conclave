import Foundation
import Testing
@testable import ConclaveKit

// web features/chat/shared.tsx: the people list, the sidebar lines and the sender's name
struct SharedChatsTests {
    @Test func peopleLinesAndWhoIsShown() throws {
        let rows = try JSONDecoder().decode([ChatParticipant].self, from: Data(#"""
        [{"accountId":"maya","name":"Maya","access":"participant","state":"active","history":"all","seatId":"seat1","addedAt":1},
         {"accountId":"jon","name":"Jon","access":"viewer","state":"invited","history":"joined","addedAt":2},
         {"accountId":"old","name":"Old","state":"left"}]
        """#.utf8))
        #expect(SharedChats.shown(rows).map(\.accountId) == ["maya", "jon"])
        #expect(SharedChats.line(rows[0]) == "Participant, sees earlier messages")
        #expect(SharedChats.line(rows[1]) == "Invited as Viewer, not joined yet")
        #expect(SharedChats.mine(rows, meId: "maya")?.seatId == "seat1")
        #expect(SharedChats.mine(rows, meId: "jon") == nil)
    }

    @Test func cardsAndSender() {
        let c = ChatInviteCard(chatId: "c1", title: "Trip", owner: "Maya", access: "viewer", history: "all")
        #expect(SharedChats.cardLine(c) == "Maya's chat, Viewer")
        #expect(SharedChats.inviteLine(c) == "Maya invited you as a Viewer, with earlier messages")
        var m = Message(id: "m1", role: .user)
        #expect(SharedChats.senderName(m, meId: "kai", owner: "Maya") == nil)
        m.sender = "account:kai"
        #expect(SharedChats.senderName(m, meId: "kai", owner: "Maya") == nil)
        m.sender = "account:owner2"
        #expect(SharedChats.senderName(m, meId: "kai", owner: "Maya") == "Maya")
        m.author = "Jon"
        #expect(SharedChats.senderName(m, meId: "kai", owner: "Maya") == "Jon")
        var seat = Session(id: "seat1")
        seat.meta = ["seat": .object(["chatId": .string("c1")])]
        #expect(SharedChats.seatChat(seat) == "c1")
    }

    // web chat/Security.tsx LaneChip and GrantChip
    @Test func lanesAndGrants() {
        let meta: JSONObject = ["lane": .object(["lane": .string("re"), "detected": .array([.string("re"), .string("exploit"), .string("bogus")])])]
        let l = Lanes.of(meta)
        #expect(l?.lane == "re")
        #expect(l?.detected == ["re", "exploit"])
        #expect(Lanes.order(detected: ["re", "exploit"]) == ["re", "exploit", "ctf", "variant", "source", "web"])
        #expect(Lanes.chipText(lane: "re", detected: ["re", "exploit"]) == "RE · also exploit")
        #expect(Lanes.of(["lane": .object(["lane": .string("nope")])]) == nil)
        let line = Lanes.routing("ctf", sameModel: false, sessionModel: "x/m", roles: ["sec-recon": "x/r"], agents: ["sec-exploiter": "x/e"])
        #expect(line.hasPrefix("recon "))
        #expect(line.components(separatedBy: " · ").count == 4)
        #expect(Lanes.routing("ctf", sameModel: true, sessionModel: "x/m", roles: [:], agents: [:]).hasPrefix("all roles: "))
        let g = ScopeGrant(id: "g", hosts: ["a.example"], requestBudget: 500, used: 37, expiresAt: 100)
        #expect(g.live(now: 99))
        #expect(!g.live(now: 100))
        #expect(g.chipText == "a.example 37/500")
        #expect(!ScopeGrant(id: "g", hosts: [], requestBudget: 5, used: 5, expiresAt: 100).live(now: 1))
    }
}
