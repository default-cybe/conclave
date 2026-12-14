import Foundation

/// One fan-out as one card (web chat/fanOut.ts). The Task and Delegate calls of one assistant message
/// are one card; each call is a line. What arrives later about a subagent folds into its line: the
/// hub's result notice and the report it hands the model (by the subagent's session id), and the
/// TaskWait, TaskList, TaskResult and TaskContinue calls whose task ids all belong to cards. A notice
/// with prose or a message of yours between it and its card stays as a small "Updated" line.
public enum FanOut {
    public static let taskTools: Set<String> = ["TaskWait", "TaskList", "TaskResult", "TaskContinue"]

    /// What the transcript says about one subagent, past its Task call.
    public struct News: Sendable, Hashable {
        /// The id of the assistant message that made the call.
        public var card: String
        public var toolId: String
        public var label: String
        /// The subagent's session, once its result named it.
        public var child: String?
        /// How its latest round ended: completed, failed, stopped or limited.
        public var state: String?
        public var report: String?
        public var finishedAt: Int64?
        /// 1, then 2 after a TaskContinue.
        public var round = 1
        var breaks: Int
    }

    /// A result notice a card holds: hidden, or a small "Updated" line where it arrived.
    public struct Notice: Sendable, Hashable {
        public var hide: Bool
        public var card: String
        public var label: String
        public var state: String

        /// "Updated: count widgets finished."
        public var words: String {
            let ended = ["completed": "finished", "failed": "failed", "limited": "stopped at a usage limit", "stopped": "was stopped"][state] ?? state
            return "Updated: \(label) \(ended)."
        }
    }

    public struct Index: Sendable {
        public var byTool: [String: News] = [:]
        /// Task tool calls a card draws: never a row of their own.
        public var folded: Set<String> = []
        /// By notice id.
        public var notices: [String: Notice] = [:]

        public init() {}
    }

    public enum LineState: String, Sendable { case running, done, failed, limited, pending }

    static func base(_ name: String) -> String {
        name.hasPrefix("mcp__") ? name.components(separatedBy: "__").dropFirst(2).joined(separator: "__") : name
    }

    /// web workName: Task, Delegate, and an Agent call with a subagent type.
    public static func isTask(_ u: ToolUseBlock) -> Bool {
        let b = base(u.name)
        if b == "Task" || b == "Delegate" { return true }
        return u.name == "Agent" && (u.input["subagent_type"]?.string != nil || (u.input["description"]?.string != nil && u.input["prompt"]?.string != nil))
    }

