import ConclaveKit
import Foundation
import Testing
@testable import Conclave

// The Security project store against a scripted hub: reads that end after a save, an answer for
// another project, and a hub without projects.
@MainActor
struct SecurityProjectStoreTests {
    private func until(_ done: () -> Bool) async {
        for _ in 0..<250 where !done() { try? await Task.sleep(for: .milliseconds(20)) }
    }

    private func store(_ hub: StubHub) -> SecurityProjectStore {
        let c = hub.client()
        return SecurityProjectStore(client: c, review: ReviewStore(client: c))
    }

    nonisolated private static func detail(_ id: String, _ brief: String, _ at: Int, logins: String = "[]") -> String {
        #"{"project":{"id":"\#(id)","name":"Acme","brief":"\#(brief)","updatedAt":\#(at)},"sessions":[],"findings":[],"logins":\#(logins)}"#
    }

    @Test func aReadThatBeganBeforeASaveKeepsTheSavedBrief() async {
        // the second read left before the save and answers after it, with the old brief
        let hub = StubHub { method, _, n in
            if method == "PATCH" { return (200, #"{"id":"p1","name":"Acme","brief":"new","updatedAt":2}"#, 0) }
            return (200, Self.detail("p1", "old", 1), n == 0 ? 0 : 0.5)
        }
        let s = store(hub)
        await s.load("p1", incognito: { _ in false })
        let late = Task { await s.load("p1", incognito: { _ in false }) }
        await until { hub.calls("/api/security/projects/p1") == 2 }
        #expect(await s.save("p1", .init(brief: "new", updatedAt: 1), incognito: { _ in false }) == nil)
        await late.value
        #expect(s.details["p1"]?.detail?.project.brief == "new")
    }

    @Test func aReadThatBeganBeforeALoginWasSavedKeepsIt() async {
        let hub = StubHub { method, path, n in
            if method == "POST" { return (200, #"{"id":"l1","label":"viewer","hosts":["a.test"],"password":true}"#, 0) }
            return (200, Self.detail("p1", "b", 1), n == 0 ? 0 : 0.5)
        }
        let s = store(hub)
        await s.load("p1", incognito: { _ in false })
        let late = Task { await s.load("p1", incognito: { _ in false }) }
        await until { hub.calls("/api/security/projects/p1") == 2 }
        #expect(await s.saveLogin("p1", .init(label: "viewer", hosts: ["a.test"], password: .set("pw")), loginId: nil) == nil)
        await late.value
        #expect(s.details["p1"]?.detail?.logins?.map(\.label) == ["viewer"])
    }

    @Test func anAnswerForAnotherProjectIsNotShown() async {
        let s = store(StubHub { _, _, _ in (200, Self.detail("p2", "theirs", 1), 0) })
        await s.load("p1", incognito: { _ in false })
        #expect(s.details["p1"]?.detail == nil)
        #expect(s.details["p2"] == nil)
        guard case .error = s.details["p1"]?.status else { Issue.record("expected an error"); return }
    }

    @Test func aSlowReadOfOneProjectLandsOnThatOneOnly() async {
        let hub = StubHub { _, path, _ in path.hasSuffix("p1") ? (200, Self.detail("p1", "one", 1), 0.4) : (200, Self.detail("p2", "two", 1), 0) }
        let s = store(hub)
        let slow = Task { await s.load("p1", incognito: { _ in false }) }
        await until { hub.calls("/api/security/projects/p1") == 1 }
        await s.load("p2", incognito: { _ in false })
        await slow.value
        #expect(s.details["p1"]?.detail?.project.brief == "one" && s.details["p2"]?.detail?.project.brief == "two")
    }

    @Test func a409ReadsTheProjectAgain() async {
        let hub = StubHub { method, _, n in
            method == "PATCH" ? (409, #"{"error":"This project changed since you read it"}"#, 0) : (200, Self.detail("p1", n == 0 ? "mine" : "theirs", n + 1), 0)
        }
        let s = store(hub)
        await s.load("p1", incognito: { _ in false })
        #expect(await s.save("p1", .init(brief: "x", updatedAt: 1), incognito: { _ in false }) == "This project changed since you read it")
        #expect(s.details["p1"]?.detail?.project.brief == "theirs")
    }

    @Test func aHubWithoutProjectsAnswers404() async {
        let s = store(StubHub { _, _, _ in (404, #"{"error":"not found"}"#, 0) })
        await s.load()
        #expect(s.status == .unavailable)
    }
}
