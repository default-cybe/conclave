import Foundation

/// The review desk of one Security session (web features/review/model.ts): the session's finding
/// notices as read-only rows, an imported report as rows, the counts, filters and the Markdown draft.
/// Nothing here calls the hub, a model or the network.
public enum ReviewDesk {
    /// Not "Tone": an app extension of this type would then shadow the app's colour Tone.
    public enum Shade: String, Sendable { case ok, warn, fault, dim }
    public enum Source: String, Sendable { case session, imported }

    public struct Item: Sendable, Hashable, Identifiable {
        public var key: String
        public var title: String
        /// The state as a word ("confirmed", "needs review"), also its group and filter value.
        public var state: String
        public var tone: Shade
        public var detail: String
        public var location: String?
        public var severity: String?
        /// A session finding: its notice, for Show in chat and the card's parts.
        public var messageId: String?
        public var meta: JSONObject?
        public var id: String { key }
    }

    public struct Slice: Sendable, Hashable {
        public var label: String
        public var count: Int
        public var tone: Shade
    }

    public struct Note: Sendable, Hashable {
        public var note: String
        public var fix: String
        public init(note: String = "", fix: String = "") {
            self.note = note
            self.fix = fix
        }
        public var isEmpty: Bool { ReviewImports.trim(note).isEmpty && ReviewImports.trim(fix).isEmpty }
    }

    public static let sessionGroups = ["confirmed", "partial", "refuted"]
    public static let importGroups = ["needs review", "passed", "not scored"]
    static let tones: [String: Shade] = ["confirmed": .ok, "partial": .warn, "refuted": .fault, "needs review": .warn, "passed": .ok, "not scored": .dim]

    public static func isFinding(_ m: Message) -> Bool { m.meta?["type"]?.string == "finding" }

    /// The finding notices in this transcript, oldest first; an unknown state reads partial.
    public static func findingItems(_ messages: [Message]) -> [Item] {
        messages.compactMap { m in
            guard isFinding(m), let f = m.meta else { return nil }
            let s = f["state"]?.string
            let state = s == "confirmed" || s == "refuted" ? s! : "partial"
            let title = f["title"]?.string ?? ""
            let place = f["where"]?.string ?? ""
            return Item(key: "f:\(m.id)", title: title.isEmpty ? "Untitled finding" : title, state: state, tone: tones[state]!,
                        detail: f["summary"]?.string ?? "", location: place.isEmpty ? nil : place, messageId: m.id, meta: f)
        }
    }

    /// An imported report's rows. Keys carry the import number, so notes never move to a later file.
    public static func importItems(_ r: ReviewReport, importId: Int) -> [Item] {
        r.items.enumerated().map { i, it in
            let word = it.state == .passed ? "passed" : it.state == .unscored ? "not scored" : "needs review"
            return Item(key: "i\(importId):\(i)", title: it.title.isEmpty ? "Untitled result" : it.title, state: word, tone: tones[word]!,
                        detail: it.detail, location: it.location, severity: it.severity)
        }
    }

    /// Counts per group in order; groups with none stay, so the words do not move. An import uses the file's own totals.
    public static func breakdown(_ items: [Item], _ source: Source, report: ReviewReport? = nil) -> [Slice] {
        if source == .imported, let t = report?.totals {
            return [Slice(label: "failed", count: t.failed, tone: .fault), Slice(label: "passed", count: t.passed, tone: .ok), Slice(label: "not scored", count: t.unscored, tone: .dim)]
        }
        return (source == .session ? sessionGroups : importGroups).map { g in Slice(label: g, count: items.filter { $0.state == g }.count, tone: tones[g]!) }
    }

    /// One group (or "all") and words in the title, detail, place or severity.
    public static func filter(_ items: [Item], group: String, query: String) -> [Item] {
        let q = ReviewImports.trim(query).lowercased()
        return items.filter { i in
            (group == "all" || i.state == group) && (q.isEmpty || [i.title, i.detail, i.location, i.severity].contains { $0?.lowercased().contains(q) == true })
        }
    }

    // MARK: - Draft

