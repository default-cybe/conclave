import Foundation
import Testing
@testable import ConclaveKit

// Port of packages/android/client DrawerTest.kt, the cases for Group by project and time. Device
// grouping, the project list and the account row come with their pages.

private let utc = TimeZone(identifier: "UTC")!

private func at(_ day: Int, _ h: Int) -> Int64 {
    var c = DateComponents(year: 2026, month: 10, day: day, hour: h)
    c.timeZone = utc
    return Int64(Calendar(identifier: .gregorian).date(from: c)!.timeIntervalSince1970 * 1000)
}

private let now = at(22, 18)

private func chat(_ id: String, _ updated: Int64, title: String? = nil) -> Session {
    Session(id: id, title: title ?? id, kind: .chat, updatedAt: updated)
}

private func code(_ id: String, _ updated: Int64, cwd: String? = nil, projectId: String? = nil, status: SessionStatus = .idle) -> Session {
    var s = Session(id: id, title: id, status: status, updatedAt: updated)
    s.agent = "coder"
    s.device = "mac"
    s.cwd = cwd ?? "/Users/sam/\(id)"
    s.projectId = projectId
    return s
}

private func ids(_ g: [DrawerGroup]) -> [String] { g.flatMap { $0.items.map(\.id) } }

struct DrawerTests {
    @Test func groupByIsStoredByItsWireWordAndProjectIsTheDefault() {
        #expect(GroupBy.from("time") == .time)
        #expect(GroupBy.from(nil) == .project)
        #expect(GroupBy.from("agent") == .project)
    }

    @Test func timeGroupsAreTodayYesterdayThisWeekAndOlder() {
        let t = { (ts: Int64) in Drawer.timeGroup(ts, now: now, zone: utc).1 }
        #expect(t(at(22, 1)) == "Today")
        #expect(t(at(21, 23)) == "Yesterday")
        #expect(t(at(20, 12)) == "This week")
        #expect(t(at(16, 12)) == "This week")
        #expect(t(at(15, 12)) == "Older")
        #expect(t(at(1, 12)) == "Older")
        // a clock a little ahead on another device is still today
        #expect(t(at(22, 19)) == "Today")
    }

    @Test func byTimeTheGroupsComeInOrderWithTheNewestFirstInEach() {
        let sessions = [chat("a", at(22, 9)), chat("b", at(22, 11)), chat("c", at(21, 9)), chat("d", at(18, 9)), chat("e", at(2, 9))]
        let groups = Drawer.groups(sessions, mode: .chat, by: .time, now: now, zone: utc)
        #expect(groups.map(\.title) == ["Today", "Yesterday", "This week", "Older"])
        #expect(groups[0].items.map(\.id) == ["b", "a"])
    }

    @Test func onlyTheModesConversationsAreListedAndNotTheArchiveSubagentsOrWorkflowAgents() {
        var archived = chat("archived", at(22, 10))
        archived.archived = true
        var sub = code("sub", at(22, 12))
        sub.parentId = "code"
        var wf = code("wf", at(22, 13))
        wf.meta = ["workflow": ["runId": "run-1"]]
        var assistant = Session(id: "assistant", title: "Plan", updatedAt: at(22, 14))
        assistant.agent = StartMode.assistantAgent
        let sessions = [chat("chat", at(22, 9)), archived, code("code", at(22, 11)), sub, wf, assistant]
        let of = { (m: StartMode?) in ids(Drawer.groups(sessions, mode: m, by: .time, now: now, zone: utc)) }
        #expect(of(.chat) == ["chat"])
        #expect(of(.code) == ["code"])
        #expect(of(.assistant) == ["assistant"])
        #expect(of(nil) == ["assistant", "code", "chat"])
    }

    @Test func securityHuntsHaveTheirOwnModeAndRoutineRunsStayOut() {
        var hunt = code("hunt", at(22, 9), cwd: "/srv/target")
        hunt.agent = StartMode.securityAgent
        var routine = code("routine", at(22, 10))
        routine.routineId = "r1"
        let sessions = [hunt, routine, code("code", at(22, 8))]
        #expect(ids(Drawer.groups(sessions, mode: .security, by: .project, now: now, zone: utc)) == ["hunt"])
        #expect(ids(Drawer.groups(sessions, mode: .code, by: .time, now: now, zone: utc)) == ["code"])
    }

