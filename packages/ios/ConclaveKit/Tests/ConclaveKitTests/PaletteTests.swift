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
}
