import Testing
@testable import ConclaveKit

// web lib/palette.ts, lib/text.ts fuzzy and CommandPalette.tsx's filtered list.
struct PaletteTests {
    let items: [Palette.Item] = [
        .init(id: "chat:new", group: .actions, label: "New chat", top: true),
        .init(id: "theme", group: .actions, label: "Switch to dark theme", top: true),
        .init(id: "c:1", group: .chats, label: "Trip to Lisbon", top: true),
        .init(id: "s:2", group: .sessions, label: "Fix login redirect", top: true),
        .init(id: "go:settings", group: .pages, label: "Settings", text: "Settings page preferences"),
        .init(id: "mem:1", group: .memory, label: "The owner uses pnpm"),
    ]

    @Test func fuzzyAndWords() {
        #expect(Palette.fuzzy("set", "Settings") > Palette.fuzzy("set", "Reset it"))
        #expect(Palette.fuzzy("xyz", "Settings") == -1)
        #expect(Palette.fuzzy("stg", "Settings") > 0)
        // words in any order
        #expect(Palette.fuzzyWords("theme dark", "Switch to dark theme") > 0)
    }

    @Test func prefixesLimitTheGroups() {
        #expect(Palette.parse("> new").prefix == ">" && Palette.parse("> new").query == "new")
        #expect(Palette.shown(items, ">", recent: []).map(\.group) == [.actions])
        #expect(Palette.shown(items, "@", recent: []).map(\.group) == [.chats, .sessions])
        #expect(Palette.shown(items, "#pnpm", recent: []).first?.items.first?.id == "mem:1")
    }

    @Test func emptyShowsRecentThenActions() {
        let g = Palette.shown(items, "", recent: ["theme"])
        #expect(g.map(\.group) == [.recent, .actions])
        #expect(g[0].items.map(\.id) == ["theme", "c:1", "s:2"])
        #expect(g[1].items.map(\.id) == ["chat:new"])
    }

    @Test func bestGroupFirstAndRecentLifts() {
        #expect(Palette.shown(items, "settings", recent: []).first?.group == .pages)
        let a = Palette.Item(id: "a", group: .actions, label: "Open inbox")
        let b = Palette.Item(id: "b", group: .actions, label: "Open inbox now")
        #expect(Palette.rank([a, b], "inbox", recent: ["b"]).first?.id == "b")
        #expect(Palette.pushRecent(["a", "b"], "b") == ["b", "a"])
    }

    // a member never finds Shares, Friends or Remote access, not even under Recent
    @Test func memberSearchLeavesOutOwnerPages() {
        let owner = Palette.pages(member: false, meetings: true).map(\.page)
        #expect(Set(["friends", "shares", "remote"]).isSubset(of: Set(owner)))
        let member = Palette.pages(member: true, meetings: true)
        #expect(member.allSatisfy { !Palette.ownerPages.contains($0.page) })
        #expect(!Palette.pages(member: false, meetings: false).contains { $0.page == "meetings" })
        let items = member.map { Palette.Item(id: "go:" + $0.page, group: .pages, label: $0.label) }
        let shown = Palette.shown(items, "", recent: ["go:shares", "go:usage"]).flatMap(\.items).map(\.id)
        #expect(shown == ["go:usage"])
    }

    // web CommandPalette: quota and account order find Accounts and Usage fallback, for members too; Extensions has the tool tester
    @Test func accountsAndUsageFallbackAreSearchable() {
        for member in [false, true] {
            let pages = Palette.pages(member: member, meetings: true)
            let items = pages.map { Palette.Item(id: "go:" + $0.page, group: .pages, label: $0.label, text: "\($0.label) page \($0.words)") }
            #expect(Palette.rank(items, "quota", recent: []).contains { $0.id == "go:limitfallback" })
            #expect(Palette.rank(items, "priority", recent: []).contains { $0.id == "go:accounts" })
        }
        #expect(Palette.extensionActions.contains { $0.tab == "tools" && $0.label == "Test a tool call against the permission rules" })
    }

    // Run a routine now, Run a workflow and the switches open a list; a sub list is ranked whole, no Recent
    @Test func subListsOpenInPlace() {
        #expect(Palette.subLists["run"] == "routine" && Palette.subLists["workflow"] == "workflow")
        #expect(["model", "agent", "mode"].allSatisfy { Palette.subLists[$0] == $0 })
        let rows = [Palette.Item(id: "routine:a", group: .runRoutine, label: "Morning brief"), Palette.Item(id: "routine:b", group: .runRoutine, label: "Night reminder")]
        #expect(Palette.shown(rows, "", recent: ["routine:b"], sub: true).flatMap(\.items).map(\.id) == ["routine:a", "routine:b"])
        #expect(Palette.shown(rows, "night", recent: [], sub: true).map(\.group) == [.runRoutine])
        #expect(Palette.shown(rows, "night", recent: [], sub: true).first?.items.map(\.id) == ["routine:b"])
        // the owner's extension actions open a tab the iPad has
        #expect(Palette.extensionActions.allSatisfy { t in extensionTabs.contains(t.tab) })
    }

    // Switch agent for this session sends the agent; an empty patch sends nothing
    @Test func agentPatchSendsTheAgent() {
        var p = SessionPatch()
        #expect(p.json["agent"] == nil)
        p.agent = "security"
        #expect(p.json["agent"] == .string("security"))
    }

    private let extensionTabs: Set<String> = ["overview", "discover", "skills", "commands", "hooks", "plugins", "mcp", "tools", "sources"]

    // the sidebar's Inbox count: alerts, offers and what friends sent count, a note each
    @Test func inboxCountsEverythingWaiting() {
        let notes = FriendInboxRow(id: "note:f", kind: .note, target: "f", name: "Maya", line: "2 new notes", count: 2, at: 1)
        let req = FriendInboxRow(id: "request:g", kind: .request, target: "g", name: "Sam", line: "Wants to be friends", count: 1, at: 2, answers: true)
        #expect(InboxFilter.waiting(approvals: 1, questions: 1, alerts: 1, offers: 1, friends: [notes, req]) == 7)
        #expect(InboxFilter.allCases.contains(.friends))
        #expect(InboxFilter.friends.shows(.friends) && InboxFilter.all.shows(.friends) && !InboxFilter.alerts.shows(.friends))
    }
}
