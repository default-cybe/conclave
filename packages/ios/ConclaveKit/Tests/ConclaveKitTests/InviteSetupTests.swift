import Foundation
import Testing
@testable import ConclaveKit

// web connect/InvitePage.tsx, onboarding/steps.ts and lib/onboarding.ts
struct InviteSetupTests {
    @Test func inviteLinks() {
        let a = InviteLink.parse(" https://hub.example.com/invite/abc123 ")
        #expect(a?.base == "https://hub.example.com")
        #expect(a?.secret == "abc123")
        let b = InviteLink.parse("http://192.168.1.4:3000/conclave/invite/x%2Fy")
        #expect(b?.base == "http://192.168.1.4:3000/conclave")
        #expect(b?.secret == "x/y")
        #expect(InviteLink.parse("https://hub.example.com/invite/") == nil)
        #expect(InviteLink.parse("https://hub.example.com/s/abc") == nil)
        #expect(InviteLink.parse("conclave://pair?url=x&code=y") == nil)
    }

    @Test func invitePasswords() {
        #expect(InviteLink.problem("", "") == nil)
        #expect(InviteLink.problem("short", "") == "At least 12 characters.")
        #expect(InviteLink.problem("long enough pw", "long enough") == "The two do not match.")
        #expect(!InviteLink.ready("long enough pw", "long enough"))
        #expect(InviteLink.ready("long enough pw", "long enough pw"))
    }

    @Test func inviteInfoDecodes() throws {
        let i = try JSONDecoder().decode(InviteInfo.self, from: Data(#"{"name":"maya","hub":"conclave","expiresAt":1}"#.utf8))
        #expect(i.name == "maya" && i.displayName == nil && i.hub == "conclave")
    }

    // web lib/friendInbox.ts friendInbox
    @Test func friendInboxRows() {
        var noted = Friend(id: "f2", name: "Ravi")
        noted.unread = 3
        noted.lastSeen = 50
        let friends = [Friend(id: "f1", name: "Maya", status: "pending", direction: "in"), noted, Friend(id: "f3", name: "Old", status: "removed")]
        var share = ReceivedShare(id: "r1", friendName: "Maya", state: "offered", receivedAt: 100)
        share.title = "Parser fix"
        let seen = ReceivedShare(id: "r2", friendName: "Maya", state: "accepted", receivedAt: 90)
        let projects = [SharedProject(id: "p1", name: "Capstone", state: "invited", owner: .init(name: "Maya", you: false), updatedAt: 70)]
        let rows = FriendInboxWords.rows(friends: friends, shares: [share, seen], projects: projects)
        #expect(rows.map(\.id) == ["share:r1", "project:p1", "note:f2", "request:f1"])
        #expect(rows[0].line == "Sent 'Parser fix'" && rows[0].answers)
        #expect(rows[2].line == "3 new notes" && rows[2].count == 3 && !rows[2].answers)
        #expect(rows[3].answers)
    }

    @Test func setupState() {
        #expect(Setup.done(nil) == nil)
        #expect(Setup.done(.object([:])) == false)
        #expect(Setup.done(.object(["ui": .object(["onboarded": .bool(true)])])) == true)
        #expect(Setup.done(.object(["setup": .object(["completedAt": .number(5)])])) == true)
        #expect(Setup.shows(owner: true, config: .object([:])))
        #expect(!Setup.shows(owner: false, config: .object([:])))
        #expect(!Setup.shows(owner: true, config: nil))
        #expect(Setup.done(Setup.finishPatch(now: Date(timeIntervalSince1970: 2))) == true)
        #expect(Setup.steps.map(\.id) == ["welcome", "hub", "model", "yours"])
        #expect(Setup.modelLine(accounts: 1, providers: 2) == "One account signed in, 2 providers ready.")
        #expect(Setup.modelLine(accounts: 0, providers: 0) == "No model connected yet.")
    }

    @Test func setupProgressResume() {
        #expect(Setup.resumeStep(nil) == 0)
        let at: (String) -> JSONValue = { .object(["setup": .object(["progress": .object(["step": .string($0)])])]) }
        #expect(Setup.resumeStep(at("model")) == 2)
        #expect(Setup.resumeStep(at("routines")) == 3)
        let cfg: JSONValue = .object(["ui": .object(["onboardingSteps": .array([.string("hub")])]), "setup": .object(["progress": .object(["skipped": .array([.string("model")])])])])
        let p = Setup.progressPatch(cfg, step: "model", skipped: false, resumeAt: "yours", now: Date(timeIntervalSince1970: 1))
        #expect(ConfigPath.value(p, "ui.onboardingSteps") == .array([.string("hub"), .string("model")]))
        #expect(ConfigPath.value(p, "setup.progress.skipped") == .array([]))
        #expect(ConfigPath.value(p, "setup.progress.step")?.string == "yours")
        let s = Setup.progressPatch(.object([:]), step: "model", skipped: true, resumeAt: "yours")
        #expect(ConfigPath.value(s, "setup.progress.skipped") == .array([.string("model")]))
    }

    @Test func setupLaterList() {
        let on: JSONValue = .object(["ui": .object(["onboarded": .bool(true), "onboardingSteps": .array([.string("extensions")])])])
        let facts = Setup.LaterFacts(logins: 0, defaultUsable: true, imported: 3, devices: 1, channels: 0, routines: 2)
        #expect(Setup.laterLeft(on, facts).map(\.id) == ["agents", "devices", "notifications"])
        #expect(Setup.laterLeft(.object([:]), facts).isEmpty)
        let hidden: JSONValue = .object(["ui": .object(["onboarded": .bool(true)]), "setup": .object(["laterHidden": .bool(true)])])
        #expect(Setup.laterLeft(hidden, facts).isEmpty)
        let old: JSONValue = .object(["ui": .object(["onboardingSteps": .array([.string("memory")])]), "setup": .object(["completedAt": .number(1)])])
        #expect(Setup.finishedOldSetup(old))
        #expect(Setup.laterLeft(old, facts).isEmpty)
        let groups = [ModelGroup(provider: "anthropic", models: [ModelInfo(id: "x", ref: "plan/opus", sameAs: "anthropic/opus")])]
        #expect(Setup.modelUsable("anthropic/opus", groups))
        #expect(Setup.modelUsable("plan/opus", groups))
        #expect(!Setup.modelUsable("openai/gpt", groups))
        #expect(Setup.modelUsable(nil, []))
    }
}
