import Foundation
import Testing
@testable import ConclaveKit

// ↑/↓ in the composer walk your sent messages (Recall, web chat/recall.ts).
struct RecallTests {
    private let h = ["one", "two", "three"]

    @Test func historySkipsOthersEmptyAndRepeats() {
        let ms = [
            Message(id: "a", seq: 1, role: .user, content: [.text("ls")]),
            Message(id: "b", seq: 2, content: [.text("reply")]),
            Message(id: "c", seq: 3, role: .user, content: [.text("ls")]),
            Message(id: "d", seq: 4, role: .user, content: [.text("  ")]),
            Message(id: "e", seq: 5, role: .user, content: [.text("git status\n")]),
        ]
        #expect(Recall.history(ms) == ["ls", "git status"])
    }

    @Test func upWalksBackDownWalksForwardThenDraft() {
        var r = Recall()
        #expect(r.move(up: true, text: "", edge: false, history: h) == "three")
        #expect(r.move(up: true, text: "three", edge: true, history: h) == "two")
        #expect(r.move(up: true, text: "two", edge: true, history: h) == "one")
        // the oldest: the arrow goes to the caret
        #expect(r.move(up: true, text: "one", edge: true, history: h) == nil)
        #expect(r.move(up: false, text: "one", edge: true, history: h) == "two")
        #expect(r.move(up: false, text: "two", edge: true, history: h) == "three")
        #expect(r.move(up: false, text: "three", edge: true, history: h) == "")
        #expect(r.index == nil)
        #expect(r.move(up: false, text: "", edge: true, history: h) == nil)
    }

    @Test func draftComesBackAndEditsStopTheWalk() {
        var r = Recall()
        // a typed draft: only with the caret on the first line
        #expect(r.move(up: true, text: "half", edge: false, history: h) == nil)
        #expect(r.move(up: true, text: "half", edge: true, history: h) == "three")
        #expect(r.move(up: false, text: "three", edge: true, history: h) == "half")
        // an edited recall moves the caret, not the walk
        _ = r.move(up: true, text: "half", edge: true, history: h)
        #expect(r.move(up: true, text: "three!", edge: true, history: h) == nil)
        #expect(r.move(up: false, text: "three!", edge: true, history: h) == nil)
        // caret off the edge in a recalled message: the caret moves
        #expect(r.move(up: true, text: "three", edge: false, history: h) == nil)
        // emptied mid-walk: a new walk from the newest
        #expect(r.move(up: true, text: "", edge: false, history: h) == "three")
        #expect(r.draft == "")
    }

    @Test func noHistoryNoRecall() {
        var r = Recall()
        #expect(!r.takes(up: true, text: "", edge: true, count: 0))
        #expect(r.move(up: true, text: "", edge: true, history: []) == nil)
        r.reset()
        #expect(r == Recall())
    }
}
