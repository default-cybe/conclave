import Foundation

// Branches a workflow run kept and a race's winner (web features/workflows/Worktrees.tsx, Race.tsx):
// the words of the rows and confirms, and the hub calls behind Diff, Merge, Cherry-pick, Discard and
// Keep winner. Every change to a repository is the owner's, after a confirm.

/// A call's git worktree: its branch, and whether it is still kept.
public struct CallWorktree: Sendable, Hashable, Codable {
    /// live, kept, removed, merged or discarded.
    public var state: String
    public var branch: String
    public var path: String?
    public var commit: String?
    public var files: Int?

    public init(state: String, branch: String, commit: String? = nil, files: Int? = nil) {
        self.state = state
        self.branch = branch
        self.commit = commit
        self.files = files
    }
}

/// The race block a race run returns in its result.
public struct RaceResult: Sendable, Hashable, Decodable {
    public struct Arm: Sendable, Hashable, Decodable {
        public var arm: String
        public var ran: Bool
        public var passed: Bool
        public var seq: Int?
        public var model: String?
        public var files: Int?
        public var score: Double?
    }

    /// The winning call's number; nil when no racer passed the check.
    public var winner: Int?
    public var reasons: [String]
    public var arms: [Arm]
}

/// POST /api/workflows/runs/:id/calls/:seq/worktree.
public struct WorktreeActionResult: Sendable, Hashable, Decodable {
    public var ok: Bool
    public var state: String
    /// The diff for "diff", or the command's output.
    public var output: String
}

/// POST /api/workflows/runs/:id/keep.
public struct KeepWinnerResult: Sendable, Hashable, Decodable {
    public struct PullRequest: Sendable, Hashable, Decodable {
        public var number: Int
        public var url: String
    }

    public var ok: Bool
    public var output: String
    public var discarded: Int
    public var pr: PullRequest?
}

public enum RunBranches {
    public static func race(_ result: JSONValue?) -> RaceResult? {
        guard let r = result?["race"], case .array? = r["arms"],
              let data = try? Wire.encoder().encode(r) else { return nil }
        return try? Wire.decoder().decode(RaceResult.self, from: data)
    }

    /// The calls whose branch is still there to act on or to show as merged or discarded.
    public static func kept(_ calls: [WorkflowCall]) -> [WorkflowCall] {
        calls.filter { $0.worktree.map { $0.state != "removed" } ?? false }
    }

    public static func stateWord(_ state: String?) -> String {
        switch state {
        case "live": "in use"
        case "merged": "merged"
        case "discarded": "discarded"
        case "kept": "kept"
        case "removed": "removed"
        default: "gone"
        }
    }

    static func files(_ n: Int) -> String { "\(n) \(n == 1 ? "file" : "files") changed" }

    /// "Fix the parser, 3 files changed, a1b2c3d4e5".
    public static func branchLine(_ c: WorkflowCall) -> String {
        var parts = [c.label ?? ""]
        if let n = c.worktree?.files { parts.append(files(n)) }
        if let commit = c.worktree?.commit { parts.append(String(commit.prefix(10))) }
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// "Check passed, Opus 5.5, 3 files changed, score 0.9, race/b".
    public static func winnerLine(_ arm: RaceResult.Arm, branch: String?, model: (String) -> String) -> String {
        var parts = ["Check passed"]
        if let m = arm.model, !m.isEmpty { parts.append(model(m)) }
        if let n = arm.files { parts.append(files(n)) }
        if let s = arm.score { parts.append("score \(score(s))") }
        if let branch { parts.append(branch) }
        return parts.joined(separator: ", ")
    }

    public static func armLine(_ arm: RaceResult.Arm) -> String {
        if !arm.ran { return "made no change" }
        return arm.passed ? "check passed" + (arm.score.map { ", score \(score($0))" } ?? "") : "check failed"
    }

    static func score(_ s: Double) -> String { s == s.rounded() ? String(Int(s)) : String(s) }

    /// Merge, Cherry-pick or Discard: the confirm's title, body and button.
    public static func confirm(_ action: String, branch: String) -> (title: String, body: String, button: String) {
        switch action {
        case "discard":
            ("Delete branch \(branch)?", "Its commits stay in the reflog for a while; the run view keeps the record.", "Delete")
        case "merge":
            ("Merge \(branch) into the current branch?", "This changes the working tree of the run folder on its device. A conflict aborts and changes nothing.", "Merge")
        default:
            ("Cherry-pick the commits of \(branch)?", "This changes the working tree of the run folder on its device. A conflict aborts and changes nothing.", "Cherry-pick")
        }
    }

    /// Keep winner ("apply") or Open pull request ("pr"): the confirm's title and body. `others`: the losers' kept branches.
    public static func keepConfirm(_ how: String, arm: String, folder: String, repoBranch: String?, others: Int) -> (title: String, body: String) {
        let after = others == 0 ? "" : " After that, the other \(others == 1 ? "branch is" : "\(others) branches are") deleted."
        if how == "pr" {
            return ("Open a pull request with \(arm)'s change?",
                    "Its branch is merged into \(repoBranch ?? "the session branch"), pushed, and a pull request opens. Nothing merges on GitHub." + after)
        }
        return ("Apply \(arm)'s change to \(folder.isEmpty ? "the run folder" : folder)?",
                "Its branch is merged into the checked out branch. A conflict aborts and changes nothing." + after)
    }

    /// What Keep winner did: "Applied race/b. Deleted the other 2 branches."
    public static func keptLine(_ r: KeepWinnerResult, arm: String) -> String {
        let head = r.pr.map { "Opened pull request #\($0.number)." } ?? "Applied \(arm)."
        guard r.discarded > 0 else { return head }
        return head + " Deleted the other \(r.discarded == 1 ? "branch" : "\(r.discarded) branches")."
    }
}

extension ConclaveClient {
    /// action: diff, merge, cherry-pick or discard.
    public func workflowWorktree(_ runId: String, seq: Int, action: String) async throws -> WorktreeActionResult {
        try await send("POST", ["api", "workflows", "runs", runId, "calls", String(seq), "worktree"], JSONValue.object(["action": .string(action)]))
    }

    /// how: apply (merge into the run's checkout) or pr (a pull request from the session's branch).
    public func keepRaceWinner(_ runId: String, how: String) async throws -> KeepWinnerResult {
        try await send("POST", ["api", "workflows", "runs", runId, "keep"], JSONValue.object(["how": .string(how)]))
    }
}
