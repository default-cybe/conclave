import Foundation
import Testing
@testable import ConclaveKit

// The iPad transcript's cards, against the web's words: the approval card (ApprovalCard.tsx), the
// stepped question card (QuestionCard.tsx), the viewer and Files tab (ImageViewer.tsx, FilesTab.tsx),
// and the running-tasks line's pet and phases (RunningTasks.tsx, words.ts cardPhases).
struct TranscriptCardsTests {
    @Test func approvalWaitsAndShowsWhatItChanges() {
        #expect(AskCards.waitWords(42_000) == "Waiting 42 s")
        #expect(AskCards.waitWords(125_000) == "Waiting 2 min")
        var a = ApprovalRequest(id: "a1", sessionId: "s1")
        a.tool = "Edit"
        a.input = ["file_path": "src/a.ts", "old_string": "let x = 1", "new_string": "let x = 2\nlet y = 3", "description": "Bump x"]
        #expect(AskCards.editDiff(a) == "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n-let x = 1\n+let x = 2\n+let y = 3")
        #expect(AskCards.reason(a) == "Bump x")
        a.tool = "Bash"
        a.input = ["command": "rm -rf build", "justification": "clean"]
        #expect(AskCards.editDiff(a) == nil)
        #expect(AskCards.body(a) == "rm -rf build")
        #expect(AskCards.reason(a) == "clean")
        a.input = [:]
        a.summary = ""
        #expect(AskCards.body(a) == "Bash")
    }

    @Test func questionsStepOneAtATime() throws {
        let q: QuestionRequest = try decode("""
        {"id":"q1","sessionId":"s1","questions":[
          {"question":"Which day?","options":[{"label":"Monday"},{"label":"Friday"}]},
          {"question":"Which parts?","multiSelect":true,"options":[{"label":"Docs"},{"label":"Tests"},{"label":"Code"}]}
        ]}
        """)
        #expect(AskCards.stepWords(0, of: 2) == "1 of 2")
        #expect(AskCards.stepWords(0, of: 1) == nil)
        // picks in option order; a typed Other answer wins; nothing picked is no answer yet
        #expect(AskCards.answer(q.questions[1], picked: ["Code", "Docs"], other: "") == "Docs, Code")
        #expect(AskCards.answer(q.questions[1], picked: ["Code"], other: "  all  ") == "all")
        #expect(AskCards.answer(q.questions[0], picked: [], other: " ") == nil)
    }

    @Test func viewerKindsAndFacts() {
        #expect(FileWords.viewKind("image/png") == .image)
        #expect(FileWords.viewKind("audio/mpeg") == .audio)
        #expect(FileWords.viewKind("application/octet-stream", name: "report.pdf") == .pdf)
        #expect(FileWords.viewKind("application/json") == .text)
        #expect(FileWords.viewKind("application/octet-stream", name: "main.swift") == .text)
        #expect(FileWords.viewKind("application/zip", name: "a.zip") == .other)
        #expect(FileWords.viewerFacts("image/png", size: 14_540, index: 1, count: 5) == "PNG, 14.2 KB, 2 of 5")
        #expect(FileWords.viewerFacts("application/pdf", size: nil, index: 0, count: 1) == "PDF")
    }

    @Test func filesFilterByGroup() {
        let files = [SessionFile(key: "a", group: .generated, name: "a.png", mediaType: "image/png"),
                     SessionFile(key: "b", group: .uploaded, name: "b.mp4", mediaType: "video/mp4")]
        #expect(FileWords.filtered(files, "all").map(\.title) == ["Generated", "Uploaded"])
        #expect(FileWords.filtered(files, "uploaded").map { $0.files.map(\.key) } == [["b"]])
        #expect(FileWords.filtered(files, "screenshot").isEmpty)
        #expect(FileWords.isGridMedia("video/mp4") && FileWords.isGridMedia("image/png") && !FileWords.isGridMedia("application/pdf"))
    }

    @Test func theFilesViewerSwipesOnlyWhatTheFilterShows() {
        let files = [SessionFile(key: "a", group: .generated, name: "a.png", mediaType: "image/png"),
                     SessionFile(key: "p", group: .generated, name: "r.pdf", mediaType: "application/pdf"),
                     SessionFile(key: "z", group: .generated, name: "x.zip", mediaType: "application/zip"),
                     SessionFile(key: "b", group: .uploaded, name: "b.mp4", mediaType: "video/mp4")]
        #expect(FileWords.viewerOrder(files, "all").map(\.key) == ["a", "p", "b"])
        // a filtered tab: the hidden group is not in the swipe
        #expect(FileWords.viewerOrder(files, "uploaded").map(\.key) == ["b"])
        #expect(FileWords.viewerOrder(files, "screenshot").isEmpty)
    }

    @Test func petDoesWhatMostTasksDo() {
        var e1 = Session(id: "1", status: .running); e1.agent = "Explore"
        var e2 = Session(id: "2", status: .running); e2.agent = "web-searcher"
        var b = Session(id: "3", status: .running); b.agent = "coder"
        #expect(RunningTasks.pet([.subagent(e1), .subagent(b), .subagent(e2)]) == .researching)
        #expect(RunningTasks.pet([.workflow(WorkflowRun(id: "r", status: .running))]) == .building)
        b.status = .waitingApproval
        #expect(RunningTasks.pet([.subagent(e1), .subagent(b)]) == .waiting)
        #expect(Pets.pose(Pets.kind("code-reviewer")) == .reviewing)
        #expect(Pets.pose(Pets.kind("someone")) == .thinking)
    }

    @Test func runPhasesOnTheTaskList() {
        let run = WorkflowRun(id: "r", status: .running, phases: [WorkflowPhase(title: "Plan"), WorkflowPhase(title: "Port"), WorkflowPhase(title: "Verify")], phaseIndex: 1)
        let calls = [WorkflowCall(seq: 1, phase: "Plan", state: .done),
                     WorkflowCall(seq: 2, phase: "Port", state: .running), WorkflowCall(seq: 3, phase: "Port", state: .failed),
                     WorkflowCall(seq: 4, phase: "Port", state: .running, waiting: "approval"), WorkflowCall(seq: 5, phase: "Port", state: .done),
                     // a nested call is its parent's, not the phase's
                     WorkflowCall(seq: 6, phase: "Port", state: .running, parentSeq: 2)]
        let p = WorkflowWords.cardPhases(run, calls)
        #expect(p.map(\.state) == [.done, .current, .next])
        #expect(WorkflowWords.phaseWords(p[1]) == "1 of 4 done, 1 running, 1 waiting, 1 failed")
        #expect(WorkflowWords.phaseWords(p[2]) == "")
    }

    @Test func svgDrawsOnlyAsAnImageUpTo2MB() {
        #expect(FileWords.inlineSvg("image/svg+xml", size: 1024))
        #expect(FileWords.inlineSvg("image/svg+xml", size: nil))
        #expect(!FileWords.inlineSvg("image/svg+xml", size: FileWords.svgMax + 1))
        #expect(!FileWords.inlineSvg("image/png", size: 10))
        let page = FileWords.svgDocument(Data("<svg><script>x</script></svg>".utf8), description: "a \"b\" <c>")
        #expect(page.contains("content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\""))
        #expect(page.contains("alt=\"a &quot;b&quot; &lt;c&gt;\""))
        #expect(page.contains("src=\"data:image/svg+xml;base64,\(Data("<svg><script>x</script></svg>".utf8).base64EncodedString())\""))
        #expect(!page.contains("<script>"))
    }
}
