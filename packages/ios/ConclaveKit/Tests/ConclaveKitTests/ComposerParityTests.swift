import Foundation
import Testing
@testable import ConclaveKit

@MainActor private final class SentLog { var sent: [Bool] = [] }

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

    @Test func nextUsageLineTightestPlan() {
        let (s, limits) = status(used: 62)
        let fams = ChatLimits.families(["cliproxy/neu-claude/claude-opus-5-5"], s)
        let line = ChatLimits.usageLine(fams, limits, now: now, zone: utc)
        #expect(line?.text == "Claude 38% left · resets 11:00")
        #expect(line?.more == 0)
        #expect(ChatLimits.usageLine(fams, [], now: now, zone: utc) == nil)
        let (_, out) = status(used: 100)
        #expect(ChatLimits.usageLine(fams, out, now: now, zone: utc)?.text == "Claude limit reached · resets 11:00")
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
        #expect(Slash.insertFile("see @sr", list[1], cwd: "/w").text == "see @src/")
        #expect(Slash.insertFile("see @ap", list[2], cwd: "/w").text == "see @app.ts ")
        #expect(Slash.insertFile("@x", FileEntry(name: "x", path: "/etc/x"), cwd: "/w").text == "@/etc/x ")
    }

    /// Another device in the @ menu: the session's device first, why a folder did not list, a file read there attached.
    @Test func atDeviceRowAndWhyAFolderDidNotList() {
        let devs = [Device(id: "win", name: "zeta"), Device(id: "local", name: "madx"), Device(id: "mac", name: "Air")]
        #expect(Slash.deviceOrder(devs, current: "mac").map(\.id) == ["mac", "local", "win"])
        #expect(Slash.deviceOrder(devs, current: nil).map(\.id) == ["mac", "local", "win"])
        #expect(Slash.browseReason(ConclaveAPIError(status: 409, message: "device win is offline")) == "Offline")
        #expect(Slash.browseReason(ConclaveAPIError(status: 404, message: "ENOENT: no such file or directory, scandir '~'")) == "Folder not found")
        #expect(Slash.browseReason(ConclaveAPIError(status: 404, message: "unknown device x")) == "Device not connected")
        #expect(Slash.browseReason(ConclaveAPIError(status: 403, message: "forbidden")) == "Refused: forbidden")
        let a = Slash.deviceAttachment(deviceName: "zeta", path: "C:\\Users\\k\\notes.txt", content: "hi")
        #expect(a.name == "zeta: notes.txt" && a.mediaType == "text/plain" && a.data == "aGk=")
        // the route reads text: an image, a PDF or undecodable bytes are refused, not attached mangled
        #expect(Slash.deviceFileRefusal(path: "notes.txt", content: "hi") == nil)
        #expect(Slash.deviceFileRefusal(path: "shot.PNG") == Slash.textOnly)
        #expect(Slash.deviceFileRefusal(path: "report.pdf") == Slash.textOnly)
        #expect(Slash.deviceFileRefusal(path: "blob", content: "PK\u{3}\u{4}\u{0}") == Slash.textOnly)
        #expect(Slash.deviceFileRefusal(path: "data", content: "ok \u{FFFD}") == Slash.textOnly)
        // a folder picked on another device goes on from its home
        #expect(Slash.insertFile("@do", FileEntry(name: "docs", path: "~/docs", type: "dir"), cwd: "~").text == "@docs/")
    }

    /// "@ap" typed before words already in the box: the token before the caret is named and replaced,
    /// the words after it stay, and the caret lands after the path.
    @Test func atFileBeforeExistingText() {
        let text = "@ap fix the build"
        #expect(Slash.atQuery(text, caret: 3) == "ap")
        let r = Slash.insertFile(text, FileEntry(name: "app.ts", path: "/w/app.ts"), cwd: "/w", caret: 3)
        #expect(r.text == "@app.ts  fix the build")
        #expect(r.caret == 8)
        // an earlier "@" in the box is not the one at the caret
        let two = Slash.insertFile("@a.ts and @sr later", FileEntry(name: "src", path: "/w/src", type: "dir"), cwd: "/w", caret: 13)
        #expect(two.text == "@a.ts and @src/ later")
        #expect(two.caret == 15)
    }

    /// /btw is a side question even before the menu's items have loaded; with files it stays in the box.
    @Test func btwRoutesBeforeCommandsLoad() {
        #expect(Slash.route("/btw why is it slow?", files: 0, items: []) == .btw("why is it slow?"))
        #expect(Slash.route("/btw", files: 0, items: []) == .btw(""))
        #expect(Slash.route("/btw why?", files: 1, items: []) == .refuse(Slash.btwFilesWords))
        let items = Slash.items(chat: false, skills: [], commands: [], agent: nil)
        #expect(Slash.route("/btw why?", files: 2, items: items) == .refuse(Slash.btwFilesWords))
        // any other command with files is a message
        #expect(Slash.route("/compact", files: 1, items: items) == .message)
    }

    /// The client sheets, /new and /rewind run in the app; /model with a model and /compact on the hub.
    @Test func slashRoutes() {
        let items = Slash.items(chat: false, skills: [], commands: [], agent: nil)
        #expect(Slash.route("/help", files: 0, items: items) == .app(name: "help", arg: ""))
        #expect(Slash.route("/new", files: 0, items: items) == .app(name: "new", arg: ""))
        #expect(Slash.route("/rewind", files: 0, items: items) == .app(name: "rewind", arg: ""))
        #expect(Slash.route("/agent reviewer", files: 0, items: items) == .app(name: "agents", arg: "reviewer"))
        #expect(Slash.route("/model", files: 0, items: items) == .app(name: "model", arg: ""))
        #expect(Slash.route("/model openai/gpt-5.5", files: 0, items: items) == .hub)
        #expect(Slash.route("/compact keep the plan", files: 0, items: items) == .hub)
        #expect(Slash.route("/export", files: 0, items: items) == .export)
        #expect(Slash.route("/nope", files: 0, items: items) == .message)
    }

    /// web useChatFamilies: an empty session model uses the default, working children add their plans,
    /// and the usage fallback is next when no other plan serves the chat's model.
    @Test func familiesFromSessionChildrenAndFallback() throws {
        var a = PlanAccount(id: "pa", label: "Neu", vendor: "anthropic", vendorName: "Claude", kind: "subscription")
        a.prefix = "neu-claude"
        a.models = [PlanModel(id: "claude-opus-5-5", vendor: "anthropic")]
        var k = PlanAccount(id: "api:zai", label: "Z.ai", vendor: "zai", vendorName: "GLM", kind: "api")
        k.provider = "zai"
        let s = AccountsStatus(accounts: [a, k])
        var chat = Session(id: "c1")
        chat.model = ""
        #expect(ChatLimits.families(chat, children: [], defaultModel: "cliproxy/claude-opus-5-5", fallback: [], s).map(\.vendor) == ["anthropic"])
        chat.model = "cliproxy/claude-opus-5-5"
        var kid = Session(id: "k1", status: .running, parentId: "c1")
        kid.model = "zai/glm-5"
        var done = Session(id: "k2", status: .idle, parentId: "c1")
        done.model = "zai/glm-5"
        let withKid = ChatLimits.families(chat, children: [kid], defaultModel: nil, fallback: [], s)
        #expect(withKid.map(\.vendor) == ["anthropic", "zai"])
        #expect(withKid[1].uses.first?.role == .agent)
        #expect(ChatLimits.families(chat, children: [done], defaultModel: nil, fallback: [], s).map(\.vendor) == ["anthropic"])
        // one plan only: the fallback model is where calls go next
        let fb = ChatLimits.families(chat, children: [], defaultModel: nil, fallback: ["zai/glm-5"], s)
        #expect(fb.map(\.vendor) == ["anthropic", "zai"])
        #expect(fb[1].uses.map(\.role) == [.next])
        let config = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"models":{"limitFallback":{"enabled":true,"models":["zai/glm-5","bad"]}}}"#.utf8))
        #expect(ChatLimits.usageFallback(config) == ["zai/glm-5"])
        #expect(ChatLimits.usageFallback(nil).isEmpty)
    }

    /// A reply's Ask another model never sends the conversation (core review.ts keeps it off for Code);
    /// only Ask once opts in.
    @Test func secondOpinionTranscriptOnlyWhenAsked() async throws {
        let hub = MockHub()
        let c = hub.client()
        hub.enqueue(#"{"ok":true}"#)
        try await c.secondOpinion("s1", reviewer: "openai/gpt-5.5", messageId: "m7")
        let reply = try #require(hub.take()?.json)
        #expect(reply == .object(["reviewer": "openai/gpt-5.5", "messageId": "m7"]))
        hub.enqueue(#"{"ok":true}"#)
        try await c.secondOpinion("s1", reviewer: "openai/gpt-5.5", includeDiff: true)
        #expect(try #require(hub.take()?.json)["includeTranscript"] == nil)
        hub.enqueue(#"{"ok":true}"#)
        try await c.secondOpinion("s1", reviewer: "openai/gpt-5.5", includeTranscript: true)
        #expect(try #require(hub.take()?.json)["includeTranscript"] == .bool(true))
    }

    /// On then off before the first PATCH returns: the off still goes, after the on.
    @MainActor @Test func draftSaverSendsTheLastValue() async {
        let saver = DraftSaver(false)
        let log = SentLog()
        let first = saver.save(true) { v in try? await Task.sleep(for: .milliseconds(30)); log.sent.append(v) }
        // the session still says false here: comparing with it would skip this save
        let second = saver.save(false) { v in log.sent.append(v) }
        #expect(first != nil && second != nil)
        await second?.value
        #expect(log.sent == [true, false])
        #expect(saver.save(false) { _ in } == nil)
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
