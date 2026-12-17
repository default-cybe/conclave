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

    @Test func zeroIsAKnownSeqNotNeverConnected() {
        var c = LiveCursor()
        #expect(c.seq == nil)
        // a hub with no events yet says hello 0: the next socket replays from 0
        c.note(.hello(seq: 0))
        #expect(c.seq == 0)
        c.note(.hello(seq: 7))
        #expect(c.seq == 0)
    }

    @Test func aStreamedReplyKeepsItsTextOverTheHubsEmptyRow() {
        var t = TranscriptReducer.apply(Transcript(sessionId: "s1"), .messageDelta(MessageDelta(sessionId: "s1", messageId: "m1", text: "Half")))
        // the tail read: the hub's row for a running reply has no content until it ends
        t = TranscriptReducer.merge(t, [Message(id: "m1", sessionId: "s1", seq: 4, role: .assistant)])
        #expect(t.messages.count == 1)
        #expect(t.messages[0].content == [.text("Half")])
        #expect(t.messages[0].seq == 4)
        // deltas after the read go on from there
        t = TranscriptReducer.apply(t, .messageDelta(MessageDelta(sessionId: "s1", messageId: "m1", text: " more")))
        #expect(t.messages[0].content == [.text("Half more")])
        // the ended row replaces it
        t = TranscriptReducer.merge(t, [Message(id: "m1", sessionId: "s1", seq: 4, role: .assistant, content: [.text("Done")], stopReason: "end_turn")])
        #expect(t.messages[0].content == [.text("Done")])
    }

    @Test func aBannerTapGoesToTheWindowStillInFrontOrWaitsForOne() {
        var r = SceneRoutes<String>()
        let a = UUID(), b = UUID()
        // cold launch: no window yet, the tap waits
        let cold = r.open("s1")
        #expect(cold == nil)
        #expect(r.pending == "s1")
        let waited = r.add(a, "A")
        #expect(waited == "s1")
        #expect(r.pending == nil)
        let none = r.add(b, "B")
        #expect(none == nil)
        let last = r.open("s2")
        #expect(last == "B")
        // B closed while A stayed in front: A takes taps, not the closed window
        r.remove(b)
        let stays = r.open("s3")
        #expect(stays == "A")
        r.remove(a)
        let gone = r.open("s4")
        #expect(gone == nil)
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
        // #expect cannot call a mutating member: each result is read first
        let one = f.set(a, foreground: true)
        let two = f.set(b, foreground: true)
        let bGone = f.set(b, foreground: false)
        let aGone = f.set(a, foreground: false)
        #expect(one && two && bGone)
        #expect(!aGone)
        // a window closing that was never in front changes nothing
        let stranger = f.set(UUID(), foreground: false)
        #expect(!stranger)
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
        // a delta's index or kind of the wrong shape refuses the body instead of writing to block 0
        let bad = try #require(envelope(#"{"type":"message.delta","seq":11,"ts":1,"sessionId":"s","messageId":"m","index":"2","text":"a"}"#))
        #expect(bad.event == .other(type: "message.delta"))
        #expect(bad.seq == 11)
        let badKind = try #require(envelope(#"{"type":"message.delta","seq":12,"ts":1,"sessionId":"s","messageId":"m","kind":5,"text":"a"}"#))
        #expect(badKind.event == .other(type: "message.delta"))
        let ok = try #require(envelope(#"{"type":"message.delta","seq":13,"ts":1,"sessionId":"s","messageId":"m","index":2,"kind":"thinking","text":"a"}"#))
        #expect(ok.event == .messageDelta(MessageDelta(sessionId: "s", messageId: "m", index: 2, kind: .thinking, text: "a")))
    }
}
