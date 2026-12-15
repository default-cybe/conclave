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

    private static func str(_ a: ApprovalRequest, _ k: String) -> String? { a.input[k]?.string.flatMap { $0.isEmpty ? nil : $0 } }

    /// The agent's reason, unquoted: the call's description, reason or justification (web ApprovalCard reason).
    public static func reason(_ a: ApprovalRequest) -> String? { said(a.input) }

    private static func said(_ input: JSONObject) -> String? {
        ["description", "reason", "justification"].lazy
            .compactMap { input[$0]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
    }

    /// An Edit's change as a unified diff (web ApprovalCard editDiff), drawn inline; nil for a command
    /// and for a Write, whose content is the body (`diff` has it for the sheet).
    public static func editDiff(_ a: ApprovalRequest) -> String? {
        ["diff", "old_string", "new_string"].contains { str(a, $0) != nil } ? diff(a.input) : nil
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

    /// "Waiting 42 s", "Waiting 2 min", "Waiting 1h 5m": how long an approval has waited (web waitWords).
    public static func waitWords(_ ms: Int64) -> String {
        let s = max(0, ms / 1000)
        if s < 60 { return "Waiting \(s) s" }
        if s < 3600 { return "Waiting \(s / 60) min" }
        let m = (s % 3600) / 60
        return "Waiting \(s / 3600)h" + (m > 0 ? " \(m)m" : "")
    }

    /// The agent's reason, in curly quotes: the call's description, reason or justification (web
    /// ApprovalCard). Nil when it only repeats [line].
    public static func reason(_ input: JSONObject, line: String) -> String? {
        guard let r = said(input), r != line.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        return "“\(r)”"
    }

    /// The rule "Always allow" saves: the hub's suggestion, else the tool with any input.
    public static func alwaysRule(_ a: ApprovalRequest) -> String { a.suggestedRule ?? "\(a.tool)(*)" }

    /// An edit's changes as a unified diff (web editDiff): the call's diff, else old and new text
    /// as one hunk, else a Write's content as added lines. Nil for a command or anything else.
    public static func diff(_ input: JSONObject) -> String? {
        if input["command"] != nil { return nil }
        func s(_ k: String) -> String? { input[k]?.string.flatMap { $0.isEmpty ? nil : $0 } }
        if let d = s("diff") { return d }
        let path = s("file_path") ?? s("path") ?? "file"
        let old = s("old_string"), new = s("new_string")
        if old != nil || new != nil {
            let o = (old ?? "").components(separatedBy: "\n"), n = (new ?? "").components(separatedBy: "\n")
            return (["--- a/\(path)", "+++ b/\(path)", "@@ -1,\(o.count) +1,\(n.count) @@"] + o.map { "-" + $0 } + n.map { "+" + $0 }).joined(separator: "\n")
        }
        guard let content = input["content"]?.string else { return nil }
        let n = content.components(separatedBy: "\n")
        return (["--- /dev/null", "+++ b/\(path)", "@@ -0,0 +1,\(n.count) @@"] + n.map { "+" + $0 }).joined(separator: "\n")
    }

    /// "1 of 2" beside a question when one request asks several; nil for one.
    public static func questionStep(_ step: Int, _ total: Int) -> String? { stepWords(step, of: total) }
}

/// A question card's state (Android QuestionFlow, web QuestionCard): the step on screen, the answers
/// so far, the step's picks and typed words, and whether the answers are on their way. A step's picks
/// and words clear only when it moves on, so a send that failed keeps them to send again.
public struct QuestionFlow: Equatable, Sendable {
    public private(set) var total: Int
    public var step = 0
    public var answers: [String: String] = [:]
    public var picked: [String] = []
    public var reply = ""
    public var sending = false

    public init(total: Int = 0) { self.total = total }

    /// A multiple choice tap: picks or unpicks [label].
    public func pick(_ label: String) -> QuestionFlow {
        guard !sending else { return self }
        var f = self
        f.picked = picked.contains(label) ? picked.filter { $0 != label } : picked + [label]
        return f
    }

    /// Answers the step's question: the next step, or on the last one the whole set to send, once
    /// (nil while one is on its way).
    public func answer(_ question: String, _ value: String) -> (QuestionFlow, [String: String]?) {
        guard !sending else { return (self, nil) }
        var f = self
        f.answers[question] = value
        if step < total - 1 {
            f.step += 1
            f.picked = []
            f.reply = ""
            return (f, nil)
        }
        f.sending = true
        return (f, f.answers)
    }

    /// The send finished: went through, the card leaves still sending; failed, ready to send again.
    public func settled(ok: Bool) -> QuestionFlow {
        var f = self
        if !ok { f.sending = false }
        return f
    }

    /// Sent and not yet settled (the QuestionSteps name).
    public var sent: Bool { sending }

    /// `answer` in place, for a card that learns the count late: every answer once the last question
    /// has one; nil before that and while sent.
    public mutating func commit(_ question: String, _ value: String, total: Int) -> [String: String]? {
        self.total = total
        let (f, all) = answer(question, value)
        self = f
        return all
    }

    /// The answer did not land: ready to send again.
    public mutating func reopen() { self = settled(ok: false) }
}

/// The question card's steps under their earlier name: one type, QuestionFlow.
public typealias QuestionSteps = QuestionFlow

/// An approval card's state (Android ApprovalFlow): the answer tapped, held while it is on its way so
/// a second tap sends nothing, and whether "Always allow this?" is open. Cancelling it sends nothing.
public struct ApprovalFlow: Equatable, Sendable {
    public enum Choice: Sendable { case once, session, always, deny }
    public var decided: Choice?
    public var confirmingAlways = false

    public init() {}

    /// Taps [c]: the new state and whether to send it.
    public func decide(_ c: Choice) -> (ApprovalFlow, Bool) {
        guard decided == nil else { return (self, false) }
        var f = ApprovalFlow()
        f.decided = c
        return (f, true)
    }

    public func askAlways() -> ApprovalFlow {
        var f = self
        if decided == nil { f.confirmingAlways = true }
        return f
    }

    public func cancelAlways() -> ApprovalFlow {
        var f = self
        f.confirmingAlways = false
        return f
    }

    public func confirmAlways() -> (ApprovalFlow, Bool) { cancelAlways().decide(.always) }

    /// The request finished: went through, still confirmed while it leaves; failed, ready again.
    public func settled(ok: Bool) -> ApprovalFlow {
        var f = self
        if !ok { f.decided = nil }
        return f
    }
}

