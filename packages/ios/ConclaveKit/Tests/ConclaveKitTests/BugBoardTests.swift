import Foundation
import Testing
@testable import ConclaveKit

// The Bug dashboard: the hub's answer, and its counts, filters, search and order (web BugDashboard.tsx).
struct BugBoardTests {
    private func bug(_ fields: [String: Any]) throws -> SecurityBug {
        try JSONDecoder().decode(SecurityBug.self, from: JSONSerialization.data(withJSONObject: ["id": "b", "status": "reported", "severity": "high"].merging(fields) { $1 }))
    }

    @Test func readsTheHubsBugsAndTellsAHubWithoutThem() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"items":[{"id":"b1","title":"T","cvss":null,"url":"https://a.test/1","reportedAt":"2026-12-01","later":1},{"title":"no id"}]}"#)
        let bugs = try await hub.client().bugs()
        #expect(hub.take()?.path == "/api/bugs")
        #expect(bugs.map(\.id) == ["b1"] && bugs[0].cvss == nil && bugs[0].reportedAt == "2026-12-01")
        hub.enqueue(#"{"error":"not found"}"#, status: 404)
        do {
            _ = try await hub.client().bugs()
            Issue.record("a 404 must throw")
        } catch { #expect(ReviewSupport.missing(error)) }
    }

    @Test func sortsByStatusThenWorstAndPutsUnknownWordsLast() throws {
        let list = try [bug(["id": "new", "status": "later", "severity": "medium"]), bug(["id": "closed", "status": "closed", "severity": "critical"]), bug(["id": "low", "severity": "low"]),
                        bug(["id": "h7", "cvss": 7.0]), bug(["id": "h"]), bug(["id": "h8", "cvss": 8.1]), bug(["id": "todo", "status": "to-report", "severity": "unknown"])]
        #expect(BugBoard.sorted(list).map(\.id) == ["todo", "h8", "h7", "h", "low", "closed", "new"])
        #expect(BugBoard.sorted(list, by: .severity).map(\.id) == ["closed", "h8", "h7", "h", "new", "low", "todo"])
    }

    @Test func latestReportedComesFirstAndNotReportedLast() throws {
        let list = try [bug(["id": "none"]), bug(["id": "old", "reportedAt": "2026-08-14"]), bug(["id": "new", "reportedAt": "2026-12-15"])]
        #expect(BugBoard.sorted(list, by: .reported).map(\.id) == ["new", "old", "none"])
    }

    @Test func everyWordOfTheSearchMustMatch() throws {
        let b = try bug(["title": "Reset link stays valid", "target": "Portal", "vendor": "Initech", "cwe": "CWE-640", "ref": "INI-882", "note": "secret"])
        for q in ["", "  ", "portal RESET", "initech cwe-640", "ini-882"] { #expect(BugBoard.matches(b, q), "\(q)") }
        #expect(!BugBoard.matches(b, "portal cookie") && !BugBoard.matches(b, "secret"))
        #expect(try BugBoard.shown([b, bug(["id": "y", "status": "fixed"])], status: "reported", query: "reset", by: .status).map(\.id) == ["b"])
    }

    @Test func countsAndSummary() throws {
        let list = try ["accepted", "to-report", "fixed", "to-report"].map { try bug(["status": $0]) }
        #expect(BugBoard.filters(list).map { "\($0.label) \($0.count)" } == ["All 4", "To report 2", "Accepted 1", "Fixed 1"])
        #expect(BugBoard.summary(list) == "4 bugs, 1 with a vendor, 2 to report")
        #expect(BugBoard.summary([list[2]]) == "1 bug, 0 with vendors, 0 to report")
    }

    @Test func onlyHttpsOpens() throws {
        let b = try bug(["url": "https://bugs.acme.test/1", "cvss": 9])
        #expect(BugBoard.link(b)?.absoluteString == "https://bugs.acme.test/1" && BugBoard.reference(b) == "bugs.acme.test" && BugBoard.cvss(b) == "9.0")
        #expect(try BugBoard.reference(bug(["url": "https://bugs.acme.test/1", "ref": "A-1"])) == "A-1")
        for u in ["", "http://a.test", "javascript:alert(1)", "https://", "not a url"] { #expect(try BugBoard.link(bug(["url": u])) == nil, "\(u)") }
    }

    @Test func searchFindsThePageWhileSecurityIsOn() {
        #expect(Palette.pages(member: true, meetings: false).contains { $0.page == "bugs" })
        #expect(!Palette.pages(member: false, meetings: true, security: false).contains { $0.page == "bugs" })
    }
}
