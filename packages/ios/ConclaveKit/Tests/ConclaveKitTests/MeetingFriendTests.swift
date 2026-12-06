import Foundation
import Testing
@testable import ConclaveKit

// Meetings sections and words (Android logic/Meetings.kt) and Friends order and words.
struct MeetingFriendTests {
    let now: Int64 = 1_000_000_000_000

    // Android logic/ShareWords.kt: order, summary, states, Accept label
    @Test func shares() throws {
        let list = try JSONDecoder().decode([ReceivedShare].self, from: Data(#"""
        [{"id":"a","friendName":"Sam","state":"accepted","receivedAt":1000000500000,"summary":{"messages":8}},
         {"id":"b","friendName":"Sam","kind":"chat","state":"offered","receivedAt":1000000000000,"expiresAt":1000086400000,"summary":{"messages":1,"code":{"kind":"diff","files":2}}}]
        """#.utf8))
        #expect(ShareWords.receivedOrder(list).map(\.id) == ["b", "a"])
        #expect(ShareWords.summary("chat", list[1].summary) == "Chat, 1 message, diff 2 files")
        let w = ShareWords.received(list[1], now: now)
        #expect(w.0 == "Waiting for you" && w.2 == "Nothing is fetched until you accept. It expires tomorrow.")
        var up = list[0]
        up.updateWaiting = true
        up.revision = 3
        #expect(ShareWords.acceptLabel(up) == "Accept revision 3" && ShareWords.waiting(up))
    }

    // web settings/maps.tsx todayWords and websearch.tsx key lines and order
    @Test func mapsAndWebSearchWords() throws {
        let m = try JSONDecoder().decode(MapsSettings.self, from: Data(#"{"provider":"osm","google":{"keySet":false},"osm":{"nominatimUrl":"a","osrmUrl":"b","tileUrl":"c","publicServers":true},"mode":"walk","links":"google","dailyCap":300,"today":{"date":"d","calls":12,"byApi":{"routes":6,"places":4,"tiles":0}}}"#.utf8))
        #expect(MapsWords.today(m) == "12 of 300 calls: places 4, routes 6.")
        #expect(MapsWords.keyLine(m, member: true) == "Not set. Maps do not work for you until you add one.")
        let k = WebSearchSettings.Key(label: "lab", last4: "9f0c", status: "credit")
        #expect(WebSearchWords.keyLine(k, 1) == "Key 2, lab, …9f0c: out of credit.")
        #expect(WebSearchWords.moved(count: 3, 2, by: -1) == [0, 2, 1])
        #expect(WebSearchWords.moved(count: 3, 0, by: -1) == [0, 1, 2])
    }

    // web home/proposalWords.ts
    @Test func proposalWords() throws {
        var p = try JSONDecoder().decode(Proposal.self, from: Data(#"{"id":"p","kind":"event","action":"update","status":"pending","summary":"","event":{"title":"Gym","start":0,"end":3600000,"allDay":false,"calendar":"Personal","account":"iCloud","attendees":["a@b.c"]}}"#.utf8))
        #expect(ProposalWords.question(p) == "Change in Personal?" && ProposalWords.approve(p) == "Change")
        #expect(ProposalWords.invites(p) == "With a@b.c. This calendar sends no invitations.")
        #expect(ProposalWords.when(start: 0, end: 86_400_000, allDay: true, zone: "UTC").hasSuffix(", all day"))
        p.status = "failed"
        p.error = "403"
        #expect(ProposalWords.outcome(p) == "Failed: 403")
        p.kind = "mail"; p.action = "send"; p.status = "applied"
        #expect(ProposalWords.outcome(p) == "Sent" && ProposalWords.question(p) == "Send this message?")
    }

    // web settings/calmailWords.ts accountKind, scopeWords, checkWords
    @Test func pimWords() throws {
        let a = try JSONDecoder().decode(PimAccount.self, from: Data(#"{"id":"g","kind":"google","label":"me","mail":true,"calendar":true,"scopes":["https://www.googleapis.com/auth/gmail.readonly","https://www.googleapis.com/auth/calendar.events","offline_access"],"signedIn":true}"#.utf8))
        #expect(PimWords.kind(a) == "Google mail and calendar")
        #expect(PimWords.scopes(a.scopes) == ["read mail", "change events", "stay signed in"])
        #expect(PimWords.check(a).0 == "Not checked yet")
        var b = a
        b.signedIn = false
        #expect(PimWords.check(b).1 == false)
        b.kind = "imap"; b.preset = "icloud"
        #expect(PimWords.kind(b) == "iCloud mail over IMAP")
    }

    // web settings/meetings.tsx memberStt and sttInUse
    @Test func sttWords() {
        #expect(SttWords.fallback([]) == "deepgram")
        #expect(SttWords.fallback(["stt.assemblyai"]) == "assemblyai")
        #expect(SttWords.fallback(["stt.assemblyai", "stt.deepgram"]) == "deepgram")
        #expect(SttWords.inUse("deepgram", keyed: { _ in false }).hasPrefix("Deepgram, once you save a key."))
        #expect(SttWords.inUse("local", keyed: { _ in true }).hasPrefix("Local"))
    }

    // web settings/browserLoginWords.ts siteRows, siteRowWords, deleteProfileWords
    @Test func siteLoginRows() {
        var p = BrowserProfile(name: "default", label: "Chromium", sites: [.init(host: "github.com", at: 50), .init(host: "b.com", at: 10), .init(host: "a.com", at: 10)],
                               logins: [BrowserLogin(id: "l1", host: "github.com", username: "kai", totp: true, lastUsed: 20)])
        let rows = BrowserLoginWords.rows(p)
        #expect(rows.map(\.host) == ["github.com", "a.com", "b.com"])
        #expect(rows[0].lastUsed == 50 && rows[0].login != nil && rows[0].signedIn == 50)
        #expect(BrowserLoginWords.line(rows[0], now: 50).hasPrefix("kai. Signed in, login saved with a 2FA key, last used"))
        #expect(BrowserLoginWords.line(rows[1], now: 10).hasPrefix("Account not saved. Signed in"))
        p.open = true
        #expect(BrowserLoginWords.deleteProfile(p).hasSuffix("Its browser is open now and closes first."))
        #expect(BrowserLoginWords.deleteProfile(p).contains("Its saved login goes too."))
    }

    // web lib/updates.ts latestWords, cannotWords, jobWords
    @Test func updateWords() throws {
        var s = try JSONDecoder().decode(HubUpdateStatus.self, from: Data(#"{"current":"0.4.107","available":true,"latest":{"version":"0.4.112","notes":"","signed":false},"checking":false,"install":{"kind":"docker","canUpdate":false},"keyMissing":false,"auto":{"on":false,"window":"idle","hours":""}}"#.utf8))
        #expect(UpdateWords.latest(s) == "0.4.112 is out")
        #expect(UpdateWords.cannot(s)?.hasPrefix("This release is unsigned") == true)
        s.latest?.signed = true
        #expect(UpdateWords.cannot(s) == "This hub cannot update itself.")
        #expect(UpdateWords.install(s.install) == "Docker")
        let j = try JSONDecoder().decode(HubUpdateStatus.Job.self, from: Data(#"{"version":"0.4.112","phase":"downloading","done":50,"total":200}"#.utf8))
        #expect(UpdateWords.job(j) == "Downloading Conclave 0.4.112, 25%." && UpdateWords.running(j))
    }

    // web settings/gateway.tsx key order and snippet
    @Test func gatewayWords() {
        let keys = [GatewayKey(id: "a", name: "old", revoked: true, createdAt: 9), GatewayKey(id: "b", name: "x", createdAt: 1), GatewayKey(id: "c", name: "y", createdAt: 5)]
        #expect(GatewayWords.ordered(keys).map(\.id) == ["c", "b", "a"])
        let s = GatewayWords.snippet("claude", hub: "https://hub.example/", key: "cgw_1")
        #expect(s.1 == "export ANTHROPIC_BASE_URL=\"https://hub.example/gw/anthropic\"\nexport ANTHROPIC_AUTH_TOKEN=\"cgw_1\"")
        #expect(GatewayWords.snippet("codex", hub: "https://h", key: "k").1.contains("base_url = \"https://h/gw/openai/v1\""))
    }

    // web settings/backup.tsx backupFileName, and the restore's summary
    @Test func backupWords() throws {
        let at = Date(timeIntervalSince1970: 1_764_300_000)
        #expect(BackupWords.fileName(hub: "Kai's Hub!", at: at) == "conclave-backup-kai-s-hub-2025-11-28.json")
        #expect(BackupWords.fileName(hub: "***", at: at) == "conclave-backup-hub-2025-11-28.json")
        let r = try JSONDecoder().decode(RestoreResult.self, from: Data(#"{"config":true,"secrets":0,"restored":{"agents":0,"routines":1,"tasks":0,"memories":2,"sessions":1,"messages":0},"skipped":{"agents":0,"routines":0,"tasks":0,"memories":0,"sessions":0,"messages":0},"missingKeys":["zai"],"redacted":[]}"#.utf8))
        #expect(BackupWords.result(r) == "Added 1 session, 2 memories, 1 routine. Settings merged in. Add keys for zai.")
    }

    // a member's own preferences (core people/member-defaults.ts) decode from GET /api/me
    @Test func memberPreferences() throws {
        let me = try JSONDecoder().decode(Me.self, from: Data(#"{"id":"m1","name":"sam","role":"member","preferences":{"defaultDevice":"d1","reviewer":"openai/gpt-5.5","hiddenModels":["openrouter/*"],"memory":{"enabled":true,"injectLimit":10,"autoExtract":false}}}"#.utf8))
        #expect(me.isMember && me.preferences.defaultDevice == "d1" && me.preferences.reviewer == "openai/gpt-5.5")
        #expect(me.preferences.hiddenModels == ["openrouter/*"] && me.preferences.memory?.injectLimit == 10 && me.preferences.memory?.autoExtract == false)
        #expect(me.preferences.memory?.autoInject == nil)
    }

    // web settings/assistant.tsx lines, HHMM, RunRow; a thin hub reply still decodes
    @Test func assistantSettings() throws {
        #expect(AssistantWords.lines("- uni deadlines\n\n* sports \nbackups") == ["uni deadlines", "sports", "backups"])
        #expect(AssistantWords.validTime("09:00") && AssistantWords.validTime("23:59"))
        #expect(!AssistantWords.validTime("9:00") && !AssistantWords.validTime("24:00") && !AssistantWords.validTime("12:60"))
        let thin = try JSONDecoder().decode(AssistantSettings.self, from: Data(#"{"prefs":{"tell":["x"]}}"#.utf8))
        #expect(thin.prefs.tell == ["x"] && thin.prefs.start == "09:00" && thin.heartbeat.enabled == false)
        var r = AssistantSettings.Routine()
        #expect(AssistantWords.run(r, now: 0) == "Off. Turning it on adds the routine.")
        r.routineId = "r"
        r.today.ran = 2
        r.today.skipped = 14
        #expect(AssistantWords.run(r, now: 0) == "Has not run yet. Today 2 ran, 14 skipped.")
    }

    // web ComposerParts ContextRing: the provider's count over the estimate; compact numbers
    @Test func contextRing() throws {
        #expect(ContextWords.compact(345_000) == "345K" && ContextWords.compact(1_000_000) == "1M" && ContextWords.compact(1_200_000) == "1.2M" && ContextWords.compact(940) == "940")
        let u = try JSONDecoder().decode(ContextUsage.self, from: Data(#"{"window":1000000,"total":345000,"parts":{"system":1}}"#.utf8))
        #expect(ContextWords.line(u) == "345K of 1M, 35%")
        #expect(ContextUsage(window: 200_000, total: 10, measured: 190_000).share == 0.95)
        #expect(ContextWords.line(ContextUsage(window: 0, total: 0)) == "Nothing used yet")
        // the whole ContextUsageDto, with token counts the estimate leaves fractional
        let full = try JSONDecoder().decode(ContextUsage.self, from: Data(#"""
        {"model":"anthropic/claude-opus-5-5","window":1000000,"compactAt":0.8,"compactTokens":800000,
         "parts":{"system":21000.4,"tools":34000,"messages":210000.6,"toolOutput":80000},"systemKnown":false,
         "total":345000.5,"measured":null,"toolCount":41,"mcpTools":12,"deferredTools":3,"messageCount":120,
         "summarized":true,"olderTokens":80000}
        """#.utf8))
        #expect(full.total == 345_001 && full.parts.system == 21_000 && full.parts.messages == 210_001 && full.measured == nil)
        #expect(!full.systemKnown && full.compactTokens == 800_000 && full.used == 345_001)
        #expect(ContextWords.tools(full) == "41, 12 from MCP, 3 behind ToolSearch")
        #expect(ContextWords.messages(full) == "120 messages, and a summary of 80K older")
        let measured = try JSONDecoder().decode(ContextUsage.self, from: Data(#"{"window":200000,"total":10,"measured":190000}"#.utf8))
        #expect(measured.measured == 190_000 && measured.systemKnown)
    }

    // a running chat: the list refresh moves updatedAt each time, and the ring must not read again for that
    @Test func contextReloadOnRunningChat() throws {
        func s(_ json: String) throws -> Session { try JSONDecoder().decode(Session.self, from: Data(json.utf8)) }
        let a = try s(#"{"id":"s2","status":"running","updatedAt":1000,"stats":{"messages":30}}"#)
        let b = try s(#"{"id":"s2","status":"running","updatedAt":2000,"stats":{"messages":30}}"#)
        let more = try s(#"{"id":"s2","status":"running","updatedAt":3000,"stats":{"messages":31}}"#)
        let done = try s(#"{"id":"s2","status":"idle","updatedAt":4000,"stats":{"messages":31}}"#)
        let waiting = try s(#"{"id":"s2","status":"waiting_approval","updatedAt":5000,"stats":{"messages":31}}"#)
        #expect(ContextWords.reloadKey(a) == ContextWords.reloadKey(b))
        #expect(ContextWords.reloadKey(b) != ContextWords.reloadKey(more))
        #expect(ContextWords.reloadKey(more) != ContextWords.reloadKey(done))
        // idle and waiting both mean the turn is not streaming: no read for that change alone
        #expect(ContextWords.reloadKey(done) == ContextWords.reloadKey(waiting))
        #expect(ContextWords.reloadKey(a) != ContextWords.reloadKey(try s(#"{"id":"s1","status":"running","stats":{"messages":30}}"#)))
    }

    // web features/goals words: the row line, areas in order, a detail with subgoal entries
    @Test func goalWords() throws {
        let list = try JSONDecoder().decode([Goal].self, from: Data(#"[{"id":"b","title":"zeta","area":"study"},{"id":"a","title":"Alpha","area":"career","nextStep":"Apply","targetDate":"2027-03-01","subgoals":[{"id":"s","title":"x"}],"openTasks":2},{"id":"c","title":"beta","area":"study"}]"#.utf8))
        #expect(GoalWords.byArea(list).map(\.0) == ["study", "career"])
        #expect(GoalWords.byArea(list)[0].1.map(\.id) == ["c", "b"])
        #expect(GoalWords.line(list[1]).hasPrefix("Apply. Due ") && GoalWords.line(list[1]).hasSuffix("1 subgoal. 2 open tasks"))
        #expect(GoalWords.area("homelab") == "Homelab and projects" && GoalWords.due("bad") == nil)
        let d = try JSONDecoder().decode(GoalDetail.self, from: Data(#"{"goal":{"id":"g"},"entries":[{"id":"e","goalId":"s","date":"2026-11-25","text":"x"}]}"#.utf8))
        #expect(d.entries.first?.source == "owner" && d.subgoals.isEmpty && d.tasks.isEmpty)
    }

    // web features/watches: filters, the struck old price, the state word
    @Test func watchWords() throws {
        let d = try JSONDecoder().decode(WatchDetail.self, from: Data(#"{"items":[{"id":"a","mark":"new"},{"id":"b","mark":"price_down","price":26900,"history":[{"kind":"price","price":26900,"from":28500}]},{"id":"c","present":false,"status":"sold","mark":"gone"},{"id":"d"}]}"#.utf8))
        #expect(d.items.filter { WatchWords.matches($0, "new") }.map(\.id) == ["a"])
        #expect(d.items.filter { WatchWords.matches($0, "price") }.map(\.id) == ["b"])
        #expect(d.items.filter { WatchWords.matches($0, "gone") }.map(\.id) == ["c"])
        #expect(d.items.filter { WatchWords.matches($0, "still") }.map(\.id) == ["b", "d"])
        #expect(WatchWords.was(d.items[1]) == 28500 && WatchWords.markWord(d.items[2]) == "Sold" && WatchWords.markWord(d.items[3]) == nil)
        #expect(WatchWords.price(nil, text: "Free", currency: nil) == "Free" && WatchWords.price(nil, text: nil, currency: nil) == nil)
        #expect(WatchWords.line(3, nil, now: 0) == "3 listed. Not run yet.")
    }

    @Test func sections() throws {
        let list = try JSONDecoder().decode([Meeting].self, from: Data(#"""
        [{"id":"a","status":"ready","scheduledAt":1000000600000,"durationMin":30},
         {"id":"b","status":"scheduled","scheduledAt":1000090000000},
         {"id":"c","status":"ended","startedAt":999000000000},
         {"id":"d","status":"scheduled","scheduledAt":999900000000,"durationMin":30},
         {"id":"e","status":"live","startedAt":999999000000},
         {"id":"f","status":"brand-new"}]
        """#.utf8))
        let s = MeetingWords.sections(list, now: now)
        // ready in 10 minutes is Now; scheduled tomorrow is Upcoming; d ended more than 3 h ago, never held: Past, newest first
        #expect(Set(s.now.map(\.id)) == ["a", "e", "f"])
        #expect(s.upcoming.map(\.id) == ["b"])
        #expect(s.past.map(\.id) == ["d", "c"])
        #expect(MeetingWords.status(list[3], now: now).0 == "Not held")
        #expect(MeetingWords.status(list[4], now: now).0 == "Listening")
    }

    @Test func countdownAndPrep() {
        let utc = TimeZone(identifier: "UTC")!
        #expect(MeetingWords.countdown(3 * 86_400_000, start: 0, zone: utc) == "in 3 days")
        #expect(MeetingWords.countdown(2 * 3_600_000 + 5 * 60_000, start: 0, zone: utc) == "in 2h 05m")
        #expect(MeetingWords.countdown(249_000, start: 0, zone: utc) == "in 4:09")
        #expect(MeetingWords.countdown(-60_000, start: 0, zone: utc) == "now")
        #expect(MeetingWords.countdown(-2 * 3_600_000, start: 0, zone: utc) == "started 2h ago")
        var m = Meeting(id: "x")
        m.prepState = "running"
        m.prepProgress = PrepProgress(phase: "map", done: 34, total: 120)
        #expect(MeetingWords.prep(m).0 == "Preparing 34/120")
        m.prepState = "none"
        #expect(MeetingWords.prep(m).0 == "Not prepared")
        #expect(MeetingWords.folderName("/home/me/capstone/") == "capstone")
    }

    @Test func friends() throws {
        let list = try JSONDecoder().decode([Friend].self, from: Data(#"""
        [{"id":"1","name":"Zed","status":"active","verified":true},
         {"id":"2","name":"Amy","status":"pending","direction":"in"},
         {"id":"3","name":"Bob","status":"removed"},
         {"id":"4","name":"Cal","status":"active","lastError":"no answer"}]
        """#.utf8))
        #expect(FriendWords.ordered(list).map(\.id) == ["2", "4", "1"])
        #expect(FriendWords.state(list[1]).0 == "Asks to be friends")
        #expect(FriendWords.state(list[0]).0 == "Verified")
        #expect(FriendWords.state(list[3]).0 == "Not reached")
        #expect(FriendWords.linkOK("conclave://friend?fp=ab&url=x") && !FriendWords.linkOK("https://x"))
    }

    // web friends parts.tsx KeyChange, ReachLine (lib/friends.ts reachWords, shortFingerprint)
    @Test func friendKeyAndReach() throws {
        let list = try JSONDecoder().decode([Friend].self, from: Data(#"""
        [{"id":"1","name":"Zed","status":"active"},
         {"id":"2","name":"Lee","status":"blocked","fingerprint":"AB12CD34EF567890aa","pendingFingerprint":"99ff00ee11dd22cc33"}]
        """#.utf8))
        #expect(FriendWords.ordered(list).map(\.id) == ["2", "1"])
        #expect(FriendWords.state(list[1]).0 == "New key")
        #expect(FriendWords.shortKey(list[1].fingerprint) == "ab12 cd34 ef56 7890")
        #expect(FriendWords.shortKey("abc") == "abc")
        let off = try JSONDecoder().decode(FriendReachability.self, from: Data(#"{"ok":false,"mode":"off"}"#.utf8))
        #expect(FriendWords.reach(off).why == "Remote access is off.")
        let ok = try JSONDecoder().decode(FriendReachability.self, from: Data(#"{"ok":true,"mode":"tunnel","best":{"url":"https://a.trycloudflare.com/x","kind":"quick"}}"#.utf8))
        let w = FriendWords.reach(ok)
        #expect(w.ok && w.title == "Friends reach this hub at a.trycloudflare.com." && w.detail != nil)
    }

    // web maps/LeaveBy.tsx leaveWords
    @Test func leaveBy() throws {
        let d = try JSONDecoder().decode(LeaveBy.self, from: Data(#"{"date":"d","zone":"z","items":[{"title":"Dentist","start":1,"startText":"18:00","location":"12 Main St","mode":"transit","durationSec":1440,"leaveBy":1,"leaveByText":"17:36"},{"title":"Gym","start":2,"startText":"19:00","location":"x","mode":"walk","error":"Place not found."}]}"#.utf8))
        #expect(LeaveBy.words(d.items[0]) == "Leave for Dentist at 18:00, 24 min by transit")
        #expect(LeaveBy.words(d.items[1]) == "Gym at 19:00: no travel time. Place not found.")
    }

    @Test func extensions() throws {
        let mcp = try JSONDecoder().decode([McpServer].self, from: Data(#"""
        [{"name":"github","status":"connected","tools":49},
         {"name":"notion","status":"failed","error":"401"},
         {"name":"c7","status":"connected","tools":1,"origin":"plugin","plugin":"docs"},
         {"name":"off","status":"disabled"}]
        """#.utf8))
        #expect(ExtensionWords.mcpLine(mcp[0]) == "Connected, 49 tools")
        #expect(ExtensionWords.mcpLine(mcp[1]) == "Failed: 401")
        #expect(ExtensionWords.mcpLine(mcp[2]) == "Connected, 1 tool, from docs")
        #expect(!mcp[3].enabled && mcp[0].enabled)
        let p = try JSONDecoder().decode([PluginInfo].self, from: Data(#"[{"name":"d","manifest":{"name":"d","description":"Docs","version":"2"},"enabled":false}]"#.utf8))
        #expect(p[0].description == "Docs" && p[0].version == "2" && !p[0].enabled && p[0].hooksEnabled)
        let h = try JSONDecoder().decode(HooksOverview.self, from: Data(#"{"events":[{"event":"Stop","groups":[]},{"event":"PreToolUse","groups":[{"matcher":"Bash","source":{"scope":"user"},"hooks":[{"type":"command","command":"g.sh"}]}]}]}"#.utf8))
        let used = ExtensionWords.usedEvents(h)
        #expect(used.map(\.event) == ["PreToolUse"])
        #expect(used[0].groups[0].source == "user" && used[0].groups[0].hooks[0].what == "g.sh")
        let split = ExtensionWords.splitCommand("npx -y  pkg")
        #expect(split?.0 == "npx" && split?.1 == ["-y", "pkg"])
        #expect(ExtensionWords.splitCommand("  ") == nil)
    }

    @Test func hookEditing() throws {
        // a config group with an extra field, a plugin group (not written back), a project group
        let ov = try JSONDecoder().decode(HooksOverview.self, from: Data(#"""
        {"events":[
          {"event":"PreToolUse","matcherValue":"tool name","groups":[
            {"matcher":"Bash","source":"plugin","plugin":"p","hooks":[{"type":"command","command":"p.sh","plugin":"p","pluginRoot":"/x"}]},
            {"matcher":"Bash","source":"config","hooks":[{"type":"command","command":"guard.sh","once":true,"tokensPerSession":40}]},
            {"matcher":"Edit","source":"project","hooks":[{"type":"command","command":"proj.sh"}]}]},
          {"event":"Stop","matcherValue":null,"groups":[]}]}
        """#.utf8))
        let user = HookEdit.userScope(ov)
        #expect(user.keys.sorted() == ["PreToolUse"])
        let g0 = user["PreToolUse"]?.array?.first?.object
        #expect(g0?["matcher"]?.string == "Bash")
        let h0 = g0?["hooks"]?.array?.first?.object
        #expect(h0?["once"] == .bool(true) && h0?["tokensPerSession"] == nil && h0?["command"]?.string == "guard.sh")
        // the config group is the second group of the event, and the first of the user scope
        #expect(HookEdit.index(ov.events[0], 1) == 0)

        // add to Stop: a new group with no matcher
        let added = HookEdit.place(user, event: "Stop", matcher: " ", handler: HookEdit.handler(type: "prompt", text: "Done?", timeout: 30))
        let stop = added["Stop"]?.array?.first?.object
        #expect(stop?["matcher"] == nil)
        #expect(stop?["hooks"]?.array?.first?["prompt"]?.string == "Done?" && stop?["hooks"]?.array?.first?["timeout"] == .number(30))

        // edit in place keeps the fields the form does not show
        let ref = HookRef(event: "PreToolUse", group: 0, handler: 0)
        let keep = ov.events[0].groups[1].raw[0]
        let edited = HookEdit.place(user, event: "PreToolUse", matcher: "Bash", handler: HookEdit.handler(type: "command", text: "g2.sh", timeout: nil, keep: keep), from: ref)
        let e0 = edited["PreToolUse"]?.array?.first?["hooks"]?.array
        #expect(e0?.count == 1 && e0?.first?["command"]?.string == "g2.sh" && e0?.first?["once"] == .bool(true))

        // moving it to another matcher leaves no empty group behind
        let moved = HookEdit.place(user, event: "PreToolUse", matcher: "Write", handler: HookEdit.handler(type: "command", text: "g.sh", timeout: nil), from: ref)
        #expect(moved["PreToolUse"]?.array?.count == 1 && moved["PreToolUse"]?.array?.first?["matcher"]?.string == "Write")

        // removing the last handler drops the event
        #expect(HookEdit.remove(user, at: ref).isEmpty)
        #expect(HookEdit.anyWords(ov.events[0]) == "Every tool" && HookEdit.anyWords(ov.events[1]) == "Always")
    }

    @Test func discoverAndSources() throws {
        let page = try JSONDecoder().decode(DiscoverPage.self, from: Data(#"""
        {"items":[{"id":"mcp:a","kind":"mcp","name":"A","repo":"o/a","stars":2400,"description":"x","installed":{"at":1},"ready":{"ok":true,"missing":[]}},
                  {"id":"skill:b","kind":"skill","name":"B","stars":12,"description":"y","ready":{"ok":false,"missing":[{"bin":"qpdf","where":"hub"}]}}]}
        """#.utf8))
        #expect(page.items[0].installed && !page.items[1].installed)
        #expect(DiscoverWords.line(page.items[0]) == "MCP server, o/a, 2.4k stars")
        #expect(!page.items[1].ready && page.items[1].missing == ["qpdf on the hub"])
        let p = try JSONDecoder().decode(DiscoverPreview.self, from: Data(#"{"planId":"p","inputs":[{"name":"K","label":"Key","required":true,"secret":true}],"steps":[{"say":"s"}]}"#.utf8))
        #expect(!p.ready([:]) && p.ready(["K": "v"]))
        let s = try JSONDecoder().decode([ExtensionSource].self, from: Data(#"[{"id":"a","label":"A","on":true,"toggle":null,"counts":{"skills":1,"commands":2}},{"id":"b","label":"B","on":false,"toggle":["x","y"]}]"#.utf8))
        #expect(s[0].toggle == nil && s[0].countWords == "1 skill, 2 commands")
        #expect(s[1].toggle == nil && s[1].toggles == ["x", "y"] && s[1].countWords == "Nothing yet")
    }
}
