import Foundation
import Testing
@testable import ConclaveKit

// iPad navigation, settings and pages (#486, #494, #505, #506): sidebar meeting hint, Logs words,
// map streams, folder names and the GitHub start.
struct Parity14Tests {
    let now: Int64 = 1_000_000_000_000

    @Test func meetingSideHint() {
        var live = Meeting(id: "l")
        live.status = "live"
        var soon = Meeting(id: "s")
        soon.status = "ready"
        soon.scheduledAt = now + 42 * 60_000
        var later = Meeting(id: "x")
        later.status = "scheduled"
        later.scheduledAt = now + 2 * 3_600_000
        #expect(MeetingWords.sideHint([soon, live], now: now).live?.id == "l")
        let h = MeetingWords.sideHint([later, soon], now: now)
        #expect(h.live == nil && h.next?.id == "s")
        #expect(MeetingWords.sideHint([later], now: now).next == nil)
        #expect(MeetingWords.sideCountdown(now + 42 * 60_000, now: now) == "in 42m")
        #expect(MeetingWords.sideCountdown(now + 10_000, now: now) == "in 1m")
    }

    @Test func logsWords() throws {
        let s = try JSONDecoder().decode(LogsStatus.self, from: Data(#"{"dir":"/x","files":12,"bytes":4404019,"oldest":"2026-12-03","newest":"2026-12-14","errorsToday":1}"#.utf8))
        #expect(LogsWords.files(s) == "12 files, 4.2 MB, 2026-12-03 to 2026-12-14")
        #expect(LogsWords.files(LogsStatus()) == "No files yet")
        #expect(LogsWords.plural(1, "error") == "1 error")
        #expect(LogsWords.durationShort(3_900_000) == "1h 5m")
        var on = s
        on.debugUntil = now + 7_200_000
        #expect(LogsWords.debugHelp(on, now: now) == "More detail, to look into a problem. Off in 2h.")
        #expect(LogsWords.debugHelp(s, now: now) == "More detail, to look into a problem. It turns off on its own after 24 hours.")
        #expect(LogsWords.fileName(#"attachment; filename="conclave-logs-2026-12-14.zip""#) == "conclave-logs-2026-12-14.zip")
        #expect(LogsWords.fileName(nil) == "conclave-logs.zip")
    }

    @Test func mapStreams() {
        #expect(MapWords.streamDots(flow: 30, state: "running") == 8)
        #expect(MapWords.streamDots(flow: 30, state: "running", mode: "quiet") == 2)
        #expect(MapWords.streamDots(flow: 0, state: "running", mode: "quiet") == 1)
        #expect(MapWords.streamDots(flow: 30, state: "running", mode: "lines") == 0)
        #expect(MapWords.streamMode("quiet", reduced: true) == "lines")
        #expect(MapWords.streamMode("bogus", reduced: false) == "full")
    }

    @Test func folderNames() {
        #expect(FolderWords.folderNameOk("notes"))
        #expect(!FolderWords.folderNameOk(" "))
        #expect(!FolderWords.folderNameOk(".."))
        #expect(!FolderWords.folderNameOk("a/b"))
        let p = Project(id: "p", name: "conclave", locations: [ProjectLocation(device: "local", path: "/home/kai/conclave")])
        #expect(FolderWords.projectName([p], device: "local", "/home/kai/conclave/src") == "conclave")
        #expect(FolderWords.projectName([p], device: "d1", "/home/kai/conclave") == nil)
    }

    @Test func githubStart() {
        let link = GithubStartWords.issueLink("https://github.com/default-cybe/conclave/issues/505")
        #expect(link?.repo == "default-cybe/conclave" && link?.number == 505)
        #expect(GithubStartWords.issueLink("conclave") == nil)
        var g = FolderGit()
        g.branch = "main"
        #expect(GithubStartWords.worktreeDetail(g) == "A new branch from main, so sessions do not clash. Merge or discard it when done.")
        #expect(GithubStartWords.issueLine(GithubIssue(number: 12, title: "Fix it")) == "#12 Fix it")
        let b = GithubStartWords.repoBody(repo: "o/r", base: nil, issue: 7, device: "local", agent: "coder")
        #expect(b["issue"]?.number == 7 && b["base"] == nil && b["repo"]?.string == "o/r")
    }

    // #515: [ and ] move a task one column; nothing past either end
    @Test func boardStep() {
        #expect(BoardWords.step(.inbox, 1) == .todo)
        #expect(BoardWords.step(.review, 1) == .done)
        #expect(BoardWords.step(.done, 1) == nil)
        #expect(BoardWords.step(.inbox, -1) == nil)
        #expect(BoardWords.step(.doing, -1) == .todo)
    }

    // #517: the 3D Timeline matches the web's holo-model (hash, timeX, month ticks, links via the spine)
    @Test func holoTimeline() throws {
        #expect(abs(MemoryHolo.hash(0, 1) - 0.7682745542842895) < 1e-12)
        #expect(abs(MemoryHolo.hash(3, 2) - 0.41508878627792) < 1e-12)
        #expect(abs(MemoryHolo.hash(1234, 3) - 0.46072635636664927) < 1e-12)
        let times: [Int64] = [1000, 5000, 9000]
        #expect(MemoryHolo.timeX(times, 1000) == -900)
        #expect(MemoryHolo.timeX(times, 9000) == 900)
        #expect(MemoryHolo.timeX(times, 5000) == 0)
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        // 2025-12-15 to 2026-02-02: Jan is the year
        let ticks = MemoryHolo.monthTicks(1_765_756_800_000, 1_770_000_000_000, calendar: utc).map(\.label)
        #expect(ticks == ["2026", "Feb 26"])
        let g = try JSONDecoder().decode(MemoryGraph.self, from: Data(#"{"nodes":[{"id":"a","area":"Work","degree":3,"at":1000},{"id":"b","area":"Work","degree":1,"at":5000},{"id":"c","area":"Home","degree":1,"at":9000},{"id":"d","area":"Home"}],"edges":[[0,1,0],[0,2,0]],"labels":["about"]}"#.utf8))
        let h = MemoryHolo.timeline(g)
        #expect(h.timeline && h.areas.count == 2)
        #expect(h.pos[0].x == -900 && h.pos[2].x == 900)
        // undated waits just before the start
        #expect(h.pos[3].x < -970 && h.pos[3].x >= -1010)
        let cross = MemoryHolo.link(h, g, 0, 2)
        #expect(cross.count == 9 && abs(cross[4].y) < abs(h.pos[0].y) + abs(h.pos[2].y))
        #expect(MemoryHolo.link(h, g, 0, 1).count == 2)
    }

    // #511: Ask the agent's message and line match the web's run.ts agentMessage and AgentPanel
    @Test func canvasAsk() {
        let m = CanvasWords.agentMessage("  fix it ", file: "flows/news.flow.ts", selection: [(label: "Fetch", lines: "lines 3 to 9")], error: "a\nb\nc\nd\ne\nf\ng")
        #expect(m == "Canvas: I am editing flows/news.flow.ts. Edit that file to do what I ask; keep it a valid flow.\nSelected: Fetch (lines 3 to 9).\nThe last run failed: a\nb\nc\nd\ne\nf\n\nfix it")
        #expect(CanvasWords.agentMessage("x", file: "wf.js").hasPrefix("Canvas: I am editing wf.js. Edit that file to do what I ask; keep it a valid workflow script.\n\nx"))
        #expect(CanvasWords.agentWith(file: "flows/a.flow.ts", label: "Fetch", error: true) == "With flows/a.flow.ts, Fetch, the last error")
        #expect(CanvasWords.agentWith(file: "flows/a.flow.ts", label: nil, error: false) == "With flows/a.flow.ts")
    }

    // #514: the editor's other fields read a routine and write what the hub's cleanExtra takes
    @Test func routineForm() throws {
        let r = try JSONDecoder().decode(Routine.self, from: Data(#"{"id":"r1","name":"N","schedule":"0 9 * * *","mode":"chat","sessionPolicy":"reuse","notify":"always","allow":["Bash(ls)"],"timeoutMin":15,"maxCostUsd":2.5,"webhookSecret":"s","watch":{"url":"x"}}"#.utf8))
        let f = RoutineForm(r)
        #expect(f.mode == "chat" && f.sessionPolicy == "reuse" && f.notify == "always" && f.onApproval == "deny")
        #expect(f.allow == "Bash(ls)" && f.timeout == "15" && f.cost == "2.5" && r.isWatch)
        var g = f
        g.allow = " a \n\na\nb "
        g.cost = ""
        let b = g.body()
        #expect(b["allow"] == .array([.string("a"), .string("b")]))
        #expect(b["maxCostUsd"] == .string("") && b["timeoutMin"] == .number(15))
        #expect(RoutineForm.sessions(watch: true).count == 2 && RoutineForm.sessions(watch: false).last?.label == "Post into the Assistant chat")
        #expect(RoutineForm.webhook(r, hub: "https://h/") == "curl -X POST 'https://h/api/routines/r1/trigger?secret=s'")
    }

    // #514: the day axis expands the schedule like the web's lib/schedule.ts occurrencesToday and DayAxis dayMarks
    @Test func routineDay() throws {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let start: Int64 = 1_765_756_800_000 // 2025-12-15 00:00 UTC, a Monday
        let h: Int64 = 3_600_000
        #expect(RoutineDay.occurrencesToday("0 9,17 * * 1-5", now: start + 12 * h, calendar: cal) == [start + 9 * h, start + 17 * h])
        #expect(RoutineDay.occurrencesToday("0 9 * * 0,6", now: start + 12 * h, calendar: cal).isEmpty)
        #expect(RoutineDay.occurrencesToday("*/30 8 * * 7-7", now: start, calendar: cal).isEmpty)
        #expect(RoutineDay.occurrencesToday("15 */6 * * *", now: start, calendar: cal) == [0, 6, 12, 18].map { start + $0 * h + 15 * 60_000 })
        #expect(RoutineDay.occurrencesToday("@every 6h", now: start, anchor: start + 2 * h, calendar: cal) == [2, 8, 14, 20].map { start + $0 * h })
        #expect(RoutineDay.occurrencesToday("@once 2025-12-15T09:30", now: start, calendar: cal) == [start + 9 * h + 30 * 60_000])
        #expect(RoutineDay.occurrencesToday("bad", now: start, calendar: cal).isEmpty && RoutineDay.everyMs("@every 30m") == 1_800_000)

        let r = try JSONDecoder().decode(Routine.self, from: Data(#"{"id":"r1","name":"N","schedule":"0 9,17 * * *","enabled":true,"lastRunAt":1765789200000}"#.utf8))
        let now = start + 12 * h
        // runs not loaded: the last run (09:00) filled, 17:00 hollow
        #expect(RoutineDay.marks([r], now: now, calendar: cal).map(\.kind) == [.done, .scheduled])
        let run = try JSONDecoder().decode(RoutineRun.self, from: Data(#"{"id":"x","status":"error","startedAt":1765789200000}"#.utf8))
        #expect(RoutineDay.marks([r], runs: ["r1": [run]], now: now, calendar: cal).map(\.kind) == [.failed, .scheduled])
        var t = r
        t.schedule = "@every 1h"
        let ticks = RoutineDay.marks([t], now: now, calendar: cal)
        #expect(ticks.count == 24 && ticks.allSatisfy { $0.kind == .tick })
    }
}
