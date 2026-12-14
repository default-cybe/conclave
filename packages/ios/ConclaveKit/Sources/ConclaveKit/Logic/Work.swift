import Foundation

/// A turn's work, grouped (Android logic/Work.kt, web chat/toolGroups.ts). The thoughts and calls
/// between two pieces of text are one stretch of work, across the turn's messages. Two or more of them
/// are one row, "Thought for 15s, ran 6 commands, read 2 files", that opens to the steps in order. A
/// single call is a row of its own and a lone thought stays as it is. Calls that are background work,
/// cards or that ask you keep a row of their own and split the stretch around them.
public enum Work {
    /// One step of a stretch: a call or a thought (a redacted thought has no block).
    public enum Step: Sendable, Hashable {
        case call(ToolUseBlock)
        case thought(ThinkingBlock?)
    }

    /// What one message draws, in order.
    public enum Piece: Sendable, Hashable {
        /// Text, a picture, a document, or a step on its own.
        case block(ContentBlock)
        /// Two or more steps as one summary row.
        case group([Step])
        /// The Task and Delegate calls next to each other in a message, as one card (FanOut).
        case fanout([ToolUseBlock])
    }

    static let alone: Set<String> = ["Workflow", "Task", "Delegate", "AskUserQuestion", "PlaceSearch", "PlaceDetails", "Directions", "MapImage", "WatchReport", "WatchCreate"]

    /// web workName: "mcp__conclave__Workflow" is Workflow.
    public static func standsAlone(_ name: String) -> Bool {
        alone.contains(name) || (name.hasPrefix("mcp__") && alone.contains(name.components(separatedBy: "__").dropFirst(2).joined(separator: "__")))
    }

    /// Each message's pieces by its id. A user message with only tool results does not end a stretch;
    /// one with words, a picture or a notice does. A stretch belongs to the message it starts in, so
    /// later messages of the same stretch draw nothing for it.
    /// `hide`: calls drawn elsewhere (FanOut.Index.folded).
    public static func layout(_ messages: [Message], hide: Set<String> = []) -> [String: [Piece]] {
        var out: [String: [Piece]] = [:]
        var run: [(owner: String, step: Step, block: ContentBlock)] = []
        func flush() {
            guard let first = run.first else { return }
            out[first.owner, default: []].append(run.count >= 2 ? .group(run.map(\.step)) : .block(first.block))
            run = []
        }
        for m in messages {
            if m.role != .assistant || m.kind != .normal {
                let onlyResults = m.role == .user && m.kind == .normal && m.content.allSatisfy { b in
                    if case .toolResult = b { return true }
                    return b.isReminder
                }
                if !onlyResults { flush() }
                continue
            }
            for b in m.content {
                switch b {
                case .toolUse(let u) where hide.contains(u.id):
                    continue
                case .toolUse(let u) where FanOut.isTask(u):
                    flush()
                    if case .fanout(let us)? = out[m.id]?.last {
                        out[m.id]![out[m.id]!.count - 1] = .fanout(us + [u])
                    } else {
                        out[m.id, default: []].append(.fanout([u]))
                    }
                case .toolUse(let u) where standsAlone(u.name):
                    flush()
                    out[m.id, default: []].append(.block(b))
                case .toolUse(let u):
                    run.append((m.id, .call(u), b))
                case .thinking(let t):
                    if !t.thinking.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || t.durationMs != nil { run.append((m.id, .thought(t), b)) }
                case .redactedThinking:
                    run.append((m.id, .thought(nil), b))
                case .text(let s):
                    if b.isReminder || s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
                    flush()
                    out[m.id, default: []].append(.block(b))
                case .toolResult, .unknown:
                    continue
                case .image, .document:
                    flush()
                    out[m.id, default: []].append(.block(b))
                }
            }
        }
        flush()
        return out
    }

    /// The row to scroll to for message `id` (Files' Jump to message): a message of only tool results,
    /// or an assistant message whose calls a stretch started earlier, draws nothing, so its calls'
    /// owner in `layout` (a work group or a fan-out card), else the message holding the call. Nil when
    /// neither is loaded.
    public static func anchor(_ id: String, messages: [Message], layout: [String: [Piece]]) -> String? {
        guard let m = messages.first(where: { $0.id == id }) else { return nil }
        if !(layout[m.id] ?? []).isEmpty { return m.id }
        let ids = m.content.compactMap { b -> String? in
            switch b {
            case .toolResult(let r): r.toolUseId
            case .toolUse(let u): u.id
            default: nil
            }
        }
        // nothing of a tool, or your words beside results: the message draws itself
        let own = m.role == .user && m.content.contains { b -> Bool in
            switch b {
            case .text: !b.isReminder
            case .image, .document: true
            default: false
            }
        }
        if ids.isEmpty || own { return m.id }
        func holds(_ p: Piece) -> Bool {
            switch p {
            case .block(.toolUse(let u)): ids.contains(u.id)
            case .group(let steps): calls(steps).contains { ids.contains($0.id) }
            case .fanout(let us): us.contains { ids.contains($0.id) }
            default: false
            }
        }
        if let owner = messages.first(where: { layout[$0.id]?.contains(where: holds) == true }) { return owner.id }
        return messages.first { c in
            c.content.contains { b in
                guard case .toolUse(let u) = b else { return false }
                return ids.contains(u.id)
            }
        }?.id
    }

