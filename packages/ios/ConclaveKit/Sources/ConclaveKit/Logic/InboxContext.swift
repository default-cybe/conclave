import Foundation

/// Read-only context above an approval or question on the wide Inbox (web home/SessionContext.tsx): the
/// session's last assistant message with words, and the tool calls after it as log lines.
public struct InboxContext: Sendable, Hashable {
    public struct Tool: Sendable, Hashable, Identifiable {
        public var id: String
        /// "Bash", "Read", "Search", "MCP".
        public var verb: String
        /// The command, path, pattern, URL or query.
        public var target: String
        /// "waiting on you", "failed", "done in 3s", "12 lines".
        public var result: String
        /// warn, fault or nil.
        public var tone: String?
    }

    /// The last assistant message that has words.
    public var said: Message?
    public var saidText = ""
    public var tools: [Tool] = []
    /// Tool calls before the last eight.
    public var hidden = 0

    public static let maxTools = 8

    public static func of(_ messages: [Message], pending: String?) -> InboxContext? {
        guard !messages.isEmpty else { return nil }
        let start = messages.lastIndex { $0.role == .assistant && !text($0).isEmpty }
        let tail = start.map { Array(messages[$0...]) } ?? Array(messages.suffix(6))
        var results: [String: ToolResultBlock] = [:]
        for m in messages { for case .toolResult(let r) in m.content { results[r.toolUseId] = r } }
        let uses = tail.flatMap { m in m.content.compactMap { b -> ToolUseBlock? in if case .toolUse(let u) = b { return u } else { return nil } } }
        let tools = uses.suffix(maxTools).map { u -> Tool in
            let r = words(results[u.id], pending: u.id == pending && results[u.id] == nil)
            return Tool(id: u.id, verb: verb(u.name), target: target(u.input), result: r.0, tone: r.1)
        }
        let said = start.map { messages[$0] }
        return InboxContext(said: said, saidText: said.map(text) ?? "", tools: tools, hidden: max(0, uses.count - maxTools))
    }

    static func verb(_ name: String) -> String {
        if name.hasPrefix("mcp__") { return "MCP" }
        let map = ["Bash": "Bash", "Shell": "Bash", "Read": "Read", "Edit": "Edit", "MultiEdit": "Edit", "Write": "Write", "Grep": "Search", "Glob": "Search", "WebFetch": "Fetch", "WebSearch": "Search", "Task": "Agent", "TodoWrite": "Plan"]
        return map[name] ?? name
    }

    static func target(_ input: JSONObject) -> String {
        for k in ["command", "file_path", "path", "pattern", "url", "query", "description"] {
            if let s = input[k]?.string { return s }
        }
        return ""
    }

    static func words(_ r: ToolResultBlock?, pending: Bool) -> (String, String?) {
        if pending { return ("waiting on you", "warn") }
        guard let r else { return ("", nil) }
        if r.isError { return ("failed", "fault") }
        if let ms = r.meta?["durationMs"]?.number, ms > 0 { return ("done in \(max(1, Int((ms / 1000).rounded())))s", nil) }
        let body = r.content.string ?? (r.content.array ?? []).compactMap { $0.object?["text"]?.string }.joined(separator: "\n")
        let lines = body.split(separator: "\n").count
        return (lines > 0 ? "\(lines) \(lines == 1 ? "line" : "lines")" : "done", nil)
    }

    /// The message's words, bold marks and heading hashes taken out.
    static func text(_ m: Message) -> String {
        let t = m.content.compactMap { b -> String? in if case .text(let s) = b { return s } else { return nil } }.joined(separator: "\n")
        let unbold = t.replacingOccurrences(of: #"\*\*([^*]+)\*\*"#, with: "$1", options: .regularExpression)
        return unbold.replacingOccurrences(of: #"(?m)^#+\s*"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
