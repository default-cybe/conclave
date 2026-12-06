import Foundation
import Testing
@testable import ConclaveKit

// The session menu's Send to friend, Schedule a meeting here and Move to hub pieces (web SendToFriend.tsx,
// meeting/links.ts, lib/shares.ts, chat/HubCopy.tsx).
struct SessionMenuRulesTests {
    @Test func whoMaySendAndSchedule() {
        var s = Session(id: "a")
        s.cwd = "/home/kai/app"
        #expect(SessionMenuRules.canSend(s) && SessionMenuRules.canScheduleHere(s))
        #expect(!SessionMenuRules.canSend(Session(id: "b", parentId: "a")))
        s.meta = ["friendShare": ["role": "reference"]]
        #expect(!SessionMenuRules.canSend(s))
        s.cwd = "~"
        #expect(!SessionMenuRules.canScheduleHere(s))
        var chat = Session(id: "c", kind: .chat)
        chat.cwd = "/home/kai/app"
        #expect(!SessionMenuRules.canScheduleHere(chat))
        #expect(SessionMenuRules.sendLabel(["Sam's hub", "Lab server"]) == "Send to Sam's hub and Lab server")
        #expect(SessionMenuRules.sendLabel(["a", "b", "c"]) == "Send to 3 friends")
    }

    @Test func shareChoicesBody() {
        var c = ShareChoices(chat: true)
        #expect(c.code == "none" && ShareChoices(chat: false).code == "diff")
        c.keep = ["r2", "r1"]
        let b = c.body("s1")
        #expect(b["sessionId"] == .string("s1") && b["toolOutput"] == .string("full") && b["keep"] == .array([.string("r1"), .string("r2")]))
        #expect(ShareChoices(chat: true).body("s1")["keep"] == nil)
    }

    @Test func hubCopyRecordAndProgress() throws {
        var s = Session(id: "s")
        s.meta = ["hubCopy": ["device": "d1", "deviceName": "MacBook", "root": "~/work/app", "hubPath": "/srv/p/app", "copiedAt": 1764300000000]]
        #expect(HubCopyRecord.of(s)?.deviceName == "MacBook")
        #expect(HubCopyRecord.of(Session(id: "t")) == nil)

        let frame = Frame.parse(#"{"type":"hubcopy.progress","seq":3,"sessionId":"s","direction":"to-hub","phase":"copying","bytes":1048576,"files":4210,"totalBytes":10485760}"#)
        guard case .event(let env) = frame, case .hubCopyProgress(let p) = env.event else { Issue.record("not decoded"); return }
        #expect(env.event.sessionKey == "s" && !p.finished)
        #expect(p.words.hasPrefix("Copying: ") && p.words.contains("of about") && p.words.hasSuffix("4,210 files"))
        let failed = HubCopyProgress(sessionId: "s", phase: "failed", line: "Disk full.")
        #expect(failed.finished && failed.words == "Failed. Disk full.")
    }
}
