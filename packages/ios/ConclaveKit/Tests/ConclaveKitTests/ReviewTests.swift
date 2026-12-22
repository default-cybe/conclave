import Foundation
import Testing
@testable import ConclaveKit

// The Security review desk: hub API, report imports (packages/web/test/review-imports.test.ts),
// the cross-project views (hubRows.ts, graphModel.ts) and the local tools.
struct ReviewTests {
    static func row(_ id: String, _ s: String = "s1", title: String = "T", state: ReviewState = .partial, location: String = "a.ts:1",
                    cwd: String = "/w/p", device: String = "d1", at: Int64 = 1, fix: String = "", revision: Int = 0) -> ReviewRow {
        ReviewRow(id: id, sessionId: s, sessionTitle: s, device: device, cwd: cwd, createdAt: at, title: title, state: state, location: location, fix: fix, revision: revision)
    }

    // MARK: - Client

    @Test func readsAPageWithCursorAndSession() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"items":[{"id":"m1","sessionId":"s1","state":"confirmed","createdAt":5,"revision":3},{"id":"","sessionId":"s1"},{"sessionId":"s2"},{"id":"m2","sessionId":"s1","state":"new"}],"next":"c2"}"#)
        let page = try await hub.client().reviewFindings(cursor: "c1", sessionId: "s1")
        #expect(page.items.map(\.id) == ["m1", "m2"])
        #expect(page.items[0].state == .confirmed && page.items[0].revision == 3)
        // an unknown state reads partial
        #expect(page.items[1].state == .partial)
        #expect(page.next == "c2")
        let req = try #require(hub.take())
        #expect(req.path == "/api/review/findings")
        #expect(req.query("cursor") == "c1")
        #expect(req.query("sessionId") == "s1")
    }

    @Test func patchSendsRevisionAndMaps409() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"id":"m1","sessionId":"s1","note":"n","fix":"f","revision":4}"#)
        let saved = try await hub.client().saveReviewFinding("m1", ReviewPatch(note: "n", fix: "f", revision: 3))
        #expect(saved.revision == 4)
        let req = try #require(hub.take())
        #expect(req.method == "PATCH" && req.path == "/api/review/findings/m1")
        #expect(req.json?["revision"]?.number == 3)
        hub.enqueue(#"{"error":"stale"}"#, status: 409)
        do {
            _ = try await hub.client().saveReviewFinding("m1", ReviewPatch(note: "", fix: "", revision: 1))
            Issue.record("expected 409")
        } catch { #expect(ReviewSupport.stale(error)) }
        hub.enqueue("not found", status: 404)
        do { _ = try await hub.client().reviewFindings() } catch { #expect(ReviewSupport.missing(error)) }
    }

    @Test func refusesOverlongNotesBeforeSending() async {
        let hub = MockHub()
        await #expect(throws: ConclaveAPIError.self) {
            _ = try await hub.client().saveReviewFinding("m1", ReviewPatch(note: String(repeating: "x", count: 4001), fix: "", revision: 0))
        }
        #expect(hub.take() == nil)
    }

    // MARK: - Imports

    static let sarif = #"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Semgrep","rules":[{"id":"r1","shortDescription":{"text":"SQL injection"}}]}},"results":[{"ruleId":"r1","level":"error","message":{"text":"Tainted {0}","arguments":["id"]},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"src/db.ts"},"region":{"startLine":12}}}]},{"ruleId":"r1","kind":"pass","message":{"text":"ok"}}]}]}"#

    @Test func readsSarif() throws {
        let r = try ReviewImports.parse(Self.sarif)
        #expect(r.format == .sarif)
        #expect(r.items.count == 2)
        #expect(r.items[0].state == .review)
        #expect(r.items[0].location?.contains("src/db.ts") == true)
        #expect(r.items[1].state == .passed)
    }

    @Test func refusesBadSarifAndPrettyPrinted() {
        #expect(throws: ReviewImportError.self) { try ReviewImports.parse(#"{"version":"2.0.0","runs":[]}"#) }
        // line 1 must be JSON on its own, as imports.ts
        #expect(throws: ReviewImportError.self) { try ReviewImports.parse("{\n\"version\":\"2.1.0\",\"runs\":[]}") }
    }

    @Test func garakKeepsAggregatesAndDropsPrompts() throws {
        let text = [
            #"{"entry_type":"start_run setup","plugins.probe_spec":"dan"}"#,
            #"{"entry_type":"attempt","prompt":"SECRET_PROMPT","outputs":["SECRET_OUTPUT"]}"#,
            #"{"entry_type":"eval","probe":"dan.Dan_11_0","detector":"dan.DAN","passed":8,"fails":2,"nones":1,"total_evaluated":10,"total_processed":11}"#,
        ].joined(separator: "\n")
        let r = try ReviewImports.parse(text)
        #expect(r.format == .garak)
        #expect(!String(describing: r).contains("SECRET"))
        #expect(throws: ReviewImportError.self) { try ReviewImports.parse(#"{"entry_type":"attempt","prompt":"x"}"#) }
    }

    @Test func readsKtap() throws {
        let r = try ReviewImports.parse("KTAP version 1\n1..3\nok 1 a\nnot ok 2 b\nok 3 c # SKIP no hw\n")
        #expect(r.format == .ktap)
        #expect(r.items.map(\.state) == [.passed, .review, .unscored])
    }

    @Test func refusesOverTwoMiB() {
        let big = Data(repeating: 0x20, count: ReviewImports.Limits.bytes + 1)
        #expect(throws: ReviewImportError.self) { try ReviewImports.parse(data: big) }
    }

    // MARK: - Desk

    @Test func draftFencesUntrustedText() {
        let item = ReviewDesk.Item(key: "f:m1", title: "# x\n- y", state: "confirmed", tone: .ok, detail: "```\nbreak\n```", location: "a.ts:1")
        let md = ReviewDesk.draft(project: "p", findings: [item], imported: nil, notes: ["f:m1": .init(note: "n", fix: "f")])
        #expect(md.contains("### # x - y"))
        #expect(md.contains("````text"))
        #expect(md.contains("Remediation:"))
        #expect(ReviewDesk.draftName("my proj/x") == "review-draft-my-proj-x.md")
    }

    @Test func chatOpensWhenSomethingWaits() {
        #expect(ReviewDesk.needsChat(asks: 1, queued: 0, status: .idle))
        #expect(ReviewDesk.needsChat(asks: 0, queued: 0, status: .waitingApproval))
        #expect(!ReviewDesk.needsChat(asks: 0, queued: 0, status: .running))
        #expect(ReviewDesk.shown(.split, roomy: false) == .chat)
    }

    // MARK: - Board

    @Test func filtersByProjectStateAndHidesIncognito() {
        let rows = [Self.row("a", state: .confirmed), Self.row("b", "s2", cwd: "/w/q"), Self.row("c", "s3")]
        let seen = ReviewBoard.visible(rows) { $0 == "s3" }
        #expect(seen.map(\.id) == ["a", "b"])
        var f = ReviewBoard.Filter()
        f.project = rows[1].projectKey
        #expect(ReviewBoard.pick(seen, f).map(\.id) == ["b"])
        f = .init()
        f.state = .confirmed
        #expect(ReviewBoard.pick(seen, f).map(\.id) == ["a"])
        // same folder on another device is another project
        #expect(ReviewBoard.projects([Self.row("x"), Self.row("y", device: "d2")]).count == 2)
    }

    @Test func assetsStripLinesAndKeepUnknownApart() {
        #expect(ReviewBoard.resource("src/a.ts:12:4") == "src/a.ts")
        #expect(ReviewBoard.resource("https://x.dev/a#L3") == "https://x.dev/a")
        #expect(ReviewBoard.resource("src/a.ts#L3-L9") == "src/a.ts")
        let g = ReviewBoard.assetGroups([Self.row("a", location: "a.ts:1"), Self.row("b", location: "a.ts:9"), Self.row("c", location: ""), Self.row("d", location: " ")])
        #expect(g[0].assets.count == 1 && g[0].assets[0].rows.count == 2)
        #expect(g[0].unknown.count == 2)
    }

    @Test func compareSaysNotSeenAndHandlesDuplicates() {
        let a = [Self.row("1", title: "XSS", location: "a:1"), Self.row("2", title: "Old", location: "b:1"), Self.row("3", title: "xss ", location: "a:1")]
        let b = [Self.row("4", "s2", title: "XSS", state: .confirmed, location: "a:1", at: 9), Self.row("5", "s2", title: "New", location: "c:1")]
        let c = ReviewBoard.compare(a, b, completeA: true, completeB: false)
        #expect(c.both.count == 1 && c.both[0].a.count == 2 && c.both[0].moved)
        #expect(c.added.map(\.title) == ["New"])
        #expect(c.notSeen.map(\.title) == ["Old"])
        #expect(c.partial)
    }

    @Test func revisionsNeverGoBackAndConflictsKeepTyping() {
        let old = Self.row("a", revision: 3)
        #expect(ReviewBoard.merge(old, Self.row("a", revision: 2)).revision == 3)
        var d = ReviewBoard.Draft(Self.row("a", revision: 1))
        d.note = "mine"
        let live = Self.row("a", revision: 2)
        #expect(d.conflict(live))
        let r = d.rebased(live)
        #expect(r.rev == 2 && r.note == "mine" && !r.conflict(live))
    }

    @Test func graphLinksOnlyRecordedRelations() {
        let rows = [Self.row("a", location: "x.ts:1", fix: "Escape it"), Self.row("b", location: "x.ts:2", fix: "Escape  it"),
                    Self.row("c", location: "", fix: "solo")]
        let g = ReviewBoard.graph(rows, collapsed: [])
        #expect(g.nodes.filter { $0.kind == .project }.count == 1)
        // two recorded locations, two assets (web graphModel.ts keys on the full location); no location, no asset
        #expect(g.nodes.filter { $0.kind == .asset }.count == 2)
        #expect(g.nodes.filter { $0.kind == .fix }.count == 1)
        // no finding to finding wire
        let findings = Set(g.nodes.filter { $0.kind == .finding }.map(\.id))
        #expect(!g.edges.contains { findings.contains($0.from) && findings.contains($0.to) })
        let folded = ReviewBoard.graph(rows, collapsed: [g.nodes[0].id])
        #expect(folded.nodes.count == 1 && folded.nodes[0].collapsed)
    }

    // MARK: - Tools

    @Test func toolsStayBounded() throws {
        #expect(try ReviewTools.formatJson(#"{"b":1,"a":[]}"#).get() == "{\n  \"b\": 1,\n  \"a\": []\n}")
        #expect(try ReviewTools.formatJson(#"{ "a" : "x y" }"#, indent: 0).get() == #"{"a":"x y"}"#)
        if case .success = ReviewTools.formatJson("{") { Issue.record("bad JSON passed") }
        let t = try ReviewTools.convertTime("1700000000", zone: TimeZone(identifier: "UTC")!).get()
        #expect(t.iso == "2023-11-14T22:13:20.000Z" && t.millis == 1_700_000_000_000)
        let rows = try ReviewTools.sideBySide("a\nb\nc", "a\nx\nc").get()
        #expect(rows.map(\.kind) == [.same, .changed, .same])
        if case .success = ReviewTools.sideBySide(String(repeating: "\n", count: 500), "") { Issue.record("line cap missed") }
    }
}
