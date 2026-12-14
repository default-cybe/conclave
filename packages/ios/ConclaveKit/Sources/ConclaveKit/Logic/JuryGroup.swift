import Foundation

/// A jury or debate run in the transcript as one group (web chat/Group.tsx analyzeJury, MessageList
/// units): the jurors' answers (asides with one `group`), the judge's verdict, the ballot, the tally.
public struct JuryGroup: Sendable, Hashable, Identifiable {
    public struct Row: Sendable, Hashable, Identifiable {
        public var message: Message
        public var pick: String?
        public var reason: String
        public var failed: Bool
        public var running: Bool
        public var id: String { message.id }
    }

    public var group: String
    public var debate: Bool
    public var members: [Message] = []
    public var verdict: Message?
    /// The owner's message the run answers (web unit.question), for Rerun.
    public var question: Message?
    public var id: String { "g:" + group }

    /// Ballot rows: each juror's pick and main reason, or why it failed.
    public func rows(running: Bool) -> [Row] {
        members.map { m in
            let failed = m.meta?["failed"]?.bool == true || m.stopReason == "error"
            let text = JuryWords.text(m)
            let live = running && m.stopReason == nil && !failed && text.isEmpty
            if failed {
                let why = m.meta?["error"]?.string ?? text.replacingOccurrences(of: #"^\(failed:\s*|\)$"#, with: "", options: .regularExpression)
                return Row(message: m, pick: nil, reason: why, failed: true, running: live)
            }
            let s = JuryWords.summary(m)
            return Row(message: m, pick: s.pick, reason: s.reason, failed: false, running: live)
        }
    }

    /// Votes per pick, the winner's first; the winner is the verdict's pick, else the pick its
    /// sentence names, else the most votes.
    public func tally(_ rows: [Row]) -> (tally: [(pick: String, models: [String])], winner: String?) {
        var order: [String] = []
        var votes: [String: [String]] = [:]
        for r in rows where !r.running {
            guard let p = r.pick else { continue }
            if votes[p] == nil { order.append(p) }
            votes[p, default: []].append(r.message.model ?? "")
        }
        let ordered = order.enumerated().sorted { a, b in
            let (x, y) = (votes[a.element]!.count, votes[b.element]!.count)
            return x != y ? x > y : a.offset < b.offset
        }.map(\.element)
        let word = JuryWords.verdictWord(JuryWords.split(verdict.map(JuryWords.text) ?? "").sentence).lowercased()
        let winner = verdict?.meta?["pick"]?.string ?? ordered.first { !word.isEmpty && word.contains($0.lowercased()) } ?? ordered.first
        let list = ordered.filter { $0 == winner } + ordered.filter { $0 != winner }
        return (list.map { ($0, votes[$0]!) }, winner)
    }

    /// A transcript row: a plain message, or a run gathered at its first message.
    public struct Unit: Sendable, Hashable, Identifiable {
        public var message: Message
        public var group: JuryGroup?
        public var id: String { message.id }
    }

    /// The transcript in order, with each run's members and verdict gathered at its first message.
    public static func units(_ messages: [Message], debateSession: Bool) -> [Unit] {
        var out: [Unit] = []
        var at: [String: Int] = [:]
        var lastUser: Message?
        for m in messages {
            if m.role == .user { lastUser = m }
            guard let g = m.group, m.kind != .notice, m.kind != .summary else { out.append(Unit(message: m)); continue }
            if at[g] == nil {
                let mode = m.meta?["mode"]?.string ?? (debateSession ? "debate" : "jury")
                at[g] = out.count
                out.append(Unit(message: m, group: JuryGroup(group: g, debate: mode == "debate", question: lastUser)))
            }
            let i = at[g]!
            if m.kind == .aside { out[i].group?.members.append(m) } else { out[i].group?.verdict = m }
        }
        return out
    }
}

/// Words for juries and second opinions (web chat/util.ts).
public enum JuryWords {
    /// "Ask both a follow-up", "Ask all three a follow-up": the jurors that did not fail (web followWord).
    public static func followWord(_ rows: [JuryGroup.Row]) -> String {
        let n = rows.filter { !$0.failed }.count
        let words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]
        return n == 2 ? "both" : "all " + (n < words.count ? words[n] : String(n))
    }

