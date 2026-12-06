import Foundation

/// A comment the owner leaves on a line of a diff (web lineComments.ts). They collect per session in
/// the tray over the composer and go to the agent as one message: file:line, the quoted line and the comment.
public struct LineComment: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var path: String
    /// The new file's line, or the old file's when the line was removed; nil when the diff has no numbers.
    public var line: Int?
    public var removed: Bool?
    /// The line as the diff shows it, with its sign ("+", "-" or " ").
    public var quote: String
    public var text: String
    /// An element picked in a Code session's Preview: quote is the hub's text, already fenced as untrusted page data.
    public var pick: Bool?

    public init(id: String = "c" + UUID().uuidString.prefix(8).lowercased(), path: String, line: Int? = nil, removed: Bool? = nil, quote: String, text: String, pick: Bool? = nil) {
        self.id = id
        self.path = path
        self.line = line
        self.removed = removed
        self.quote = quote
        self.text = text
        self.pick = pick
    }
}

public enum LineComments {
    /// Each line's place in the old and new file, read from the hunk headers ("@@ -12,3 +12,4 @@").
    /// Lines before any hunk header, and hunk and meta lines, have none.
    public static func numbers(_ lines: [DiffLine]) -> [(old: Int?, new: Int?)] {
        var old: Int?, new: Int?
        return lines.map { l in
            switch l.kind {
            case .hunk:
                (old, new) = hunkStart(l.text)
                return (nil, nil)
            case .meta: return (nil, nil)
            case .context:
                defer { old = old.map { $0 + 1 }; new = new.map { $0 + 1 } }
                return (old, new)
            case .del:
                defer { old = old.map { $0 + 1 } }
                return (old, nil)
            case .add:
                defer { new = new.map { $0 + 1 } }
                return (nil, new)
            }
        }
    }

    /// "@@ -12,3 +14,4 @@" is (12, 14); a header without numbers ("@@ edit 1 @@") is (nil, nil).
    static func hunkStart(_ header: String) -> (Int?, Int?) {
        func after(_ sign: Character) -> Int? {
            guard let i = header.firstIndex(of: sign) else { return nil }
            return Int(header[header.index(after: i)...].prefix { $0.isNumber })
        }
        return (after("-"), after("+"))
    }

    /// A comment on one line of a diff; nil for hunk and meta lines.
    public static func on(path: String, line: DiffLine, number: (old: Int?, new: Int?), text: String) -> LineComment? {
        guard line.kind == .add || line.kind == .del || line.kind == .context else { return nil }
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return nil }
        let quote = line.kind == .context && !line.text.hasPrefix(" ") ? " " + line.text : line.text
        let removed = line.kind == .del
        return LineComment(path: path, line: removed ? number.old : number.new, removed: removed ? true : nil, quote: quote, text: words)
    }

    /// "src/a.ts:12", "(removed)" when the number is the old file's.
    public static func place(_ c: LineComment) -> String {
        c.path + (c.line.map { ":\($0)" } ?? "") + (c.removed == true ? " (removed)" : "")
    }

    /// "on the diff", "on the Preview", or both (web formatComments).
    public static func whereWords(_ list: [LineComment]) -> String {
        let picks = list.filter { $0.pick == true }.count
        return picks == 0 ? "on the diff" : picks == list.count ? "on the Preview" : "on the diff and the Preview"
    }

    /// The one message the agent gets: each place, the quoted line in a diff block, then the comment.
    /// A pick goes as the comment and then the hub's fenced page text, as it came.
    public static func format(_ list: [LineComment]) -> String {
        let parts = list.map { c -> String in
            if c.pick == true { return "\(c.text)\n\(c.quote)" }
            var fence = "```"
            while c.quote.contains(fence) { fence += "`" }
            return "\(place(c))\n\(fence)diff\n\(c.quote)\n\(fence)\n\(c.text)"
        }
        let head = list.count == 1 ? "A comment" : "\(list.count) comments"
        return head + " " + whereWords(list) + ":\n\n" + parts.joined(separator: "\n\n")
    }
}