    /// A fence longer than any backtick run inside, so the text cannot close it.
    static func fenced(_ text: String) -> String {
        var run = 0, longest = 0
        for c in text { if c == "`" { run += 1; longest = max(longest, run) } else { run = 0 } }
        let f = String(repeating: "`", count: max(3, longest + 1))
        return "\(f)text\n\(text)\n\(f)"
    }

    /// One line of untrusted text: no line breaks, so it cannot start a heading or a list.
    static func line(_ s: String?) -> String {
        ReviewImports.trim(String(String.UnicodeScalarView((s ?? "").unicodeScalars.map { ReviewImports.isSpace($0) ? " " : $0 })))
            .split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ")
    }

    static func block(_ i: Item, _ n: Note?) -> String {
        var out = ["### \(line(i.title))", "", "- State: \(i.state)"]
        if let l = i.location { out.append("- Where: \(line(l))") }
        if let s = i.severity { out.append("- Severity: \(line(s))") }
        if !i.detail.isEmpty { out += ["", fenced(i.detail)] }
        if let ev = i.meta?["oracle"]?["evidence"]?.string, !ev.isEmpty { out += ["", "Evidence, as recorded in the session:", "", fenced(ev)] }
        let note = ReviewImports.trim(n?.note ?? ""), fix = ReviewImports.trim(n?.fix ?? "")
        if !note.isEmpty { out += ["", "Notes:", "", fenced(note)] }
        if !fix.isEmpty { out += ["", "Remediation:", "", fenced(fix)] }
        return out.joined(separator: "\n")
    }

    public struct Imported: Sendable, Hashable {
        public var name: String
        public var report: ReviewReport
        public var items: [Item]
        public init(name: String, report: ReviewReport, items: [Item]) {
            self.name = name
            self.report = report
            self.items = items
        }
    }

    /// The Markdown draft: the session's findings, then the imported file, each with its notes. Never sent.
    public static func draft(project: String, findings: [Item], imported: Imported?, notes: [String: Note]) -> String {
        var out = ["# Review draft" + (project.isEmpty ? "" : ": \(line(project))"), "", "Draft from the Conclave review desk. Not submitted. Check every line before you share it.", ""]
        out += ["## Findings from this session (\(findings.count))", ""]
        if findings.isEmpty { out += ["None.", ""] }
        for i in findings { out += [block(i, notes[i.key]), ""] }
        if let d = imported {
            out += ["## Imported \(d.report.format.rawValue) report: \(line(d.name))", "", "A local file, read on this device. Not checked by Conclave.", ""]
            if let t = d.report.totals { out += ["Totals in the file: \(t.passed) passed, \(t.failed) failed, \(t.unscored) not scored.", ""] }
            if d.report.omitted > 0 { out += ["\(d.report.omitted) more results in the file are not listed.", ""] }
            for i in d.items { out += [block(i, notes[i.key]), ""] }
        }
        var s = out.joined(separator: "\n")
        while s.last?.isWhitespace == true { s.removeLast() }
        return s + "\n"
    }

    /// The draft's file name: the project with anything but word characters, dots and dashes as "-".
    public static func draftName(_ project: String) -> String {
        let base = project.isEmpty ? "session" : project
        var out = "", dash = false
        for c in base.unicodeScalars {
            let keep = c.isASCII && (CharacterSet.alphanumerics.contains(c) || c == "_" || c == "." || c == "-")
            if keep { out.unicodeScalars.append(c); dash = false } else if !dash { out += "-"; dash = true }
        }
        return "review-draft-\(out).md"
    }

    // MARK: - Review or chat

    public enum View: String, Sendable, CaseIterable { case review, chat, split }

    /// The chat must show: a request waits, a message is queued, or the session waits on an answer.
    public static func needsChat(asks: Int, queued: Int, status: SessionStatus) -> Bool {
        asks > 0 || queued > 0 || status == .waitingApproval || status == .waitingInput
    }

    /// Side by side needs room, else the chat (never the desk, so nothing in the chat hides).
    public static func shown(_ v: View, roomy: Bool) -> View { v == .split && !roomy ? .chat : v }
}
