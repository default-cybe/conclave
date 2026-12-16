import Foundation

/// What a tool call's row says and what its open fold holds (web chat/ToolRows.tsx and
/// conversation/Reply.tsx, Android ToolLines): the state word at the right, a command's live output,
/// the search results, an artifact's code, the diff's line numbers.
public enum ToolRowWords {
    public enum Status: Sendable, Equatable { case pending, running, waiting, done, failed, denied }

    /// The word at the row's right, and how it reads.
    public enum End: Sendable, Equatable {
        case text(String)
        case fault(String)
        case warn(String)
        /// "+2 −1", green and red.
        case counts(added: Int, removed: Int)
        /// The time since it started, counting up, in the signal colour.
        case running(since: Int64?)
    }

    /// Denied, not failed: the meta says so, or an error that starts "Denied" (web isDenied).
    public static func isDenied(_ r: ToolResultBlock) -> Bool {
        // core sends who said no: "user", "rule", "hook" or "extension"
        if r.meta?["denied"]?.bool == true || !(r.meta?["denied"]?.string ?? "").isEmpty { return true }
        return r.isError && r.text.trimmingCharacters(in: .whitespacesAndNewlines)
            .range(of: #"^denied\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// web callStatus: a result decides it; else it runs, or waits on your approval.
    public static func status(_ result: ToolResultBlock?, running: Bool, waiting: Bool) -> Status {
        if let result { return isDenied(result) ? .denied : result.isError ? .failed : .done }
        // an approval for the call: it waits on you, though it started (web groupState puts waiting first)
        if waiting { return .waiting }
        return running ? .running : .pending
    }

    public static func exitCode(_ r: ToolResultBlock?) -> Int? { r?.meta?["exitCode"]?.number.map { Int($0) } }

    /// Lines of a tool's output, trailing newlines not counted (web lineCount).
    public static func lineCount(_ s: String) -> Int {
        let t = trimmedEnd(s)
        return t.isEmpty ? 0 : t.components(separatedBy: "\n").count
    }

    /// The last `n` lines of a command's live output (web ToolRows tail).
    public static func tail(_ s: String, _ n: Int = 8) -> String {
        trimmedEnd(s).components(separatedBy: "\n").suffix(n).joined(separator: "\n")
    }

    /// "1 failed", "2 failed, 1 denied"; empty when nothing went wrong (web troubleWords).
    public static func troubleWords(failed: Int, denied: Int) -> String {
        [failed > 0 ? "\(failed) failed" : nil, denied > 0 ? "\(denied) denied" : nil].compactMap { $0 }.joined(separator: ", ")
    }

    /// A call's time as the web's took(): "0.4s", "3.2s", "12s", "4m".
    public static func took(_ ms: Int64) -> String {
        if ms < 1000 { return String(format: "%.1fs", Double(ms) / 1000) }
        if ms < 10_000 { return String(format: "%.1f", Double(ms) / 1000).replacingOccurrences(of: #"\.0$"#, with: "", options: .regularExpression) + "s" }
        return durationShort(ms)
    }

    /// web format.ts durationShort: "45s", "4m", "1h 5m", "2d 3h".
    public static func durationShort(_ ms: Int64) -> String {
        let s = max(0, Int64((Double(ms) / 1000).rounded()))
        if s < 60 { return "\(s)s" }
        let m = s / 60
        if m < 60 { return "\(m)m" }
        let h = m / 60
        if h < 24 { return m % 60 > 0 ? "\(h)h \(m % 60)m" : "\(h)h" }
        let d = h / 24
        return h % 24 > 0 ? "\(d)d \(h % 24)h" : "\(d)d"
    }

    /// Lines added and removed in a diff.
    public static func counts(_ lines: [DiffLine]) -> (added: Int, removed: Int) {
        (lines.filter { $0.kind == .add }.count, lines.filter { $0.kind == .del }.count)
    }

    /// The row's word at the right (web ToolRow result): the time while it runs, "waiting on you",
    /// "denied", "failed", then what it did ("+3 −1", "42 lines", "exit 2", "done in 3.2s").
    public static func end(_ use: ToolUseBlock, _ result: ToolResultBlock?, status: Status, since: Int64?, diff: [DiffLine]?) -> End? {
        switch status {
        case .running: return .running(since: since)
        case .waiting: return .warn("waiting on you")
        case .denied: return .text("denied")
        case .failed: return .fault("failed")
        case .pending: return nil
        case .done:
            guard let result else { return nil }
            return done(use, result, diff)
        }
    }

    private static func done(_ use: ToolUseBlock, _ res: ToolResultBlock, _ diff: [DiffLine]?) -> End {
        let ms = res.meta?["durationMs"]?.number.map { Int64($0) }
        let lines = lineCount(res.text)
        func took(_ min: Int64 = 0) -> End { ms.map { $0 > min ? .text("done in \(Self.took($0))") : .text("done") } ?? .text("done") }
        switch use.name {
        case "Edit", "MultiEdit", "NotebookEdit", "Write":
            let c = counts(diff ?? [])
            return c.added == 0 && c.removed == 0 ? .text("done") : .counts(added: c.added, removed: c.removed)
        case "Read": return .text("\(lines) lines")
        case "Grep" where use.input["output_mode"]?.string == "files_with_matches", "Glob", "LS":
            return .text(lines == 1 ? "1 file" : "\(lines) files")
        case "Grep": return .text(lines == 1 ? "1 match" : "\(lines) matches")
        case "Bash":
            // a nonzero exit that is no error (core tools/bash.ts reports it in meta)
            if let code = exitCode(res), code != 0 { return .fault("exit \(code)") }
            return took()
        case "Task", "Delegate": return took()
        case "TodoWrite":
            let todos = use.input["todos"]?.array ?? []
            let done = todos.filter { $0["status"]?.string == "completed" }.count
            return .text(todos.isEmpty ? "updated" : "\(done) of \(todos.count) done")
        case "AskUserQuestion": return .text("answered")
        case "WebSearch":
            let n = webResults(res).count
            let count = n > 0 ? n : res.meta?["count"]?.number.map { Int($0) } ?? 0
            if count > 0 { return .text(count == 1 ? "1 result" : "\(count) results") }
            return took(1500)
        default: return took(1500)
        }
    }

    /// The sources of a WebSearch result (meta.results), for its open row; only links a tap may open.
    public static func webResults(_ r: ToolResultBlock?) -> [(title: String, url: URL)] {
        (r?.meta?["results"]?.array ?? []).compactMap { v in
            guard let s = v["url"]?.string, let url = webLink(s) else { return nil }
            let t = v["title"]?.string ?? ""
            return (t.isEmpty ? ReplySources.host(s) : t, url)
        }
    }

    /// The url when a tap may open it: http or https with a host. Anything else stays text (Android ChatSources.webLink).
    public static func webLink(_ s: String) -> URL? {
        guard let u = URL(string: s.trimmingCharacters(in: .whitespaces)), let scheme = u.scheme?.lowercased(),
              scheme == "http" || scheme == "https", u.host?.isEmpty == false else { return nil }
        return u
    }

    /// A claude.ai artifact in an imported chat (web Reply.tsx): the fold's words and its code, or a line when it has none.
    public static func artifact(_ input: JSONObject) -> (label: String, code: String?, lang: String) {
        func s(_ k: String) -> String? { input[k]?.string.flatMap { $0.isEmpty ? nil : $0 } }
        guard let code = s("content") else {
            return ((s("command") == "update" ? "Updated" : "Made") + " an artifact" + (s("title").map { ": \($0)" } ?? ""), nil, "")
        }
        var lang = s("language") ?? (s("type")?.split(separator: "/").last.map(String.init) ?? "")
        if lang.hasPrefix("vnd.ant.") { lang.removeFirst("vnd.ant.".count) }
        return ("Artifact: " + (s("title") ?? s("id") ?? "untitled"), code, lang == "react" ? "jsx" : lang)
    }

    /// What an open Bash row's terminal shows: the result once it is in, else the live output while it
    /// runs (web ToolRow Terminal), at most the last 20,000 characters. Nil when there is nothing.
    public static func terminalOutput(_ result: ToolResultBlock?, running: Bool, progress: String?) -> String? {
        let text = result?.text ?? (running ? progress : nil)
        guard let text, !text.isEmpty else { return nil }
        return String(text.suffix(20_000))
    }

    /// Terminal output as the web shows it: over 40 lines, the first 16 and the last 16 around a
    /// "Show N more lines" (nil in the list).
    public static func terminal(_ output: String, all: Bool) -> (lines: [String?], hidden: Int) {
        let lines = trimmedEnd(output).components(separatedBy: "\n")
        guard lines.count > 40, !all else { return (lines, 0) }
        return (Array(lines.prefix(16)) + [nil] + Array(lines.suffix(16)), lines.count - 32)
    }

    /// Each line's number as the diff shows it: the old file's for a removed line, else the new
    /// file's (web Code.tsx lineNo); none before a numbered hunk header.
    public static func lineNumbers(_ lines: [DiffLine]) -> [Int?] {
        zip(lines, LineComments.numbers(lines)).map { l, n in l.kind == .del ? n.old : n.new }
    }

    private static func trimmedEnd(_ s: String) -> String {
        var t = Substring(s)
        while t.last == "\n" { t.removeLast() }
        return String(t)
    }
}

/// The memory rows of a reply (web Reply.tsx MemorySearch, MemorySave, MemoryForget).
public enum MemoryRows {
    public struct Note: Sendable, Equatable {
        public let id: String
        public let text: String
    }

    public enum Row: Sendable, Equatable {
        /// Nothing while it runs.
        case hidden
        case line(String)
        /// A failed call: its words in red, the error inside.
        case failed(String, detail: String)
        /// "Checked memory, 2 notes", the notes inside.
        case found(String, [Note])
        /// The fact it saved, with Undo and Edit while `id` is known.
        case saved(fact: String, id: String?)
        /// The note it retired, struck through, when an earlier search of the reply had it.
        case retired(String?)
    }

    public static func isTool(_ name: String) -> Bool { ["MemorySearch", "MemorySave", "MemoryForget"].contains(name) }

    public static func row(_ use: ToolUseBlock, _ result: ToolResultBlock?, live: Bool, messages: [Message], results: [String: ToolResultBlock]) -> Row? {
        guard isTool(use.name) else { return nil }
        let running = result == nil && live
        let failed = result?.isError == true
        if running { return .hidden }
        switch use.name {
        case "MemorySearch":
            guard let result else { return .line("Memory check did not finish.") }
            if failed { return .failed("Memory check failed", detail: result.text) }
            let n = notes(result)
            if n.isEmpty { return .line("Checked memory, nothing found") }
            return .found("Checked memory, \(n.count) \(n.count == 1 ? "note" : "notes")", n)
        case "MemorySave":
            if failed { return .failed("Could not save to memory", detail: result?.text ?? "") }
            let id = result?.meta?["memoryId"]?.string.flatMap { $0.isEmpty ? nil : $0 }
            return .saved(fact: use.input["content"]?.string ?? "", id: id)
        default:
            if failed { return .failed("Could not retire a note", detail: result?.text ?? "") }
            return .retired(findNote(messages, results, id: use.input["id"]?.string))
        }
    }

    // "[id] (kind) text" blocks, as MemorySearch writes them (web units.ts parseNotes)
    private static let noteRe = try! NSRegularExpression(pattern: #"\[([^\]\s]+)\]\s*(?:\([^)\n]*\))?\s*\n?([\s\S]*?)(?=\n\s*\[[^\]\s]+\]|\z)"#)

    public static func notes(_ r: ToolResultBlock?) -> [Note] {
        guard let r else { return [] }
        let text = r.text
        let ns = text as NSString
        return noteRe.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            let body = ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
            return body.isEmpty ? nil : Note(id: ns.substring(with: m.range(at: 1)), text: body)
        }
    }

    /// An old note's text, from a search earlier in the same chat.
    public static func findNote(_ messages: [Message], _ results: [String: ToolResultBlock], id: String?) -> String? {
        guard let id, !id.isEmpty else { return nil }
        for m in messages {
            for case .toolUse(let u) in m.content where u.name == "MemorySearch" {
                if let n = notes(results[u.id]).first(where: { $0.id == id }) { return n.text }
            }
        }
        return nil
    }
}

/// The pictures a GenerateImage call saved (web files/words.ts generatedCards): in its result's
/// meta.files, there as soon as the call ends. Each is served by the call's id and its index.
public enum GeneratedImages {
    public struct Picture: Sendable, Hashable {
        public let toolUseId: String
        public let index: Int
        public let name: String
        public let mediaType: String
        public let title: String?
    }

    public static func of(_ use: ToolUseBlock, _ result: ToolResultBlock?) -> [Picture] {
        guard use.name == "GenerateImage", let result, !result.isError else { return [] }
        let id = result.toolUseId.isEmpty ? use.id : result.toolUseId
        return (result.meta?["files"]?.array ?? []).enumerated().compactMap { i, f in
            guard let name = f["name"]?.string, let type = f["mediaType"]?.string, ToolPictures.kinds.contains(type) else { return nil }
            return Picture(toolUseId: id, index: i, name: name, mediaType: type, title: f["title"]?.string)
        }
    }

    /// File names GenerateImage calls saved (meta.images), lowercased: a ShareFile of one is not drawn again.
    public static func names(_ messages: [Message], _ results: [String: ToolResultBlock]) -> Set<String> {
        var out = Set<String>()
        for m in messages {
            for case .toolUse(let u) in m.content where u.name == "GenerateImage" {
                guard let r = results[u.id], !r.isError else { continue }
                for p in r.meta?["images"]?.array ?? [] {
                    if let s = p.string { out.insert(base(s)) }
                }
            }
        }
        return out
    }

    /// The names GenerateImage saved in the reply that holds `message` (between the owner's messages
    /// around it): a ShareFile of one there is that picture, already in its grid (web Reply.tsx replyCalls).
    public static func madeInReply(_ messages: [Message], message: Message, _ results: [String: ToolResultBlock]) -> Set<String> {
        let from = SessionActions.asker(messages, before: message.seq)?.seq ?? Int64.min
        let to = messages.first { $0.seq > message.seq && SessionActions.isOwn($0) }?.seq ?? Int64.max
        return names(messages.filter { $0.seq > from && $0.seq < to }, results)
    }

    static func base(_ p: String) -> String {
        (p.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? p).lowercased()
    }

    /// The row's words (web Reply.tsx GenerateImage).
    public static func words(running: Bool, failed: Bool, count: Int) -> String {
        if running { return "Making an image" }
        if failed { return "Could not make the image" }
        return count > 1 ? "Made \(count) images" : "Made an image"
    }
}

/// A Workflow call's row in the transcript (web workflows/words.ts workflowRowState, WorkflowCard
/// WorkflowRow): "Workflow deep-research, 3 of 6 agents running" with its time while it runs, then
/// "Workflow deep-research: Use Caddy." and "done in 4m" once it ended.
public enum WorkflowRow {
    public struct State: Sendable, Equatable {
        /// After the name.
        public var detail: String?
        /// ", " for a state, ": " for a result.
        public var sep: String
        /// At the right when it does not run now.
        public var word: String?
        public var tone: RunTone
        public var running: Bool
        public var fault = false
    }

    /// The workflow a call runs: its library name, else the name in its script's meta.
    public static func name(_ input: JSONObject) -> String {
        if let n = input["name"]?.string, !n.isEmpty { return n }
        if let s = input["script"]?.string, let r = s.range(of: #"name:\s*['"]([^'"]+)"#, options: .regularExpression) {
            return String(s[r]).replacingOccurrences(of: #"^name:\s*['"]"#, with: "", options: .regularExpression).replacingOccurrences(of: #"['"]$"#, with: "", options: .regularExpression)
        }
        return "workflow"
    }

    /// The run a call started: the id its result names, the run that says it came from it, or while
    /// it has no result, the live run of the session with its name (an older hub).
    public static func runId(_ use: ToolUseBlock, _ result: ToolResultBlock?, runs: [WorkflowRun]) -> String? {
        if let id = result?.meta?["workflowRunId"]?.string, !id.isEmpty { return id }
        if let own = runs.first(where: { $0.toolUseId == use.id }) { return own.id }
        if result != nil { return nil }
        let named = use.input["name"]?.string?.isEmpty == false || (use.input["script"]?.string ?? "").range(of: #"name:\s*['"]"#, options: .regularExpression) != nil
        let n = named ? name(use.input) : nil
        return runs.first { $0.toolUseId == nil && $0.parentRunId == nil && WorkflowWords.isLive($0.status) && (n == nil || $0.name == n) }?.id
    }

    static func agentsRunning(_ c: WorkflowCounts) -> String { "\(c.running) of \(c.agents) \(c.agents == 1 ? "agent" : "agents") running" }

    public static func state(run: WorkflowRun?, result: ToolResultBlock?, runResult: JSONValue? = nil) -> State {
        let toolText = result?.text
        if let run, WorkflowWords.isLive(run.status) {
            let detail = run.counts.agents > 0 ? agentsRunning(run.counts) : "starting"
            if run.status == .running { return State(detail: detail, sep: ", ", tone: .signal, running: true) }
            return State(detail: detail, sep: ", ", word: WorkflowWords.runWord(run.status), tone: WorkflowWords.runTone(run.status), running: false)
        }
        if let run {
            let took = run.finishedAt.map { ToolRowWords.durationShort($0 - (run.startedAt ?? run.createdAt)) }
            let line = resultLine(runResult, toolText, error: run.error)
            let failed = run.status == .done && run.counts.failed > 0 ? ", \(run.counts.failed) failed" : ""
            return State(detail: line ?? WorkflowWords.agents(run.counts.agents), sep: line != nil ? ": " : ", ",
                         word: run.status == .done && took != nil ? "done in \(took!)\(failed)" : WorkflowWords.runWord(run.status),
                         tone: failed.isEmpty ? WorkflowWords.runTone(run.status) : .warn, running: false)
        }
        // the call names its run, which is still loading
        if result?.meta?["workflowRunId"]?.string?.isEmpty == false { return State(sep: ", ", tone: .dim, running: false) }
        guard let result else { return State(sep: ", ", word: "starting", tone: .dim, running: false) }
        if result.isError {
            return State(detail: resultLine(.string(result.text), nil) ?? "Did not start.", sep: ": ", word: "did not start", tone: .fault, running: false, fault: true)
        }
        // a run the hub does not have (a harness's own workflow): the tool's text is all there is
        let line = toolText.flatMap { resultLine(nil, $0) ?? resultLine(.string($0), nil) }
        return State(detail: line, sep: ": ", word: "done", tone: .dim, running: false)
    }

    static func pickText(_ v: JSONValue?) -> String? {
        if let s = v?.string { let t = s.trimmingCharacters(in: .whitespacesAndNewlines); return t.isEmpty ? nil : t }
        if let o = v?.object {
            for k in ["summary", "report", "answer", "result", "text", "message", "verdict"] { if let t = pickText(o[k]) { return t } }
        }
        return nil
    }

    /// A finished run's result in one line: the first line of its report, else of the tool text's body, else the error; 200 characters at most.
    public static func resultLine(_ result: JSONValue?, _ toolText: String?, error: String? = nil) -> String? {
        var text = pickText(result)
        if text == nil, let toolText {
            // the Workflow tool's text: a head ("Workflow x done. Run wfr_1 ..."), a blank line, then the result
            let parts = toolText.components(separatedBy: "\n\n")
            let body = parts.dropFirst().joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !body.isEmpty, body != "(no result)" {
                text = (try? JSONDecoder().decode(JSONValue.self, from: Data(body.utf8))).flatMap(pickText) ?? body
            }
        }
        let line = (text ?? error)?.components(separatedBy: "\n").lazy
            .map { $0.replacingOccurrences(of: #"^\s*(#+\s+|[-*]\s+|>\s+)"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty }
        guard let line else { return nil }
        return line.count > 200 ? String(line.prefix(199)) + "…" : line
    }
}
