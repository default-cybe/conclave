import Foundation
import Testing
@testable import ConclaveKit

// PR #545 review: routine limits and resets, the zone of a routine's day, run reloads, the logs
// zip's name, owner menus, the GitHub start's picks, Add as project and the canvas's failed block.
struct Parity14ReviewTests {
    let start: Int64 = 1_765_756_800_000 // 2025-12-15 00:00 UTC, a Monday
    let h: Int64 = 3_600_000

    var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    func routine(_ json: String) throws -> Routine { try JSONDecoder().decode(Routine.self, from: Data(json.utf8)) }

    // a 0.5 minute timeout and a decimal-pad "2,50" survive; a limit that does not read stops Save
    @Test func routineLimitsKeepFractions() throws {
        let r = try routine(#"{"id":"r1","name":"N","schedule":"0 9 * * *","timeoutMin":0.5,"maxCostUsd":2.5}"#)
        var f = RoutineForm(r)
        #expect(f.timeout == "0.5" && f.cost == "2.5")
        #expect(f.body()["timeoutMin"] == .number(0.5))
        f.cost = "2,50"
        #expect(f.body(locale: Locale(identifier: "de_DE"))["maxCostUsd"] == .number(2.5))
        #expect(f.limitError(locale: Locale(identifier: "de_DE")) == nil)
        f.cost = "abc"
        #expect(f.limitError() != nil && f.body()["maxCostUsd"] == nil)
        f.cost = "0"
        #expect(f.limitError() != nil)
        f.cost = "1001"
        #expect(f.limitError() != nil)
        f.cost = " "
        #expect(f.limitError() == nil && f.body()["maxCostUsd"] == .string(""))
    }

    // a cleared folder or Default model goes as null on update, so the hub drops the old one
    @Test func routineSaveResets() throws {
        let r = try routine(#"{"id":"r1","name":"N","schedule":"0 9 * * *","model":"openai/gpt","cwd":"/w"}"#)
        var f = RoutineForm(r)
        f.model = ""
        let up = f.saveBody(name: " N ", schedule: "0 9 * * *", prompt: "p", agent: "assistant", device: "local", cwd: "  ", update: true)
        #expect(up["cwd"] == .null && up["model"] == .null && up["name"] == .string("N"))
        let made = f.saveBody(name: "N", schedule: "0 9 * * *", prompt: "p", agent: "assistant", device: "local", cwd: "", update: false)
        #expect(made["cwd"] == nil && made["model"] == nil)
        f.model = "openai/gpt"
        let kept = f.saveBody(name: "N", schedule: "0 9 * * *", prompt: "p", agent: "assistant", device: "local", cwd: "/w", update: true)
        #expect(kept["cwd"] == .string("/w") && kept["model"] == .string("openai/gpt"))
    }

    // the preview reads the line in the picked zone
    @Test func previewSendsZone() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"next":[]}"#)
        hub.enqueue(#"{"next":[]}"#)
        let c = hub.client()
        _ = try await c.previewSchedule("0 9 * * *", timezone: "Asia/Tokyo")
        _ = try await c.previewSchedule("0 9 * * *")
        #expect(hub.requests[0].query("timezone") == "Asia/Tokyo" && hub.requests[0].query("schedule") == "0 9 * * *")
        #expect(hub.requests[1].query("timezone") == nil)
    }

    // 09:00 in New York is 14:00 UTC; 09:00 in Tokyo is 00:00 UTC on the same day
    @Test func dayAxisReadsTheRoutinesZone() throws {
        let ny = try routine(#"{"id":"a","name":"A","schedule":"0 9 * * *","timezone":"America/New_York","enabled":true}"#)
        #expect(RoutineDay.marks([ny], runs: ["a": []], now: start + 2 * h, calendar: utc).map(\.at) == [start + 14 * h])
        let tokyo = try routine(#"{"id":"b","name":"B","schedule":"0 9,20 * * *","timezone":"Asia/Tokyo","enabled":true}"#)
        #expect(RoutineDay.scheduled(tokyo, now: start + 2 * h, calendar: utc) == [start, start + 11 * h])
        let local = try routine(#"{"id":"c","name":"C","schedule":"0 9 * * *","timezone":"UTC","enabled":true}"#)
        #expect(RoutineDay.scheduled(local, now: start, calendar: utc) == [start + 9 * h])
    }

    // runs read again for a changed routine, a running run, or a scheduled time that passed
    @Test func runsReloadOnRunState() throws {
        let r = try routine(#"{"id":"r1","name":"N","schedule":"0 9,17 * * *","enabled":true,"lastRunAt":1765789200000}"#)
        let now = start + 12 * h
        #expect(RoutineDay.runsToLoad([r], runs: [:], read: [:], now: now, calendar: utc) == ["r1"])
        let seen = ["r1": RoutineDay.RunsRead(stamp: RoutineDay.stamp(r), at: start + 10 * h)]
        let done = try JSONDecoder().decode(RoutineRun.self, from: Data(#"{"id":"x","status":"ok","startedAt":1765789200000}"#.utf8))
        #expect(RoutineDay.runsToLoad([r], runs: ["r1": [done]], read: seen, now: now, calendar: utc).isEmpty)
        let running = try JSONDecoder().decode(RoutineRun.self, from: Data(#"{"id":"x","status":"running","startedAt":1765789200000}"#.utf8))
        #expect(RoutineDay.runsToLoad([r], runs: ["r1": [running]], read: seen, now: now, calendar: utc) == ["r1"])
        // 17:00 passed since the read at 10:00
        #expect(RoutineDay.runsToLoad([r], runs: ["r1": [done]], read: seen, now: start + 18 * h, calendar: utc) == ["r1"])
        var ran = r
        ran.lastRunAt = start + 17 * h
        #expect(RoutineDay.runsToLoad([ran], runs: ["r1": [done]], read: seen, now: now, calendar: utc) == ["r1"])
    }

    // the hub's name for the zip never leaves the folder
    @Test func logsZipName() {
        #expect(LogsWords.fileName(#"attachment; filename="../../Library/Preferences/x.plist""#) == "x.plist")
        #expect(LogsWords.fileName(#"attachment; filename="..""#) == "conclave-logs.zip")
        #expect(LogsWords.fileName(#"attachment; filename="a\..\b.zip""#) == "b.zip")
        #expect(LogsWords.fileName(#"attachment; filename=".hidden""#) == "conclave-logs.zip")
        #expect(LogsWords.fileName(#"attachment; filename="conclave-logs-2026-12-14.zip""#) == "conclave-logs-2026-12-14.zip")
    }

    // owner menus wait for /api/me to say owner
    @Test func ownerOnlyWhenKnown() {
        #expect(!Me.isOwner(nil))
        #expect(!Me.isOwner(Me(role: "member")))
        #expect(Me.isOwner(Me(role: "owner")))
    }

    // another repository drops the old branches and issues; a late answer for it is dropped too
    @Test func repoSwitchDropsOldLists() {
        var g = RepoChoice()
        g.pick(GithubRepo(fullName: "o/a", defaultBranch: "main"))
        g.loaded("o/a", branches: ["main", "dev"], issues: [GithubIssue(number: 1, title: "A")])
        g.base = "dev"
        g.issue = g.issues.first
        g.pick(GithubRepo(fullName: "o/b"))
        #expect(g.branches.isEmpty && g.issues.isEmpty && g.base == nil && g.issue == nil)
        g.loaded("o/a", branches: ["late"], issues: [GithubIssue(number: 9)])
        #expect(g.branches.isEmpty && g.issues.isEmpty)
        g.loaded("o/b", branches: ["trunk"])
        #expect(g.branches == ["trunk"])
        g.pick(nil)
        #expect(g.repo == nil && g.branches.isEmpty)
    }

    // a pasted issue link picks the repository and the issue Start sends
    @Test func pastedIssueLink() {
        var g = RepoChoice()
        let repos = [GithubRepo(fullName: "Default-Cybe/Conclave", defaultBranch: "main")]
        let bad = g.paste("not a link", repos: repos)
        #expect(!bad)
        let ok = g.paste("https://github.com/default-cybe/conclave/issues/505", repos: repos)
        #expect(ok)
        #expect(g.repo?.fullName == "Default-Cybe/Conclave" && g.issue?.number == 505)
        g.loaded("Default-Cybe/Conclave", issues: [GithubIssue(number: 505, title: "Code session start options")])
        #expect(g.issue?.title == "Code session start options")
        let body = GithubStartWords.repoBody(repo: g.repo!.fullName, base: g.base, issue: g.issue?.number, device: "local", agent: "coder")
        #expect(body["issue"]?.number == 505 && body["repo"]?.string == "Default-Cybe/Conclave")
        // a link of a repository the token does not list still picks it
        let other = g.paste("https://github.com/x/y/issues/2", repos: repos)
        #expect(other)
        #expect(g.repo?.fullName == "x/y" && g.issue?.number == 2)
    }

    // Add and select names a project only while the folder is in none
    @Test func addProjectRechecksMembership() {
        let p = Project(id: "p", name: "conclave", locations: [ProjectLocation(device: "local", path: "/home/kai/conclave")])
        #expect(FolderWords.addProjectName(" notes ", projects: [p], device: "local", "/home/kai/notes") == "notes")
        #expect(FolderWords.addProjectName("old", projects: [p], device: "local", "/home/kai/conclave/src") == nil)
        #expect(FolderWords.addProjectName("  ", projects: [], device: "local", "/x") == nil)
        #expect(FolderWords.addProjectName(nil, projects: [], device: "local", "/x") == nil)
    }

    // the card follows the failed block tapped, not only the first
    @Test func failedCardFollowsSelection() throws {
        let g = try JSONDecoder().decode(WorkflowGraph.self, from: Data(#"{"nodes":[{"id":"a"},{"id":"b"},{"id":"c"}]}"#.utf8))
        let runs: [String: CanvasWords.NodeRun] = ["a": .init(state: "failed", error: "A"), "b": .init(state: "done"), "c": .init(state: "failed", error: "C")]
        #expect(CanvasWords.firstFailed(g, runs)?.node.id == "a")
        #expect(CanvasWords.firstFailed(g, runs, selected: "c")?.run.error == "C")
        #expect(CanvasWords.firstFailed(g, runs, selected: "b")?.node.id == "a")
    }
}
