import Foundation

/// What the inline approval and question cards offer and send (Android ui/chat/Cards.kt, logic/Inbox.kt).
public enum AskCards {
    /// GitHub pushes and pull requests ask each time.
    public static let pullRequest = "PullRequest"

    /// The card offers "Allow for this chat" and "Always allow": not when the hub counts them as once
    /// (an untrusted session) or for a push or a pull request.
    public static func wider(_ a: ApprovalRequest) -> Bool { !a.noAlways && a.tool != pullRequest }

    /// A question card can send once every question has a pick or an Other answer.
    public static func ready(_ q: QuestionRequest, picked: [Int: Set<String>], other: [Int: String]) -> Bool {
        q.questions.indices.allSatisfy { !(picked[$0] ?? []).isEmpty || !(other[$0] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// The answers body by question text: the Other answer when there is one, else the picked labels
    /// in the order the options list them, joined with ", ".
    public static func answers(_ q: QuestionRequest, picked: [Int: Set<String>], other: [Int: String]) -> [String: String] {
        var out: [String: String] = [:]
        for (i, question) in q.questions.enumerated() {
            out[question.question] = answer(question, picked: picked[i] ?? [], other: other[i] ?? "") ?? ""
        }
        return out
    }

    /// One question's answer: the Other answer when typed, else the picks in option order; nil with neither.
    public static func answer(_ q: Question, picked: Set<String>, other: String) -> String? {
        let typed = other.trimmingCharacters(in: .whitespacesAndNewlines)
        if !typed.isEmpty { return typed }
        let s = q.options.map(\.label).filter(picked.contains).joined(separator: ", ")
        return s.isEmpty ? nil : s
    }

    /// "1 of 2" after a question of several, stepped one at a time (web QuestionCard); nil for one.
    public static func stepWords(_ step: Int, of total: Int) -> String? { total > 1 ? "\(step + 1) of \(total)" : nil }

    /// "Waiting 42 s", "Waiting 2 min", "Waiting 1h 5m" (web ApprovalCard waitWords).
    public static func waitWords(_ ms: Int64) -> String {
        let s = max(0, ms / 1000)
        if s < 60 { return "Waiting \(s) s" }
        if s < 3600 { return "Waiting \(s / 60) min" }
        return "Waiting " + ToolRowWords.durationShort(ms)
    }

    private static func str(_ a: ApprovalRequest, _ k: String) -> String? { a.input[k]?.string.flatMap { $0.isEmpty ? nil : $0 } }

    /// The agent's reason, quoted under the request (web ApprovalCard reason).
    public static func reason(_ a: ApprovalRequest) -> String? { str(a, "description") ?? str(a, "reason") ?? str(a, "justification") }

    /// An Edit's or Write's change as a unified diff (web ApprovalCard editDiff); nil for a command.
    public static func editDiff(_ a: ApprovalRequest) -> String? {
        if str(a, "command") != nil { return nil }
        if let d = str(a, "diff") { return d }
        let path = str(a, "file_path") ?? str(a, "path") ?? "file"
        let old = str(a, "old_string"), new = str(a, "new_string")
        guard old != nil || new != nil else { return nil }
        let o = (old ?? "").components(separatedBy: "\n"), n = (new ?? "").components(separatedBy: "\n")
        return (["--- a/\(path)", "+++ b/\(path)", "@@ -1,\(o.count) +1,\(n.count) @@"] + o.map { "-" + $0 } + n.map { "+" + $0 }).joined(separator: "\n")
    }

    /// The file an Edit, MultiEdit, Write or NotebookEdit would change, shown above its preview (web
    /// ApprovalCard "Edit <path>?"): the diff drops its header and a Write shows only the content.
    public static func target(_ a: ApprovalRequest) -> String? {
        guard ["Edit", "MultiEdit", "Write", "NotebookEdit"].contains(a.tool) else { return nil }
        return str(a, "file_path") ?? str(a, "path") ?? str(a, "notebook_path")
    }

    /// What the sunk box shows: the command, else a Write's content, else the summary (web ApprovalCard body).
    public static func body(_ a: ApprovalRequest) -> String {
        str(a, "command") ?? (editDiff(a) == nil ? str(a, "content") : nil) ?? (a.summary.isEmpty ? a.tool : a.summary)
    }

    /// A tap on an option: single choice replaces the pick, multiple choice toggles it.
    public static func tap(_ picked: Set<String>, _ label: String, multi: Bool) -> Set<String> {
        guard multi else { return [label] }
        return picked.contains(label) ? picked.subtracting([label]) : picked.union([label])
    }
}

/// A question card's steps (web QuestionCard): each answer moves to the next question; the last one
/// sends every answer, once. Taps after that are ignored until `reopen` (the answer did not land).
public struct QuestionSteps: Sendable, Equatable {
    public private(set) var step = 0
    public private(set) var answers: [String: String] = [:]
    public private(set) var sent = false

    public init() {}

    /// Every answer once the last question has one; nil before that and while sent.
    public mutating func commit(_ question: String, _ value: String, total: Int) -> [String: String]? {
        guard !sent else { return nil }
        answers[question] = value
        if step < total - 1 {
            step += 1
            return nil
        }
        sent = true
        return answers
    }

    public mutating func reopen() { sent = false }
}