    @Test func workflowStepsAndCliRunsStayOutAsOnTheWeb() {
        var wfTag = code("wfTag", at(22, 9))
        wfTag.tags = ["workflow"]
        var wfMeta = code("wfMeta", at(22, 10))
        wfMeta.meta = ["workflow": ["step": "a"]]
        // `conclave run "Reply with exactly: ok"`: an agent session on the chat agent, tagged cli-run
        var cli = Session(id: "cli", title: "Reply with exactly: ok", updatedAt: at(22, 11))
        cli.agent = "chat"
        cli.tags = ["cli-run"]
        var routineChat = chat("routineChat", at(22, 12))
        routineChat.routineId = "r1"
        let sessions = [code("code", at(22, 8)), wfTag, wfMeta, cli, chat("chat", at(22, 13)), routineChat]
        #expect(ids(Drawer.groups(sessions, mode: .code, by: .time, now: now, zone: utc)) == ["code"])
        #expect(ids(Drawer.groups(sessions, mode: nil, by: .time, now: now, zone: utc)) == ["chat", "code"])
    }

    @Test func theAssistantsHomeComesFirstThenHistory() {
        var home = Session(id: "home", title: "Assistant", updatedAt: at(10, 9))
        home.agent = StartMode.assistantAgent
        home.meta = ["home": .bool(true)]
        var older = Session(id: "older", title: "Plan the week", updatedAt: at(22, 9))
        older.agent = StartMode.assistantAgent
        let groups = Drawer.groups([older, home], mode: .assistant, by: .time, now: now, zone: utc)
        #expect(groups.map(\.title) == ["Assistant", "History"])
        #expect(ids(groups) == ["home", "older"])
    }

    @Test func pinnedComeFirstWhateverTheGrouping() {
        var pinned = code("pinned", at(10, 9), cwd: "/Users/sam/src/conclave")
        pinned.pinned = true
        let sessions = [pinned, code("today", at(22, 9), cwd: "/Users/sam/src/conclave")]
        for by in GroupBy.allCases {
            let groups = Drawer.groups(sessions, mode: .code, by: by, now: now, zone: utc)
            #expect(groups.first?.title == "Pinned")
            #expect(groups.first?.items.map(\.id) == ["pinned"])
            #expect(ids(Array(groups.dropFirst())) == ["today"])
        }
    }

    @Test func byProjectFoldersGroupAndChatsAndNoFolderGoLast() {
        let sessions = [
            chat("chat", at(22, 12)),
            code("code", at(22, 9), cwd: "/Users/sam/src/conclave/"),
            code("loose", at(22, 10), cwd: ""),
            code("other", at(22, 8), cwd: "/Users/sam/src/notes"),
            code("other-too", at(21, 8), cwd: "/srv/Notes"),
            code("home", at(22, 11), cwd: "~"),
        ]
        let groups = Drawer.groups(sessions, by: .project, now: now, zone: utc)
        #expect(groups.map(\.title) == ["conclave", "notes", "No project", "Chats"])
        // a folder of the same name elsewhere keeps them together
        #expect(groups[1].items.map(\.id) == ["other", "other-too"])
        #expect(groups[2].items.map(\.id) == ["home", "loose"])
        // the project id is known but not the project: its folder names the group, under the project's key
        #expect(Drawer.projectGroup(code("w", 1, cwd: "/Users/sam/site/", projectId: "p9")) == ("p:p9", "site"))
        // a Windows folder
        #expect(Drawer.projectGroup(code("v", 1, cwd: "C:\\Users\\sam\\Game")) == ("f:game", "Game"))
    }

    @Test func searchKeepsWhatMatchesInItsGroups() {
        let sessions = [
            chat("plan", at(22, 9), title: "Plan the week"),
            chat("trip", at(22, 8), title: "Trip to Lisbon"),
            code("fix", at(22, 10), cwd: "/Users/sam/src/conclave", projectId: "p1"),
            code("notes", at(21, 10), cwd: "/srv/notes"),
        ]
        let find = { (m: StartMode?, by: GroupBy, q: String) in ids(Drawer.groups(sessions, mode: m, by: by, query: q, now: now, zone: utc)) }
        #expect(find(.chat, .time, " PLAN ") == ["plan"])
        #expect(find(.chat, .time, "") == ["plan", "trip"])
        #expect(find(.chat, .time, "conclave").isEmpty)
        // a session by its folder, its agent, or the project it is grouped under
        #expect(find(.code, .time, "notes") == ["notes"])
        #expect(find(.code, .time, "coder") == ["fix", "notes"])
        #expect(find(.code, .project, "conclave") == ["fix"])
    }

    @Test func rowsCarryTheirTitleAndDot() {
        var blank = Session(id: "blank", updatedAt: at(22, 7))
        blank.cwd = "/Users/sam/x"
        let sessions = [code("run", at(22, 9), status: .running), code("ask", at(22, 8)), blank]
        let items = Drawer.groups(sessions, mode: .code, by: .time, waiting: ["ask"], now: now, zone: utc)[0].items
        #expect(items.map(\.dot) == [.running, .waiting, .none])
        #expect(items[2].title == "New session")
    }

