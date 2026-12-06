import Foundation

/// A background task that ended and reported back: a Task or Delegate subagent (`id`: its session) or
/// a workflow run (`id`: the run). The hub writes a notice line and hands the report to the model in a
/// user message that holds only a reminder; the app draws the two as one row, "Message from subagent …",
/// that opens to the report (web features/chat/agentResult.ts, Android logic/AgentResults.kt).
public struct AgentResult: Sendable, Hashable {
    public var type: String
    public var id: String
    public var label: String
    public var agent: String?
    /// completed, failed or stopped.
    public var state: String
    public var report: String?

    public var title: String { "Message from \(type == "workflow" ? "workflow" : "subagent") \(label)".trimmingCharacters(in: .whitespaces) }
    public var stateWord: String { state == "completed" ? "done" : state }
    public var failed: Bool { state == "failed" }
}

public enum AgentResults {
    private static let subagent = try! NSRegularExpression(pattern: #"<subagent_result session="([^"]*)" agent="([^"]*)" state="([^"]*)" description="([^"]*)">\n?([\s\S]*?)\n?</subagent_result>"#)
    private static let workflow = try! NSRegularExpression(pattern: #"<workflow_result run="([^"]*)" name="([^"]*)" status="([^"]*)">\n?([\s\S]*?)\n?</workflow_result>"#)
    /// A hub from before meta.agentResult wrote only this line.
    private static let oldNotice = try! NSRegularExpression(pattern: #"^Background task (finished|failed): (.+?)\.?$"#)

    private static func groups(_ re: NSRegularExpression, _ text: String) -> [[String]] {
        let ns = text as NSString
        return re.matches(in: text, range: NSRange(location: 0, length: ns.length)).map { m in
            (1..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? "" : ns.substring(with: m.range(at: $0)) }
        }
    }

    /// The reports in a block of text the hub wrote for the model.
    public static func parse(_ text: String) -> [AgentResult] {
        let subs = groups(subagent, text).map { g in
            AgentResult(type: "subagent", id: g[0], label: g[3], agent: g[1], state: g[2] == "completed" ? "completed" : "failed", report: g[4].trimmingCharacters(in: .whitespacesAndNewlines))
        }
        let runs = groups(workflow, text).map { g in
            AgentResult(type: "workflow", id: g[0], label: g[1], agent: nil, state: g[2] == "done" ? "completed" : g[2] == "stopped" ? "stopped" : "failed", report: g[3].trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return subs + runs
    }

    /// The reports a user message hands the model.
    public static func resultsIn(_ m: Message) -> [AgentResult] {
        guard m.role == .user else { return [] }
        return m.content.flatMap { b -> [AgentResult] in
            if case .text(let t) = b, t.contains("_result ") { parse(t) } else { [] }
        }
    }

    /// The task a notice line is about: meta.agentResult, or the words of an older hub. Nil for any other notice.
    public static func ofNotice(_ m: Message) -> AgentResult? {
        guard m.kind == .notice else { return nil }
        if m.meta?["kind"]?.string == "agent-result", let ref = m.meta?["agentResult"] {
            guard let type = ref["type"]?.string else { return nil }
            return AgentResult(type: type, id: ref["id"]?.string ?? "", label: ref["label"]?.string ?? "", agent: ref["agent"]?.string, state: ref["state"]?.string ?? "completed")
        }
        guard let g = groups(oldNotice, m.content.plainText).first else { return nil }
        return AgentResult(type: "subagent", id: "", label: g[1], agent: nil, state: g[0] == "finished" ? "completed" : "failed")
    }

    /// How the hub writes a label into the block's attribute (core engine/subagent.ts attr).
    private static func attr(_ v: String) -> String {
        v.replacingOccurrences(of: #"[\r\n]+"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "<", with: "(").replacingOccurrences(of: ">", with: ")")
    }

    /// The row for a notice line, with its report from the message that carries it (by id, or by label for an old notice).
    public static func forNotice(_ messages: [Message], _ notice: Message) -> AgentResult? {
        guard var ref = ofNotice(notice) else { return nil }
        for m in messages where m.role == .user && m.seq >= notice.seq {
            if let r = resultsIn(m).first(where: { $0.type == ref.type && (ref.id.isEmpty ? $0.label == attr(ref.label) : $0.id == ref.id) }) {
                ref.report = r.report
                break
            }
        }
        return ref
    }
}
