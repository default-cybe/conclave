import Foundation
import Testing
@testable import ConclaveKit

// The web's Race.tsx and Worktrees.tsx words, and the race block read from a run's result.
struct RunBranchesTests {
    @Test func raceBlockAndWords() throws {
        let json = #"{"race":{"winner":1,"reasons":["Smallest change."],"arms":[{"arm":"opus","ran":true,"passed":true,"seq":1,"files":2,"score":0.92},{"arm":"gpt","ran":false,"passed":false}]}}"#
        let result = try Wire.decoder().decode(JSONValue.self, from: Data(json.utf8))
        let race = try #require(RunBranches.race(result))
        #expect(race.winner == 1 && race.arms.count == 2)
        #expect(RunBranches.race(try Wire.decoder().decode(JSONValue.self, from: Data(#"{"report":"x"}"#.utf8))) == nil)
        #expect(RunBranches.winnerLine(race.arms[0], branch: "race/opus", model: { $0 }) == "Check passed, 2 files changed, score 0.92, race/opus")
        #expect(RunBranches.armLine(race.arms[1]) == "made no change")
        #expect(RunBranches.keepConfirm("apply", arm: "opus", folder: "parser", repoBranch: nil, others: 2).body.hasSuffix("the other 2 branches are deleted."))
        #expect(RunBranches.keptLine(KeepWinnerResult(ok: true, output: "", discarded: 1, pr: nil), arm: "opus") == "Applied opus. Deleted the other branch.")
    }

    @Test func keptBranchesSkipRemovedOnes() {
        var a = WorkflowCall(seq: 1, label: "fix parser")
        a.worktree = CallWorktree(state: "kept", branch: "wf/a", commit: "a41f9c2e7b10ff", files: 1)
        var b = WorkflowCall(seq: 2)
        b.worktree = CallWorktree(state: "removed", branch: "wf/b")
        #expect(RunBranches.kept([a, b, WorkflowCall(seq: 3)]).map(\.seq) == [1])
        #expect(RunBranches.branchLine(a) == "fix parser, 1 file changed, a41f9c2e7b")
        #expect(RunBranches.confirm("discard", branch: "wf/a").button == "Delete")
        #expect(RunBranches.stateWord("live") == "in use")
    }
}
