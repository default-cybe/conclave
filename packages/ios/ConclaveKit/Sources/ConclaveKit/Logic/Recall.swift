import Foundation

/// ↑ and ↓ in the composer walk the messages you sent in this session, like a shell's history (web
/// chat/recall.ts). ↑ starts from an empty box, or with the caret on the first line; the words typed
/// before it come back after the newest one. Once you edit a recalled message the arrows move the caret.
public struct Recall: Sendable, Equatable {
    /// Into the history, nil while not walking.
    public private(set) var index: Int?
    /// The box before the first ↑.
    public private(set) var draft = ""
    /// What the walk put in the box last.
    public private(set) var shown = ""

    public init() {}

    /// The words of your messages, oldest first, without empty ones or a repeat of the one before.
    public static func history(_ messages: [Message]) -> [String] {
        var out: [String] = []
        for m in messages where SessionActions.isOwn(m) {
            let t = m.content.visibleText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty, t != out.last { out.append(t) }
        }
        return out
    }

    /// Whether the arrow recalls here; false leaves it to the caret. `edge`: the caret is on the
    /// first line (↑) or the last line (↓).
    public func takes(up: Bool, text: String, edge: Bool, count: Int) -> Bool {
        let walking = index != nil && text == shown
        guard text.isEmpty || (edge && (index == nil || walking)) else { return false }
        if up { return walking ? index! > 0 : count > 0 }
        return walking
    }

    /// The box after the arrow, or nil when it does not recall (see `takes`).
    public mutating func move(up: Bool, text: String, edge: Bool, history: [String]) -> String? {
        guard takes(up: up, text: text, edge: edge, count: history.count) else { return nil }
        // a box emptied mid-walk starts a new one
        if let i = index, text == shown, i < history.count {
            let next = up ? i - 1 : i + 1
            if next >= history.count { let d = draft; reset(); return d }
            index = next
        } else {
            guard up else { return nil }
            draft = text
            index = history.count - 1
        }
        shown = history[index!]
        return shown
    }

    /// After a send, or when the session changes.
    public mutating func reset() { self = Recall() }
}
