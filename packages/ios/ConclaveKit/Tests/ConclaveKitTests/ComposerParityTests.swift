import Foundation
import Testing
@testable import ConclaveKit

// web PlanChips headsUp/chipWords, slash.ts menuList, Composer @ files, pickers setup words, design-directions.
struct ComposerParityTests {
    private let utc = TimeZone(identifier: "UTC")!
    // 2026-01-01 10:00 UTC
    private let now: Int64 = 1_767_261_600_000
    private let hour: Int64 = 3_600_000

    private func status(used: Double) -> (AccountsStatus, [LimitState]) {
        var a = PlanAccount(id: "pa", label: "Neu", vendor: "anthropic", vendorName: "Claude", kind: "subscription")
        a.prefix = "neu-claude"
        a.models = [PlanModel(id: "claude-opus-5-5", vendor: "anthropic")]
        var b = PlanAccount(id: "pb", label: "Work", vendor: "anthropic", vendorName: "Claude", kind: "subscription")
        b.prefix = "work-claude"
        let w = LimitWindow(name: "5h", usedPercent: used, resetsAt: now + hour, windowMs: 5 * hour)
        return (AccountsStatus(accounts: [a, b]), [LimitState(provider: "cliproxy", account: "pa", windows: [w])])
    }

    @Test func nearLimitLineAndChip() {
        let (s, limits) = status(used: 92)
        let fams = ChatLimits.families(["cliproxy/neu-claude/claude-opus-5-5"], s)
        #expect(fams.count == 1)
        #expect(fams[0].uses.map(\.account.id) == ["pa", "pb"])
        let h = ChatLimits.headsUp(fams, limits, now: now, zone: utc)
        #expect(h?.text == "neu-claude's 5-hour limit is 92% used, resets 11:00 (in 1h). Then calls go to work-claude.")
        #expect(h?.key == "pa:5h:\(now + hour)")
        let t = ChatLimits.tightest(fams[0], limits)
        #expect(t.map { ChatLimits.chipWords($0, now: now, zone: utc) } == "neu-claude · 5h 92% · 11:00")
    }

    @Test func calmPlanHasNoLineAndAShortChip() {
        let (s, limits) = status(used: 50)
        let fams = ChatLimits.families(["cliproxy/neu-claude/claude-opus-5-5"], s)
        #expect(ChatLimits.headsUp(fams, limits, now: now, zone: utc) == nil)
        #expect(ChatLimits.tightest(fams[0], limits).map { ChatLimits.chipWords($0, now: now, zone: utc) } == "neu-claude · 5h 50%")
        // no windows known: no chip, never a fake 0%
        #expect(ChatLimits.tightest(fams[0], []) == nil)
        #expect(ChatLimits.durationShort(90 * 60_000) == "1h 30m")
    }

    @Test func slashMenuSectionsAndMoreRow() {
        let items = Slash.items(chat: false, skills: [], commands: [], agent: nil)
        let bare = Slash.menuList(items, query: "")
        #expect(bare.prefix(9).map(\.name) == ["btw", "clear", "compact", "context", "help", "mcp", "model", "permissions", "resume"])
        let more = bare[9]
        #expect(more.more == 20)
        #expect(more.description == "/agents, /hooks, /skills, /memory")
        #expect(Slash.pickAction(more) == .more)
        #expect(Slash.menuList(items, query: "", all: true).count == 29)
        #expect(Slash.filter(items, "agent").first?.name == "agents")
        #expect(Slash.pickAction(Slash.find(items, "help")!) == .sheet)
        #expect(Slash.pickAction(Slash.find(items, "btw")!) == .fill)
        #expect(Slash.pickAction(Slash.find(items, "clear")!) == .run)
        #expect(Slash.find(items, "agent")?.name == "agents")
        // a chat lists its own small set
        #expect(Slash.items(chat: true, skills: [], commands: [], agent: nil, isChat: true).map(\.name) == Slash.chatCommandNames)
    }

    @Test func atFileMentions() {
        #expect(Slash.atQuery("see @src/au") == "src/au")
        #expect(Slash.atQuery("@") == "")
        #expect(Slash.atQuery("mail a@b") == nil)
        #expect(Slash.atQuery("@x y") == nil)
        let b = Slash.browseFor(cwd: "/w/", query: "src/au")
        #expect(b.dir == "/w/src" && b.needle == "au")
        let home = Slash.browseFor(cwd: "", query: "a")
        #expect(home.dir == "~" && home.needle == "a")
        let list = [FileEntry(name: "zed.ts", path: "/w/zed.ts"), FileEntry(name: "src", path: "/w/src", type: "dir"), FileEntry(name: "app.ts", path: "/w/app.ts")]
        #expect(Slash.fileMatches(list, needle: "").map(\.name) == ["src", "app.ts", "zed.ts"])
        #expect(Slash.insertFile("see @sr", list[1], cwd: "/w") == "see @src/")
        #expect(Slash.insertFile("see @ap", list[2], cwd: "/w") == "see @app.ts ")
        #expect(Slash.insertFile("@x", FileEntry(name: "x", path: "/etc/x"), cwd: "/w") == "@/etc/x ")
    }

    @Test func modeSetupWordsAndPatch() {
        #expect(SessionModes.setupWords(.jury, nil) == "4 jurors")
        #expect(SessionModes.setupWords(.loop, nil) == "Until bun test max 8")
        #expect(SessionModes.setupWords(.loop, ["loop": ["untilText": "ok", "maxIterations": 4]]) == "Until output has “ok” max 4")
        #expect(SessionModes.setupWords(.debate, nil)?.hasSuffix(", 2 rounds") == true)
        #expect(SessionModes.setupWords(.agent, nil) == nil)
        // saving one mode keeps the others
        let p = SessionModes.setupPatch(.loop, ["maxIterations": 16], ["jury": ["anonymize": true]]).json
        #expect(p["modeConfig"]?.object?["jury"] != nil)
        #expect(p["modeConfig"]?.object?["loop"]?.object?["maxIterations"] == 16)
    }

    @Test func designDirection() {
        #expect(DesignDirections.patch(nil, url: nil, image: nil) == .object(["design": .null]))
        #expect(DesignDirections.patch("reference", url: "https://a.b", image: .null) == .object(["design": .object(["direction": "reference", "url": "https://a.b", "image": .null])]))
        let meta: JSONObject = ["design": ["direction": "minimal"]]
        #expect(DesignDirections.read(meta)?.direction == "minimal")
        #expect(DesignDirections.plusDetail(meta) == "Set for this session")
        #expect(DesignDirections.plusDetail(nil) == "How UI changes should look")
        #expect(DesignDirections.savedWords("minimal") == "Design direction: Minimal. The agent reads it on its next turn.")
        #expect(DesignDirections.savedWords(nil) == "Design direction cleared.")
    }
}