    public static func text(_ m: Message) -> String {
        m.content.compactMap { b -> String? in if case .text(let s) = b { return s } else { return nil } }.joined(separator: "\n\n")
    }

    /// The verdict's first sentence (bold or plain), and the rest (web splitVerdict).
    public static func split(_ text: String) -> (sentence: String, rest: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var body = t
        if let r = t.range(of: #"^\*\*(.+?)\*\*\s*"#, options: .regularExpression) {
            let s = String(t[r]).replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces)
            if s.range(of: #"^verdict\.?$"#, options: [.regularExpression, .caseInsensitive]) == nil {
                let end = s.last.map { ".!?".contains($0) } ?? false
                return (end ? s : s + ".", String(t[r.upperBound...]))
            }
            body = String(t[r.upperBound...])
        }
        if let r = body.range(of: #"^[^.!?\n]{4,140}[.!?]\s*"#, options: .regularExpression) {
            return (plain(String(body[r])), String(body[r.upperBound...]))
        }
        return ("", body)
    }

    /// "Use Caddy." -> "Caddy"; empty when the verdict is not a short phrase.
    public static func verdictWord(_ sentence: String) -> String {
        let w = sentence.replacingOccurrences(of: #"^(use|go with|pick|choose|keep|run)\s+"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"[.!?]+$"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return w.count > 28 ? "" : w
    }

    /// A juror's pick and main reason (web jurorSummary).
    public static func summary(_ m: Message) -> (pick: String?, reason: String) {
        let t = text(m).trimmingCharacters(in: .whitespacesAndNewlines)
        let bold = t.range(of: #"^\*\*(.+?)\*\*\s*"#, options: .regularExpression)
        let boldText = bold.map { String(t[$0]).replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces) }
        let pick = m.meta?["vote"]?.string ?? boldText.map { $0.replacingOccurrences(of: #"[.!?]+$"#, with: "", options: .regularExpression) }
        if let r = m.meta?["reason"]?.string { return (pick, r) }
        var body = t
        if let bold, let bt = boldText {
            let after = String(t[bold.upperBound...])
            if bt.last.map({ ".!?".contains($0) }) == true { body = after }
            else if after.range(of: #"^[.!?]\s"#, options: .regularExpression) != nil { body = String(after.dropFirst(2)) }
        }
        let para = body.components(separatedBy: "\n\n").first.flatMap { $0.components(separatedBy: "```").first } ?? body
        return (pick, firstSentences(plain(para)))
    }

    static func plain(_ md: String) -> String {
        var s = md
        for (p, r) in [(#"```[\s\S]*?```"#, " "), (#"`([^`]*)`"#, "$1"), (#"\*\*([^*]+)\*\*"#, "$1"), (#"\*([^*]+)\*"#, "$1"), (#"\[([^\]]+)\]\([^)]*\)"#, "$1"), (#"(?m)^\s*[-*]\s+"#, ""), (#"(?m)^\s*#+\s*"#, ""), (#"\|"#, " "), (#"\s+"#, " ")] {
            s = s.replacingOccurrences(of: p, with: r, options: .regularExpression)
        }
        return s.trimmingCharacters(in: .whitespaces)
    }

    static func firstSentences(_ s: String, max: Int = 180) -> String {
        // sentences end at . ! or ? followed by a space (web: split(/(?<=[.!?])\s+/))
        let parts = s.replacingOccurrences(of: #"([.!?])\s+"#, with: "$1\u{1}", options: .regularExpression).split(separator: "\u{1}").map(String.init)
        var out = ""
        for p in parts {
            if !out.isEmpty && (out + " " + p).count > max { break }
            out = out.isEmpty ? p : out + " " + p
            if Double(out.count) > Double(max) * 0.6 { break }
        }
        out = out.trimmingCharacters(in: .whitespaces)
        if out.hasSuffix(":") { out = String(out.dropLast()) + "." }
        return out.count > max ? String(out.prefix(max - 1)).trimmingCharacters(in: .whitespaces) + "…" : out
    }
}
