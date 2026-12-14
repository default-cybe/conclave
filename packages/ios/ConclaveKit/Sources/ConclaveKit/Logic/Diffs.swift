import Foundation

/// One line of a unified diff, sorted for colour (Android logic/Tools.kt DiffLine).
public struct DiffLine: Sendable, Hashable {
    public enum Kind: Sendable { case add, del, hunk, meta, context }
    public let kind: Kind
    public let text: String
    public init(_ kind: Kind, _ text: String) { self.kind = kind; self.text = text }
}

/// The red and green lines of an Edit, MultiEdit or Write call (Android Diffs, web ToolRows).
public enum Diffs {
    public static func isEditTool(_ name: String) -> Bool {
        ["Edit", "Write", "MultiEdit", "NotebookEdit"].contains(name)
    }

    public static func parse(_ diff: String) -> [DiffLine] {
        var lines = diff.components(separatedBy: "\n")
        if lines.last == "" { lines.removeLast() }
        return lines.map { l in
            let kind: DiffLine.Kind
            if l.hasPrefix("+++") || l.hasPrefix("---") || l.hasPrefix("diff ") || l.hasPrefix("index ")
                || l.hasPrefix("new file") || l.hasPrefix("deleted file") { kind = .meta }
            else if l.hasPrefix("@@") { kind = .hunk }
            else if l.hasPrefix("+") { kind = .add }
            else if l.hasPrefix("-") { kind = .del }
            else { kind = .context }
            return DiffLine(kind, l)
        }
    }

    /// The hub's unified diff when the result has one, else one built from the call's input.
    public static func forTool(_ use: ToolUseBlock, _ result: ToolResultBlock?) -> [DiffLine]? {
        if let d = result?.meta?["diff"]?.string, !d.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return parse(d) }
        let input = use.input
        switch use.name {
        case "Edit":
            guard let old = input["old_string"]?.string, let new = input["new_string"]?.string else { return nil }
            return simple(old, new)
        case "MultiEdit":
            guard let edits = input["edits"]?.array else { return nil }
            return edits.enumerated().flatMap { i, e in
                [DiffLine(.hunk, "@@ edit \(i + 1) @@")] + simple(e["old_string"]?.string ?? "", e["new_string"]?.string ?? "")
            }
        case "Write":
            guard let content = input["content"]?.string else { return nil }
            return content.components(separatedBy: "\n").map { DiffLine(.add, "+" + $0) }
        default: return nil
        }
    }

    private static func simple(_ old: String, _ new: String) -> [DiffLine] {
        let del = old.isEmpty ? [] : old.components(separatedBy: "\n").map { DiffLine(.del, "-" + $0) }
        let add = new.isEmpty ? [] : new.components(separatedBy: "\n").map { DiffLine(.add, "+" + $0) }
        return del + add
    }
}
