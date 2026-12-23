import Foundation
import Testing
@testable import ConclaveKit

// Security projects: the hub API (core client/security-projects.ts) and the pages' logic (web features/review/projects.ts).
struct SecurityProjectTests {
    static func row(_ id: String, _ s: String = "s1", title: String = "T", state: ReviewState = .partial, location: String = "a.ts:1", at: Int64 = 1,
                    severity: String? = nil, cwe: String? = nil, entry: String? = nil, status: ReviewStatus = .open) -> ReviewRow {
        var r = ReviewTests.row(id, s, title: title, state: state, location: location, at: at)
        r.severity = severity
        r.cwe = cwe
        r.entry = entry
        r.status = status
        return r
    }

    // MARK: - Client

    @Test func readsAFullProject() async throws {
        let hub = MockHub()
        hub.enqueue("""
        {"project":{"id":"p1","name":"Acme","device":"d1","cwd":"~/hunts/acme","brief":"b","inbox":"","archived":false,"updatedAt":7},
         "scope":{"state":"ok","why":"","inScope":["a.test"],"outOfScope":["b.test"],"lab":[],"expires":"2099-01-01"},
         "sessions":[{"id":"s1","title":"Hunt","status":"running","model":"x/m","updatedAt":5,"findings":1},{"title":"no id"}],
         "findings":[{"id":"m1","sessionId":"s1","state":"confirmed","status":"dismissed","statusReason":"dup","entry":"GET /a","cwe":"CWE-79","severity":"high"}],
         "more":true,"surface":[{"sessionId":"s1","createdAt":1,"entries":[{"entry":"GET /a","where":"a.ts:1"}]}],
         "sweeps":[{"huntClass":"missing-auth","sites":3,"checked":2,"leads":1,"sessionId":"s1","at":1}],
         "bugs":[{"id":"b1","title":"B","target":"acme","status":"reported","severity":"high","cvss":8.1}],
         "tests":[{"entry":"GET /a","weakness":"CWE-79","role":"","result":"clean","evidence":"e","sessionId":"s1","at":2},{"entry":"GET /b","result":"new"}],
         "retests":[{"id":"r1","subject":"m1","result":"fixed","evidence":"e","at":3}],
         "logins":[{"id":"l1","label":"viewer","hosts":["a.test"],"username":"u","headers":["Cookie"],"password":true}]}
        """)
        let d = try await hub.client().securityProject("p1")
        #expect(d.project.name == "Acme" && d.project.updatedAt == 7 && d.project.inbox == "")
        #expect(d.scope.state == .ok && d.scope.inScope == ["a.test"])
        #expect(d.sessions.map(\.id) == ["s1"])
        #expect(d.findings[0].status == .dismissed && d.findings[0].statusReason == "dup" && d.findings[0].severity == "high")
        #expect(d.more && d.surface[0].entries[0].place == "a.ts:1" && d.sweeps[0].checked == 2 && d.bugs[0].cvss == 8.1)
        // a result this app does not know reads unclear
        #expect(d.tests?.map(\.result) == [.clean, .unclear])
        #expect(d.retests?.first?.result == .fixed)
        #expect(d.logins?.first?.password == true && d.logins?.first?.headers == ["Cookie"])
        #expect(hub.take()?.path == "/api/security/projects/p1")
    }