    /// The line's name: the description; for Delegate, else the brief's first line.
    public static func label(_ u: ToolUseBlock) -> String {
        func s(_ k: String) -> String? { u.input[k]?.string.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0.trimmingCharacters(in: .whitespacesAndNewlines) } }
        if base(u.name) == "Delegate" {
            let first = s("prompt")?.components(separatedBy: .newlines).first?.trimmingCharacters(in: .whitespaces)
            return s("description") ?? (first?.isEmpty == false ? first! : "Delegated work")
        }
        return s("description") ?? s("subagent_type") ?? "Subagent"
    }

    private static let sessionIds = try! NSRegularExpression(pattern: #"\bses_[A-Za-z0-9_-]+"#)

    /// The task ids a task tool call is about: its input, else the ids its result lists.
    static func taskIds(_ input: JSONObject, _ result: String?) -> [String] {
        let own = ([input["id"]?.string] + (input["ids"]?.array ?? []).map(\.string)).compactMap { $0 }.filter { !$0.isEmpty }
        if !own.isEmpty { return own }
        guard let result else { return [] }
        let ns = result as NSString
        var seen: [String] = []
        for m in sessionIds.matches(in: result, range: NSRange(location: 0, length: ns.length)) {
            let id = ns.substring(with: m.range)
            if !seen.contains(id) { seen.append(id) }
        }
        return seen
    }

    public static func index(_ messages: [Message]) -> Index {
        var idx = Index()
        var byChild: [String: String] = [:]
        var tasks: [String: (name: String, input: JSONObject, result: String?, done: Bool)] = [:]
        var order: [String] = []
        var breaks = 0
        for m in messages {
            if m.kind == .notice {
                guard let ref = AgentResults.ofNotice(m), ref.type == "subagent", let tid = byChild[ref.id], var kid = idx.byTool[tid] else { continue }
                kid.state = ref.state
                kid.finishedAt = m.createdAt
                idx.byTool[tid] = kid
                idx.notices[m.id] = Notice(hide: breaks <= kid.breaks, card: kid.card, label: kid.label, state: ref.state)
                continue
            }
            if m.role == .user {
                let quiet = m.content.allSatisfy { b in
                    if case .toolResult = b { return true }
                    return b.isReminder
                }
                if !quiet { breaks += 1 }
                for b in m.content {
                    guard case .toolResult(let r) = b else { continue }
                    let text = r.text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if var kid = idx.byTool[r.toolUseId] {
                        if let c = r.meta?["sessionId"]?.string, !c.isEmpty { byChild[c] = r.toolUseId; kid.child = c }
                        if text.range(of: #"^Subagent \S+ hit a usage limit"#, options: .regularExpression) != nil { kid.state = "limited" }
                        else if r.meta?["background"]?.bool != true, !text.isEmpty { kid.report = text }
                        idx.byTool[r.toolUseId] = kid
                        continue
                    }
                    guard var t = tasks[r.toolUseId] else { continue }
                    t.result = r.text
                    t.done = true
                    tasks[r.toolUseId] = t
                    if t.name == "TaskResult", !r.isError, let id = t.input["id"]?.string, let tid = byChild[id] { idx.byTool[tid]?.report = text }
                }
                // the reports the hub handed the model: the latest for each child
                for r in AgentResults.resultsIn(m) where r.type == "subagent" {
                    guard let tid = byChild[r.id], let rep = r.report, !rep.isEmpty, rep.lowercased() != "(the subagent produced no final answer)" else { continue }
                    idx.byTool[tid]?.report = rep
                }
                continue
            }
            for b in m.content {
                if case .text(let s) = b, !b.isReminder, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { breaks += 1 }
                guard case .toolUse(let u) = b else { continue }
                if isTask(u) {
                    idx.byTool[u.id] = News(card: m.id, toolId: u.id, label: label(u), breaks: breaks)
                } else if taskTools.contains(base(u.name)) {
                    tasks[u.id] = (base(u.name), u.input, nil, false)
                    order.append(u.id)
                    // a new round: the last one's ending no longer holds
                    if base(u.name) == "TaskContinue", let id = u.input["id"]?.string, let tid = byChild[id] {
                        idx.byTool[tid]?.round += 1
                        idx.byTool[tid]?.state = nil
                        idx.byTool[tid]?.finishedAt = nil
                    }
                }
            }
        }
        for id in order {
            guard let t = tasks[id] else { continue }
            let ids = taskIds(t.input, t.result)
            // a TaskWait or TaskList for all tasks still running: about the cards there are
            let fold = ids.isEmpty ? !t.done && !byChild.isEmpty : ids.allSatisfy { byChild[$0] != nil }
            if fold { idx.folded.insert(id) }
        }
        return idx
    }

    /// What the call and the child's session say, before the hub's word on the round.
    public static func live(result: ToolResultBlock?, child: Session?, parentLive: Bool) -> LineState {
        let busy: Set<SessionStatus> = [.running, .waitingApproval, .waitingInput]
        let bg = child?.meta?["background"]?["state"]?.string
        let childLive = child.map { busy.contains($0.status) && (bg == nil || bg == "running") } ?? false
        let background = result?.meta?["background"]?.bool == true
        if let result, !(background && !result.isError) { return result.isError ? .failed : .done }
        if result != nil { return childLive ? .running : .done }
        // a child not started yet still counts on the parent's turn
        if childLive || (parentLive && (child == nil || (child!.status == .idle && child!.stats.messages == 0))) { return .running }
        return .pending
    }

    public static func lineState(_ live: LineState, _ news: News?) -> LineState {
        switch news?.state ?? "" {
        case "limited": .limited
        case "failed", "stopped": .failed
        case "completed": .done
        default: live
        }
    }

    /// "4 subagents, 2 running, 1 failed": the card's header.
    public static func words(_ states: [LineState]) -> String {
        func n(_ s: LineState) -> Int { states.filter { $0 == s }.count }
        var parts = ["\(states.count) \(states.count == 1 ? "subagent" : "subagents")"]
        if n(.running) > 0 { parts.append("\(n(.running)) running") }
        if n(.failed) > 0 { parts.append("\(n(.failed)) failed") }
        if n(.limited) > 0 { parts.append("\(n(.limited)) limited") }
        return parts.joined(separator: ", ")
    }

    public static func stateWord(_ s: LineState) -> String { s == .pending ? "stopped" : s.rawValue }

    /// The first line of a report, as plain words.
    public static func firstLine(_ report: String?) -> String {
        for l in (report ?? "").components(separatedBy: .newlines) {
            let t = l.replacingOccurrences(of: #"^[#>*\-\s]+"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"[*_`]"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            if !t.isEmpty { return t }
        }
        return ""
    }

    /// What a closed line says under its label, and whether it is a warning (true) or a fault (false).
    public static func detail(_ s: LineState, report: String?, now: String?) -> (text: String, warn: Bool?) {
        let first = firstLine(report)
        switch s {
        case .running: return (now ?? "Starting", nil)
        case .limited: return first.isEmpty ? ("Stopped at a usage limit before it answered.", true) : (first, nil)
        case .failed: return (first.isEmpty ? "Failed before it answered." : first, false)
        case .pending: return ("Stopped with the turn.", nil)
        case .done: return (first.isEmpty ? "Finished. The report is in its session." : first, nil)
        }
    }
}