    @Test func stateWordsFollowTheStatusAndAnAskBeatsRunning() {
        let of = { (st: SessionStatus, asked: Bool) -> RecentDot in
            var s = code("x", at(22, 9), status: st)
            s.resumeAt = 42
            return Panel.dot(s, asked: asked)
        }
        #expect(of(.waitingApproval, false) == .approve)
        #expect(of(.waitingInput, true) == .answer)
        #expect(of(.running, true) == .waiting)
        #expect(of(.running, false) == .running)
        #expect(of(.error, false) == .failed)
        #expect(of(.waitingReset, false) == .resumes(42))
        #expect(of(.idle, false) == RecentDot.none)
    }

    @Test func unreadIsDoneAfterSeenAndOldSessionsReadAsSeen() {
        var s = chat("c", at(22, 9))
        #expect(!Panel.unread(s))
        s.meta = ["doneAt": .number(200)]
        #expect(Panel.unread(s))
        s.meta = ["doneAt": .number(200), "seenAt": .number(100)]
        #expect(Panel.unread(s))
        s.meta = ["doneAt": .number(200), "seenAt": .number(300)]
        #expect(!Panel.unread(s))
        #expect(Drawer.groups([s], by: .time, now: now, zone: utc)[0].items[0].unread == false)
    }

    @Test func byDeviceEachDeviceIsAGroupAndTheHubIsNamed() {
        // a chat runs on the hub ("local") unless told otherwise
        let sessions = [chat("c", at(22, 11)), code("a", at(22, 10)), code("b", at(22, 9))]
        let devices = [Device(id: "mac", name: "MacBook")]
        let g = Drawer.groups(sessions, by: .device, devices: devices, now: now, zone: utc)
        #expect(g.map(\.title) == ["Hub", "MacBook"])
        #expect(g.map(\.key) == ["d:local", "d:mac"])
        #expect(ids(g) == ["c", "a", "b"])
        // the device's name finds its sessions
        #expect(ids(Drawer.groups(sessions, mode: .code, by: .device, devices: devices, query: "macbook", now: now, zone: utc)) == ["a", "b"])
        #expect(GroupBy.from("device") == .device)
    }

    @Test func byProjectTheProjectListNamesGroupsAndClaimsFoldersOnItsDevice() {
        let projects = [
            Project(id: "p1", name: "Conclave", locations: [ProjectLocation(device: "mac", path: "/Users/sam/src")]),
            Project(id: "p2", name: "Deep", locations: [ProjectLocation(device: "mac", path: "/Users/sam/src/conclave/")]),
        ]
        var other = code("other", at(22, 7), cwd: "/Users/sam/src/x")
        other.device = "linux"
        let sessions = [
            code("byId", at(22, 10), cwd: "/tmp/a", projectId: "p1"),
            code("deep", at(22, 9), cwd: "/Users/sam/src/conclave/web"),
            code("shallow", at(22, 8), cwd: "/Users/sam/src/tools"),
            other,
        ]
        let g = Drawer.groups(sessions, mode: .code, by: .project, projects: projects, now: now, zone: utc)
        #expect(g.map(\.title) == ["Conclave", "Deep", "x"])
        #expect(g[0].items.map(\.id) == ["byId", "shallow"])
        #expect(g[1].items.map(\.id) == ["deep"])
    }

    @Test func importedChatsSitLastByTheirOriginalDateUntilContinued() {
        func imp(_ id: String, _ created: Double, source: String = "claude-ai", continued: Bool = false) -> Session {
            var s = chat(id, at(22, 1))
            s.archived = true
            s.tags = ["imported"]
            var m: JSONObject = ["source": .string(source), "createdAt": .number(created)]
            if continued { m["continuedAt"] = .number(5) }
            s.meta = ["import": .object(m)]
            return s
        }
        let old = imp("old", Double(at(2, 10)))
        var lastYear = imp("ly", Double(at(2, 10) - 400 * 86_400_000), source: "chatgpt")
        lastYear.title = "Year old"
        let sessions = [chat("c", at(22, 11)), old, lastYear, imp("done", Double(at(20, 10)), continued: true), imp("new", Double(at(12, 9)))]
        let g = Drawer.groups(sessions, mode: .chat, by: .time, now: now, zone: utc)
        #expect(g.map(\.key) == ["today", Imported.key])
        #expect(g[1].items.map(\.id) == ["new", "old", "ly"])
        #expect(g[1].items[1].note == "claude.ai, 2 Oct")
        #expect(g[1].items[2].note == "ChatGPT, Aug 2025")
        // search reaches them too; code mode does not list chats
        #expect(ids(Drawer.groups(sessions, mode: .chat, by: .time, query: "year", now: now, zone: utc)) == ["ly"])
        #expect(Drawer.groups(sessions, mode: .code, by: .time, now: now, zone: utc).isEmpty)
    }