    @Test func readsAnOlderHubsProject() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"project":{"id":"p1","name":"Acme"},"findings":[{"id":"m1","sessionId":"s1"}],"sessions":[]}"#)
        let d = try await hub.client().securityProject("p1")
        // not sent is not the same as none: these parts stay off the page
        #expect(d.tests == nil && d.retests == nil && d.logins == nil && d.project.inbox == nil)
        #expect(d.scope.state == .offline && d.bugs.isEmpty)
        #expect(d.findings[0].status == .open && d.findings[0].cwe == nil)
    }

    @Test func listsProjectsAndTellsAHubWithoutThem() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"items":[{"id":"p1","name":"Acme","sessions":2,"confirmed":1,"entries":4,"lastAt":9},{"name":"no id"}]}"#)
        let l = try await hub.client().securityProjects()
        #expect(l.map(\.id) == ["p1"])
        #expect(l[0].sessions == 2 && l[0].entries == 4 && l[0].partial == 0)
        hub.enqueue("not found", status: 404)
        do {
            _ = try await hub.client().securityProjects()
            Issue.record("expected 404")
        } catch { #expect(ReviewSupport.missing(error)) }
    }

    @Test func aPatchSendsOnlyItsFieldsAndMaps409() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"error":"This project changed since you read it"}"#, status: 409)
        do {
            _ = try await hub.client().updateSecurityProject("p1", SecurityProjectPatch(brief: "", updatedAt: 7))
            Issue.record("expected 409")
        } catch { #expect(ReviewSupport.stale(error)) }
        let req = try #require(hub.take())
        #expect(req.method == "PATCH" && req.path == "/api/security/projects/p1")
        #expect(req.json?["brief"]?.string == "" && req.json?["updatedAt"]?.number == 7)
        #expect(req.json?["name"] == nil && req.json?["archived"] == nil && req.json?["inbox"] == nil)
    }

    @Test func aFindingIsClosedWithItsReason() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"id":"m1","sessionId":"s1","revision":4,"status":"dismissed","statusReason":"dup"}"#)
        let saved = try await hub.client().saveReviewFinding("m1", ReviewPatch(note: "n", fix: "", revision: 3, status: .dismissed, statusReason: "dup"))
        #expect(saved.status == .dismissed)
        let req = try #require(hub.take())
        #expect(req.json?["status"]?.string == "dismissed" && req.json?["statusReason"]?.string == "dup")
        // a note alone names no status, so an older hub reads what it always did
        hub.enqueue(#"{"id":"m1","sessionId":"s1","revision":5}"#)
        _ = try await hub.client().saveReviewFinding("m1", ReviewPatch(note: "n", fix: "", revision: 4))
        let note = try #require(hub.take())
        #expect(note.json?["status"] == nil && note.json?["statusReason"] == nil)
    }

    @Test func anUntouchedSecretIsLeftOutOfTheRequest() throws {
        let keys = { (i: SecurityLoginInput) in try JSONSerialization.jsonObject(with: JSONEncoder().encode(i)) as? [String: Any] ?? [:] }
        let kept = try keys(SecurityLoginInput(label: "viewer", hosts: ["a.test"]))
        #expect(Set(kept.keys) == ["label", "hosts", "username"])
        #expect(try keys(SecurityLoginInput(label: "v", hosts: [], password: .remove))["password"] is NSNull)
        let set = try keys(SecurityLoginInput(label: "v", hosts: [], password: .set("pw"), headers: [:]))
        #expect(set["password"] as? String == "pw" && (set["headers"] as? [String: Any])?.isEmpty == true)
    }

    @Test func aHeaderProblemNeverRepeatsWhatWasTyped() {
        #expect(SecurityProjects.headerProblem([("Cookie", "sid=1"), ("X-Bug-Bounty", "me")]) == nil)
        let pasted = SecurityProjects.headerProblem([("Cookie: sid=secret", "")])
        #expect(pasted != nil && pasted?.contains("secret") == false)
        #expect(SecurityProjects.headerProblem([("Cookie", "")]) != nil)
        #expect(SecurityProjects.headerProblem([("Cookie", "a"), ("cookie", "b")]) != nil)
    }

    // MARK: - Copies

    @Test func theCopyThatChangedLastStands() {
        let old = SecurityProject(id: "p1", name: "Old", updatedAt: 1), new = SecurityProject(id: "p1", name: "New", updatedAt: 2)
        #expect(SecurityProjects.newer(old, held: new).name == "New")
        #expect(SecurityProjects.newer(new, held: old).name == "New")
        #expect(SecurityProjects.newer(old, held: SecurityProject(id: "p2", name: "Other", updatedAt: 9)).name == "Old")
    }

    @Test func anAnswerForAnotherProjectIsRefused() {
        let d = SecurityProjectDetail(project: SecurityProject(id: "p1"))
        #expect(SecurityProjects.own(d, id: "p2", incognito: { _ in false }) == nil)
        #expect(SecurityProjects.own(d, id: "p1", incognito: { _ in false }) != nil)
    }

    // MARK: - Findings

    @Test func needsWorkIsOpenWorstFirstAndEachOnce() {
        let rows = [
            Self.row("low", title: "Low", state: .confirmed, severity: "low"), Self.row("high", title: "High", severity: "high"),
            Self.row("sure", title: "Sure", state: .confirmed, severity: "high"), Self.row("plain", title: "Plain"),
            Self.row("refuted", title: "R", state: .refuted, severity: "high"), Self.row("fixed", title: "F", severity: "high", status: .fixed),
            Self.row("then", title: "Twice", at: 1, severity: "high"), Self.row("now", title: "twice", at: 5, severity: "medium"),
        ]
        #expect(SecurityProjects.needsWork(rows).map(\.id) == ["sure", "high", "now", "low", "plain"])
        // closed in its newest record: the older one does not bring it back
        #expect(SecurityProjects.needsWork([Self.row("a", at: 1), Self.row("b", at: 2, status: .dismissed)]).isEmpty)
    }

    @Test func weaknessesComeFromTheCweOrTheTitle() {
        let rows = [Self.row("a", cwe: "CWE-79"), Self.row("b", title: "IDOR (cwe-639)", severity: "high"), Self.row("c"),
                    Self.row("d", state: .refuted, cwe: "CWE-22"), Self.row("e", severity: "high", cwe: "CWE-862", status: .fixed)]
        #expect(SecurityProjects.weaknesses(rows).map(\.cwe) == ["CWE-639", "CWE-79", "CWE-862", nil])
    }

    // MARK: - Entry points

    @Test func oneEntryPointWhateverItsParametersAreCalled() {
        #expect(SecurityProjects.placeKey("GET /users/{id}") == SecurityProjects.placeKey("get /users/:user?x=1"))
        #expect(SecurityProjects.placeKey("GET /users/{id}") == SecurityProjects.placeKey("GET /users/42"))
        #expect(SecurityProjects.placeKey("GET /users/{id}") != SecurityProjects.placeKey("DELETE /users/{id}"))
        #expect(SecurityProjects.placeKey("GET /users") != SecurityProjects.placeKey("GET /user"))
    }

    @Test func endpointsCarryTheirTestsAndFindings() {
        let surface = [SecuritySurface(sessionId: "s1", entries: [.init(entry: "GET /a/{id}", place: "a.ts:1"), .init(entry: "POST /b")]),
                       SecuritySurface(sessionId: "s2", entries: [.init(entry: "GET /a/:x", place: "b.ts:2")])]
        let tests = [
            SecurityTest(entry: "GET /a/1", weakness: "CWE-79", role: "viewer", result: .vulnerable, at: 1),
            SecurityTest(entry: "GET /a/2", weakness: "CWE-79", role: "viewer", result: .clean, at: 2),
            SecurityTest(entry: "GET /a/2", weakness: "CWE-639", result: .vulnerable, at: 1),
            SecurityTest(entry: "GET /only-tested", weakness: "CWE-79", result: .blocked),
        ]
        let list = SecurityProjects.endpoints(surface, [Self.row("f", location: "a.ts:1", severity: "high", entry: "GET /a/{id}")], tests)
        #expect(list.map(\.entry) == ["GET /a/{id}", "POST /b", "GET /only-tested"])
        #expect(list[0].places == ["a.ts:1", "b.ts:2"] && list[0].rows.map(\.id) == ["f"])
        // the newest test of a weakness and role stands, and the worst result comes first
        #expect(list[0].tests.map(\.result) == [.vulnerable, .clean])
        #expect(SecurityProjects.coverage(list[0].tests) == "1 vulnerable, 1 clean")
        #expect(list.filter(\.tests.isEmpty).map(\.entry) == ["POST /b"])
        #expect(SecurityProjects.coverage([]) == "not tested")
        #expect(list[0].parts.method == "GET" && list[0].parts.path == "/a/{id}")
    }

    @Test func retestsOfOneSubjectNewestFirst() {
        let list = [SecurityRetest(id: "1", subject: "a", result: .still, at: 1), SecurityRetest(id: "2", subject: "a", result: .fixed, at: 2),
                    SecurityRetest(id: "3", subject: "b", result: .unclear, at: 3)]
        #expect(SecurityProjects.retests(list, of: "a").map(\.id) == ["2", "1"])
        #expect(SecurityProjects.retests(nil, of: "a").isEmpty)
    }

    // MARK: - Words

    @Test func scopeWordsWarnWhenHuntsCannotRelyOnIt() {
        let words = { (s: SecurityScope) in SecurityProjects.scopeWords(s, device: "NAS", today: "2026-12-22") }
        let ok = words(SecurityScope(state: .ok, inScope: ["a", "b", "c", "d"], expires: "2027-01-01T00:00:00Z"))
        #expect(ok.text == "In scope: a, b, c and 1 more, until 2027-01-01" && !ok.warn)
        #expect(words(SecurityScope(state: .ok, inScope: ["a"], expires: "2026-12-01")).warn)
        #expect(words(SecurityScope(state: .offline)).text.hasPrefix("NAS is offline"))
        #expect(words(SecurityScope(state: .none)).warn && words(SecurityScope(state: .bad, why: "line 3")).text.contains("line 3"))
    }

    @Test func hostsAreSplitByLineAndCommaOnce() {
        #expect(SecurityProjects.hosts(" a.test, b.test\n\na.test \n*.c.test") == ["a.test", "b.test", "*.c.test"])
    }

    // MARK: - The live tester

    @Test func theTesterComesAfterTheHunter() throws {
        let json = ["sec-tester", "sec-recon", "sec-fuzzer", "sec-hunter"].map { #"{"name":"\#($0)","group":"security"}"# }.joined(separator: ",")
        let agents = try JSONDecoder().decode([AgentDef].self, from: Data("[\(json)]".utf8))
        #expect(SecurityRoles.ordered(agents).map(\.name) == ["sec-recon", "sec-hunter", "sec-tester", "sec-fuzzer"])
        #expect(Lanes.def("web")?.roles == ["sec-recon", "sec-hunter", "sec-tester", "sec-validator", "sec-refuter", "sec-reporter"])
    }
}
