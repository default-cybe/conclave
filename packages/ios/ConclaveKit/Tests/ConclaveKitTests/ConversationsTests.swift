import Foundation
import Testing
@testable import ConclaveKit

// web features/chat/SessionList.tsx groups: Recent puts the state groups first, then Pinned, Today,
// This week, Earlier; Archived and Pinned only filter; Agent and Task group; Imported sits last.

private let utc = TimeZone(identifier: "UTC")!

private func at(_ day: Int, _ h: Int) -> Int64 {
    var c = DateComponents(year: 2026, month: 10, day: day, hour: h)
    c.timeZone = utc
    return Int64(Calendar(identifier: .gregorian).date(from: c)!.timeIntervalSince1970 * 1000)
}

private let now = at(22, 18)

private func s(_ id: String, _ updated: Int64, status: SessionStatus = .idle, chat: Bool = true) -> Session {
    var x = Session(id: id, title: id, status: status, kind: chat ? .chat : nil, updatedAt: updated)
    if !chat { x.agent = "coder"; x.cwd = "/w/\(id)" }
    return x
}

struct ConversationsTests {
    @Test func recentPutsStateGroupsFirstThenPinnedAndTime() {
        var pin = s("pin", at(10, 1))
        pin.pinned = true
        var arch = s("arch", at(22, 9))
        arch.archived = true
        let list = [s("today", at(22, 10)), s("run", at(1, 1), status: .running, chat: false), s("ask", at(2, 1), status: .waitingApproval, chat: false),
                    s("week", at(18, 1)), s("old", at(1, 2)), pin, arch]
        let g = Conversations.groups(list, by: .recent, now: now, zone: utc)
        #expect(g.map(\.key) == ["waiting", "running", "pinned", "today", "week", "earlier"])
        #expect(g[0].warn && g[0].title == "Waiting on you")
        #expect(!g[3].counted && g[0].counted)
        // Archived: only the archive, no state or pinned groups
        #expect(Conversations.groups(list, by: .recent, archived: true, now: now, zone: utc).flatMap { $0.items.map(\.id) } == ["arch"])
        #expect(Conversations.groups(list, by: .recent, pinnedOnly: true, now: now, zone: utc).flatMap { $0.items.map(\.id) } == ["pin"])
    }

    @Test func agentTaskAndProjectGroupsAndTheFilter() {
        var t = s("t", at(22, 5), chat: false)
        t.taskId = "k1"
        let list = [s("c", at(22, 6)), t, s("x", at(22, 4), chat: false)]
        #expect(Conversations.groups(list, by: .agent).map(\.title) == ["chat", "coder"])
        #expect(Conversations.groups(list, by: .task, tasks: ["k1": "Ship it"]).map(\.title) == ["No task", "Ship it"])
        // by project the chats go last under Chats
        #expect(Conversations.groups(list, by: .project).map(\.title) == ["t", "x", "Chats"])
        #expect(Conversations.groups(list, by: .agent, query: "coder x").flatMap { $0.items.map(\.id) } == ["x"])
    }

    @Test func verdictIsAShortPhrase() {
        var j = s("j", 1)
        j.mode = .jury
        j.meta = ["verdict": "**Use Caddy.** It renews certificates by itself."]
        #expect(Conversations.verdict(j) == "Caddy")
        j.meta = ["verdict": "Go with nginx. Simpler."]
        #expect(Conversations.verdict(j) == "nginx")
        j.mode = .chat
        #expect(Conversations.verdict(j) == nil)
    }
}
