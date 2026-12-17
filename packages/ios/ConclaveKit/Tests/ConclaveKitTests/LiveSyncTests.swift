import Foundation
import Testing
@testable import ConclaveKit

// Catching up after the background, routing events to their chat, and what a refresh reads now or later.

struct LiveSyncTests {
    private func env(_ seq: Int64) -> EventEnvelope {
        EventEnvelope(seq: seq, ts: 1, type: "session.deleted", event: .sessionDeleted(sessionId: "s"))
    }

    private func envelope(_ json: String) -> EventEnvelope? {
        if case .event(let e) = Frame.parse(json) { e } else { nil }
    }

    @Test func theCursorKeepsTheLastAppliedSeq() {
        var c = LiveCursor()
        // the first socket: the snapshot stands for what came before hello
        c.note(.hello(seq: 40))
        #expect(c.seq == 40)
        c.note(.event(env(41)))
        c.note(.event(env(39)))
        #expect(c.seq == 41)
        // a later hello (the next socket) does not jump over what it replays
        c.note(.hello(seq: 60))
        #expect(c.seq == 41)
        // a resync read everything again up to its seq, lower after a restart
        c.note(.resync(seq: 3))
        #expect(c.seq == 3)
        c.note(.status(.closed))
        #expect(c.seq == 3)
    }

    @Test func aReloadCoversACatchUp() {
        #expect(ChatRefresh.owed(nil, .catchUp) == .catchUp)
        #expect(ChatRefresh.owed(.catchUp, .reload) == .reload)
        #expect(ChatRefresh.owed(.reload, .catchUp) == .reload)
    }

    @Test func onlyChatsOnScreenReadNow() {
        let p = LiveSync.plan(held: ["c", "a", "b"], visible: ["b", "x"])
        #expect(p.now == ["b"])
        #expect(p.later == ["a", "c"])
    }

    @Test func cleanChatsPastTheCapAreLetGoOldestFirst() {
        let used = ["a", "b", "c", "d", "e"]
        #expect(LiveSync.evict(used, keep: 2, pinned: []) == ["a", "b", "c"])
        // on screen or holding a draft: never let go, and not counted
        #expect(LiveSync.evict(used, keep: 2, pinned: ["a", "e"]) == ["b"])
        #expect(LiveSync.evict(used, keep: 8, pinned: []).isEmpty)
    }

    @Test func singleSessionEventsGoToTheirChatOnly() {
        #expect(EngineEvent.messageDelta(MessageDelta(sessionId: "s1", messageId: "m")).chatKey == "s1")
        #expect(EngineEvent.toolProgress(sessionId: "s2", toolUseId: "t", text: "x").chatKey == "s2")
        // an ask shows in the chat that started the subagent too; hub-wide events reach every chat
        #expect(EngineEvent.approvalResolved(id: "a", sessionId: "s1").chatKey == nil)
        #expect(EngineEvent.other(type: "workflow.log").chatKey == nil)
        #expect(EngineEvent.taskDeleted(taskId: "t").chatKey == nil)
    }

    @Test func workflowEventsFindTheirChatByRun() throws {
        var s = WorkflowScopes()
        let run = try #require(envelope(#"{"type":"workflow.run","seq":1,"ts":1,"run":{"id":"r1","sessionId":"s1","name":"w","status":"running"}}"#))
        #expect(run.runId == "r1")
        #expect(run.runSession == "s1")
        #expect(s.session(run) == "s1")
        let log = try #require(envelope(#"{"type":"workflow.log","seq":2,"ts":1,"runId":"r1","text":"hi"}"#))
        #expect(log.runId == "r1")
        #expect(s.session(log) == "s1")
        // a run not seen yet: every chat's runs read again
        let other = try #require(envelope(#"{"type":"workflow.phase","seq":3,"ts":1,"runId":"r2","index":0,"title":"p"}"#))
        #expect(s.session(other) == nil)
        // learned from a chat's list
        s.learn([WorkflowRun(id: "r2", sessionId: "s2")])
        #expect(s.session(other) == "s2")
        // a run no session started reaches no chat
        let lone = try #require(envelope(#"{"type":"workflow.run","seq":4,"ts":1,"run":{"id":"r3","name":"w","status":"running"}}"#))
        #expect(s.session(lone) == "")
    }

    @Test func oneWindowInTheBackgroundLeavesTheOthersLive() {
        var f = ForegroundScenes()
        let a = UUID(), b = UUID()
        #expect(f.set(a, foreground: true))
        #expect(f.set(b, foreground: true))
        #expect(f.set(b, foreground: false))
        #expect(!f.set(a, foreground: false))
        // a window closing that was never in front changes nothing
        #expect(!f.set(UUID(), foreground: false))
    }

    @Test func aBodyOfTheWrongShapeIsStillAnEventWithItsSeq() throws {
        let e = try #require(envelope(#"{"type":"session.updated","seq":9,"ts":4,"session":"not an object"}"#))
        #expect(e.event == .other(type: "session.updated"))
        #expect(e.seq == 9)
        #expect(e.ts == 4)
        // a field another event carries in its own shape does not break this one
        let d = try #require(envelope(#"{"type":"message.delta","seq":10,"ts":1,"sessionId":"s","messageId":"m","text":"a","run":"x","runId":5}"#))
        #expect(d.event == .messageDelta(MessageDelta(sessionId: "s", messageId: "m", text: "a")))
        #expect(d.runId == nil)
    }
}