    public static func calls(_ steps: [Step]) -> [ToolUseBlock] {
        steps.compactMap { s -> ToolUseBlock? in
            guard case .call(let u) = s else { return nil }
            return u
        }
    }

    /// "Thought for 15s".
    public static func thoughtFor(_ ms: Int64) -> String { "Thought for \(SessionLive.duration(ms))" }

    /// A stretch as one line: "Thought for 15s, ran git log", "Ran 6 commands, read 2 files, thought for
    /// 40s". The thinking is one phrase with its total time, first when the work starts with a thought,
    /// else last. One call is named, several are counted.
    public static func summary(_ steps: [Step]) -> String {
        let calls = Work.calls(steps)
        let thoughts = steps.compactMap { s -> Int64? in
            guard case .thought(let t) = s else { return nil }
            return t?.durationMs ?? 0
        }
        if thoughts.isEmpty { return capital(groupSummary(calls)) }
        let ms = thoughts.reduce(0, +)
        let thinking = ms > 0 ? thoughtFor(ms).lowercasedFirst : "reasoned"
        let doing = calls.count == 1 ? callPhrase(calls[0]) : groupSummary(calls)
        let starts: Bool = if case .thought = steps.first { true } else { false }
        let parts = starts ? [thinking, doing] : [doing, thinking]
        return capital(parts.filter { !$0.isEmpty }.joined(separator: ", "))
    }

    /// "ran git status", "read redirect.ts".
    public static func callPhrase(_ u: ToolUseBlock) -> String {
        let (verb, target) = SessionLive.step(u)
        let past = ["Running": "ran", "Reading": "read", "Editing": "edited", "Searching": "searched", "Searching the web": "searched the web", "Planning": "updated the plan", "Fetching": "fetched", "Checking memory": "checked memory"][verb] ?? verb.lowercased()
        guard let target else { return past }
        let short = target.contains("/") && verb != "Running" ? (target as NSString).lastPathComponent : String(target.prefix(40))
        return "\(past) \(short)"
    }

    /// "ran 6 commands, read 2 files": calls of a kind counted together, a file once however often.
    public static func groupSummary(_ calls: [ToolUseBlock]) -> String {
        var order: [String] = []
        var units: [String: Set<String>] = [:]
        var bare: [String: Int] = [:]
        var phrase: [String: (Int) -> String] = [:]
        for u in calls {
            let k = kind(u)
            if phrase[k.key] == nil { order.append(k.key); phrase[k.key] = k.phrase }
            if let unit = k.unit { units[k.key, default: []].insert(unit) } else { bare[k.key, default: 0] += 1 }
        }
        return order.map { phrase[$0]!((units[$0]?.count ?? 0) + (bare[$0] ?? 0)) }.joined(separator: ", ")
    }

    private static func kind(_ u: ToolUseBlock) -> (key: String, unit: String?, phrase: (Int) -> String) {
        func s(_ k: String) -> String? { u.input[k]?.string.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 } }
        func n(_ c: Int, _ one: String, _ more: String) -> String { "\(c) \(c == 1 ? one : more)" }
        func times(_ c: Int) -> String { c == 1 ? "once" : "\(c) times" }
        func again(_ c: Int) -> String { c > 1 ? " \(c) times" : "" }
        let path = s("file_path") ?? s("path") ?? s("notebook_path")
        switch u.name {
        case "Bash": return ("bash", nil, { "ran \(n($0, "command", "commands"))" })
        case "Read", "NotebookRead": return ("read", path, { "read \(n($0, "file", "files"))" })
        case "Edit", "MultiEdit", "NotebookEdit": return ("edit", path, { "edited \(n($0, "file", "files"))" })
        case "Write": return ("write", path, { "wrote \(n($0, "file", "files"))" })
        case "Grep", "Glob": return ("search", nil, { "searched \(times($0))" })
        case "LS": return ("list", path, { "listed \(n($0, "folder", "folders"))" })
        case "WebSearch": return ("web", nil, { "searched the web \(times($0))" })
        case "WebFetch": return ("fetch", s("url"), { "read \(n($0, "page", "pages"))" })
        case "Browser": return ("browse", nil, { "used the browser \(times($0))" })
        case "TodoWrite": return ("plan", nil, { _ in "updated the plan" })
        case "MemorySearch": return ("recall", nil, { "checked memory" + again($0) })
        case "MemorySave": return ("save", nil, { "saved \(n($0, "note", "notes"))" })
        case "Skill":
            let skill = s("skill") ?? s("name")
            return ("skill", skill, { c in c == 1 && skill != nil ? "used the \(skill!) skill" : "used \(n(c, "skill", "skills"))" })
        default:
            if u.name.hasPrefix("mcp__") {
                let server = u.name.dropFirst(5).components(separatedBy: "__").first.flatMap { $0.isEmpty ? nil : $0 } ?? "a server"
                return ("mcp:" + server, nil, { "used \(server)" + again($0) })
            }
            let name = u.name.isEmpty ? "a tool" : u.name
            return ("tool:" + name, nil, { "used \(name)" + again($0) })
        }
    }

    private static func capital(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
}

private extension String {
    var lowercasedFirst: String { prefix(1).lowercased() + dropFirst() }
}
