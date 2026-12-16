import Foundation
import Testing
@testable import ConclaveKit

// The inline cards' rules (Android ui/chat/Cards.kt and logic/Inbox.kt approvalWider): what an approval
// offers and the answers body a question sends.
struct AskCardsTests {
    private let question: QuestionRequest = try! decode("""
    {"id":"q1","sessionId":"s1","questions":[
      {"question":"Which day?","options":[{"label":"Monday","description":"before the trip"},{"label":"Friday"}]},
      {"question":"Which parts?","multiSelect":true,"options":[{"label":"Docs"},{"label":"Tests"},{"label":"Code"}]}
    ]}
    """)

    @Test func wideChoicesOnlyWhenOffered() throws {
        var a = ApprovalRequest(id: "a1", sessionId: "s1")
        a.tool = "Bash"
        #expect(AskCards.wider(a))
        a.noAlways = true
        #expect(!AskCards.wider(a))
        a.noAlways = false
        a.tool = AskCards.pullRequest
        #expect(!AskCards.wider(a))
        // the body each button sends
        #expect(try encode(ApprovalResponse.allowOnce) == #"{"decision":"allow","scope":"once"}"#)
        #expect(try encode(ApprovalResponse.deny()) == #"{"decision":"deny"}"#)
    }

    @Test func singleReplacesMultipleToggles() {
        #expect(AskCards.tap(["Monday"], "Friday", multi: false) == ["Friday"])
        #expect(AskCards.tap(["Docs"], "Tests", multi: true) == ["Docs", "Tests"])
        #expect(AskCards.tap(["Docs", "Tests"], "Docs", multi: true) == ["Tests"])
    }

    @Test func sendsOnceEveryQuestionHasAnAnswer() {
        #expect(!AskCards.ready(question, picked: [0: ["Monday"]], other: [:]))
        #expect(!AskCards.ready(question, picked: [0: ["Monday"]], other: [1: "  "]))
        #expect(AskCards.ready(question, picked: [0: ["Monday"]], other: [1: "all of it"]))
        #expect(AskCards.ready(question, picked: [0: ["Monday"], 1: ["Code"]], other: [:]))
    }

    @Test func editAndWriteNameTheirFileAboveThePreview() {
        var a = ApprovalRequest(id: "a1", sessionId: "s1")
        a.tool = "Write"
        a.input = ["file_path": "/etc/hosts", "content": "127.0.0.1 x"]
        // the box shows only the content, so the path must show on its own
        #expect(AskCards.body(a) == "127.0.0.1 x")
        #expect(AskCards.target(a) == "/etc/hosts")
        a.tool = "Edit"
        a.input = ["path": "src/a.ts", "old_string": "a", "new_string": "b"]
        #expect(AskCards.target(a) == "src/a.ts")
        a.tool = "Bash"
        a.input = ["command": "ls", "path": "/tmp"]
        #expect(AskCards.target(a) == nil)
    }

    @Test func aSentQuestionTakesNoSecondAnswer() {
        var s = QuestionSteps()
        #expect(s.commit("Which day?", "Monday", total: 2) == nil)
        #expect(s.step == 1)
        #expect(s.commit("Which parts?", "Docs", total: 2) == ["Which day?": "Monday", "Which parts?": "Docs"])
        // a second tap on another option while sent sends nothing
        #expect(s.commit("Which parts?", "Code", total: 2) == nil)
        #expect(s.answers["Which parts?"] == "Docs")
        s.reopen()
        #expect(s.commit("Which parts?", "Code", total: 2)?["Which parts?"] == "Code")
    }

    @Test func answersByQuestionTextOtherFirstLabelsInListOrder() {
        let a = AskCards.answers(question, picked: [0: ["Friday"], 1: ["Code", "Docs"]], other: [:])
        #expect(a == ["Which day?": "Friday", "Which parts?": "Docs, Code"])
        let b = AskCards.answers(question, picked: [0: ["Friday"]], other: [0: " Sunday "])
        #expect(b["Which day?"] == "Sunday")
    }

    @Test func twoQuestionsStepAndSendTogetherOnce() {
        var f = QuestionFlow(total: 2)
        #expect(AskCards.questionStep(f.step, f.total) == "1 of 2")
        let (first, none) = f.answer("Which day?", "Monday")
        #expect(none == nil)
        f = first.pick("Docs").pick("Tests")
        #expect(AskCards.questionStep(f.step, f.total) == "2 of 2")
        let (sending, sent) = f.answer("Which parts?", "Docs, Tests")
        #expect(sent == ["Which day?": "Monday", "Which parts?": "Docs, Tests"])
        // a second tap while it is on its way sends nothing
        #expect(sending.answer("Which parts?", "Docs").1 == nil)
        // failed: ready again with the last step's picks kept
        let failed = sending.settled(ok: false)
        #expect(!failed.sending && failed.picked == ["Docs", "Tests"])
        #expect(sending.settled(ok: true).sending)
        #expect(AskCards.questionStep(0, 1) == nil)
    }

    @Test func alwaysAllowAsksFirstAndCancelSendsNothing() {
        let asked = ApprovalFlow().askAlways()
        #expect(asked.confirmingAlways && asked.decided == nil)
        #expect(asked.cancelAlways() == ApprovalFlow())
        let (always, send) = asked.confirmAlways()
        #expect(send && always.decided == .always && !always.confirmingAlways)
        #expect(!always.decide(.deny).1)
        #expect(always.settled(ok: false).decided == nil)
        var a = ApprovalRequest(id: "a1")
        a.tool = "WebFetch"
        #expect(AskCards.alwaysRule(a) == "WebFetch(*)")
    }

    @Test func approvalDetailReasonWaitAndChanges() {
        #expect(AskCards.waitWords(42_900) == "Waiting 42 s")
        #expect(AskCards.waitWords(150_000) == "Waiting 2 min")
        #expect(AskCards.waitWords(3_900_000) == "Waiting 1h 5m")
        #expect(AskCards.reason(["command": "ls", "description": "List the files"], line: "Run: ls") == "“List the files”")
        #expect(AskCards.reason(["description": "Run: ls"], line: "Run: ls") == nil)
        #expect(AskCards.diff(["file_path": "notes.md", "content": "# Notes\nhi"]) == "--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1,2 @@\n+# Notes\n+hi")
        #expect(AskCards.diff(["file_path": "a.ts", "old_string": "x", "new_string": "y"]) == "--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-x\n+y")
        #expect(AskCards.diff(["command": "ls"]) == nil)
    }
}
