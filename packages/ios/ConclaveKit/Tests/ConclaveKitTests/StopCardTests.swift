import Foundation
import Testing
@testable import ConclaveKit

// Port of the Kotlin client's StopCard and AgentResults cases (web stopCard.test.ts, agentResult.test.ts).
struct StopCardTests {
    @Test func reasonsAndNextSteps() {
        var limit = Session(id: "s", status: .waitingReset)
        limit.resumeAt = 1000
        #expect(StopCard.of(limit, [], clock: { _ in "14:05" })?.next == "It resumes at 14:05. Or switch model.")

        let failed = Message(id: "n", seq: 3, kind: .notice, content: [.text("Error: overloaded")], meta: ["type": "provider_error", "canRetry": true])
        let p = StopCard.of(Session(id: "s", status: .error), [failed], clock: { _ in "" })
        #expect(p?.title == "Provider error" && p?.evidence == "overloaded" && p?.next == "Retry with another model.")

        let refused = Message(id: "a", seq: 1, content: [.text("I can't help with that.")], stopReason: "refusal")
        let offer = Message(id: "o", seq: 2, kind: .notice, content: [.text("Refused")], meta: ["type": "refusal", "canTryNext": true])
        #expect(StopCard.of(Session(id: "s"), [refused, offer], clock: { _ in "" })?.next == "Try the next model.")

        let stop = Message(id: "x", seq: 2, kind: .notice, content: [.text("Stopped")])
        #expect(StopCard.of(Session(id: "s"), [Message(id: "a", seq: 1, content: [.text("half")]), stop], clock: { _ in "" })?.kind == "stopped")
        #expect(StopCard.of(Session(id: "s", status: .running), [stop], clock: { _ in "" }) == nil)
    }

    @Test func agentResultRowFindsItsReport() {
        let notice = Message(id: "n", seq: 5, kind: .notice, content: [.text("Background task finished: icons.")],
                             meta: ["kind": "agent-result", "agentResult": ["type": "subagent", "id": "s2", "label": "icons", "state": "completed"]])
        let carrier = Message(id: "u", seq: 6, role: .user, content: [.text("<system-reminder>\n<subagent_result session=\"s2\" agent=\"coder\" state=\"completed\" description=\"icons\">\nAll fine.\n</subagent_result>\n</system-reminder>")])
        let r = AgentResults.forNotice([notice, carrier], notice)
        #expect(r?.title == "Message from subagent icons" && r?.stateWord == "done" && r?.report == "All fine.")
        // an older hub: the words only, matched by label
        let old = Message(id: "o", seq: 1, kind: .notice, content: [.text("Background task failed: build docs.")])
        #expect(AgentResults.ofNotice(old)?.label == "build docs" && AgentResults.ofNotice(old)?.failed == true)
    }
}