    @Test func delegatedWorkSaysWhoWhereAndFromWhichConversation() {
        var job = code("job", at(22, 10))
        job.parentId = "c"
        job.tags = ["delegated"]
        job.meta = ["delegate": ["to": "code", "deviceName": "Old name"]]
        var moved = code("moved", at(22, 11))
        moved.parentId = "c"
        moved.meta = ["movedFrom": ["to": "code"]]
        var gone = code("gone", at(22, 9))
        gone.parentId = "missing"
        gone.device = "nowhere"
        gone.tags = ["delegated"]
        gone.meta = ["delegate": ["to": "assistant", "deviceName": "homelab"]]
        let sessions = [chat("c", at(22, 12), title: "Capstone"), job, moved, gone]
        let g = Drawer.delegated(sessions, devices: [Device(id: "mac", name: "MacBook")])
        #expect(g?.title == "Delegated work")
        #expect(g?.items.map(\.id) == ["job", "gone"])
        #expect(g?.items[0].note == "Code on MacBook")
        #expect(g?.items[0].sub == "from Capstone chat")
        #expect(g?.items[1].note == "Assistant on homelab")
        #expect(g?.items[1].sub == nil)
        // the moved one is a normal session, under its group; delegated rows stay out of the groups
        #expect(ids(Drawer.groups(sessions, mode: .code, by: .time, now: now, zone: utc)) == ["moved"])
        #expect(Drawer.delegated(sessions, query: "homelab")?.items.map(\.id) == ["gone"])
        #expect(Drawer.delegated([chat("c", 1)]) == nil)
    }

    @Test func sortOrdersEachGroupByActivityCreatedOrNameWithPinnedFirst() {
        var a = chat("a", at(22, 9), title: "beta")
        a.createdAt = at(1, 9)
        var b = chat("b", at(22, 8), title: "Alpha")
        b.createdAt = at(22, 7)
        var c = chat("c", at(22, 7), title: "gamma")
        c.createdAt = 0 // from before createdAt: counts its last activity
        var p = chat("p", at(10, 1), title: "zulu")
        p.pinned = true
        let list = [a, b, c, p]
        let of = { (s: SortBy) in ids(Drawer.groups(list, mode: .chat, by: .project, sort: s, now: now, zone: utc)) }
        #expect(of(.activity) == ["p", "a", "b", "c"])
        #expect(of(.created) == ["p", "b", "c", "a"])
        #expect(of(.name) == ["p", "b", "a", "c"])
        // by time on created, a lands in Older; Today stays above Older whatever the sort
        let byTime = Drawer.groups(list, mode: .chat, by: .time, sort: .created, now: now, zone: utc)
        #expect(byTime.map(\.title) == ["Pinned", "Today", "Older"])
        #expect(byTime[2].items.map(\.id) == ["a"])
        #expect(Drawer.groups(list, mode: .chat, by: .time, sort: .name, now: now, zone: utc).map(\.title) == ["Pinned", "Today"])
        #expect(SortBy.from(nil) == .activity && SortBy.from("name") == .name)
    }

    @Test func chatsGoUnderTheirProjectAndTheRestUnderChats() {
        var inP = chat("in", at(22, 9))
        inP.projectId = "p1"
        let loose = chat("loose", at(22, 10))
        let g = Drawer.groups([inP, loose], mode: .chat, by: .project, projects: [Project(id: "p1", name: "Thesis")], now: now, zone: utc)
        #expect(g.map(\.title) == ["Thesis", "Chats"])
        #expect(g[0].items.map(\.id) == ["in"])
    }

    @Test func showKeepsUnreadActiveOrPinned() {
        var unread = chat("u", at(22, 9))
        unread.meta = ["doneAt": .number(2), "seenAt": .number(1)]
        let running = Session(id: "r", title: "r", status: .running, kind: .chat, updatedAt: at(22, 8))
        let asked = chat("w", at(22, 7))
        let pinned = Session(id: "p", title: "p", kind: .chat, pinned: true, updatedAt: at(22, 6))
        let list = [unread, running, asked, pinned, chat("plain", at(22, 5))]
        let of = { (f: ShowFilter) in Set(ids(Drawer.groups(list, mode: .chat, by: .time, show: f, waiting: ["w"], now: now, zone: utc))) }
        #expect(of(.all).count == 5)
        #expect(of(.unread) == ["u"])
        #expect(of(.active) == ["r", "w"])
        #expect(of(.pinned) == ["p"])
        #expect(ShowFilter.from("bogus") == .all)
    }
}
