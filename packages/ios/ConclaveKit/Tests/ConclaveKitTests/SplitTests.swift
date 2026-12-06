import Testing
@testable import ConclaveKit

// web chat/split.ts addToSplit, removeFromSplit, shownSplit; SplitPage AddSession picks
struct SplitTests {
    @Test func addMovesRightAndKeepsFour() {
        #expect(Split.add(["a", "b"], "a") == ["b", "a"])
        #expect(Split.add(["a", "b", "c", "d"], "e") == ["b", "c", "d", "e"])
        #expect(Split.remove(["a", "b"], "a") == ["b"])
    }

    @Test func chatsAndGoneSessionsLeaveTheView() {
        var chat = Session(id: "c")
        chat.kind = .chat
        var old = Session(id: "o")
        old.updatedAt = 1
        var new = Session(id: "n")
        new.updatedAt = 2
        var gone = Session(id: "g")
        gone.archived = true
        let all = [chat, old, new, gone]
        #expect(Split.shown(["c", "x", "o"], all) == ["o"])
        #expect(Split.picks(all, ["o"]).map(\.id) == ["n"])
    }
}
