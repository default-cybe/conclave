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
}
