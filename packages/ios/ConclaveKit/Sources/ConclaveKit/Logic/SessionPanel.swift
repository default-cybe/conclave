import Foundation

/// The cards of the session panel (web features/chat/panel.ts and ContextPanel.tsx).
public enum PanelCard: String, Sendable, CaseIterable {
    case context, environment, plan, changes, tasks, connectors, memory
}

/// One file of a session's diff, with its added and removed counts (web lib/text.ts parseDiff).
public struct DiffFile: Sendable, Hashable, Identifiable {
    public var path: String
    public var added = 0
    public var removed = 0
    public var lines: [DiffLine] = []
    public var id: String { path }
    public init(path: String, added: Int = 0, removed: Int = 0, lines: [DiffLine] = []) {
        self.path = path
        self.added = added
        self.removed = removed
        self.lines = lines
    }
}

/// GET /api/sessions/:id/diff: the folder's unified diff and the changed files (offline: the device is away).
public struct SessionDiff: Sendable, Hashable, Decodable {
    public var diff = ""
    public var files: [String] = []
    public var offline = false
    private enum K: String, CodingKey { case diff, files, offline }
    public init(diff: String = "", files: [String] = [], offline: Bool = false) {
        self.diff = diff
        self.files = files
        self.offline = offline
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        self.init(diff: try c.or(.diff, ""), files: try c.or(.files, []), offline: try c.or(.offline, false))
    }
}

/// What the hub holds of a background shell (core types.ts ShellInfo).
public struct ShellInfo: Sendable, Hashable, Decodable {
    public var id: String
    public var command = ""
    public var description: String?
    public var toolUseId: String?
    /// running, completed, failed or killed
    public var status = "running"
    public var startedAt: Int64 = 0
    private enum K: String, CodingKey { case id, command, description, toolUseId, status, startedAt }
    public init(id: String, command: String = "", description: String? = nil, toolUseId: String? = nil, status: String = "running", startedAt: Int64 = 0) {
        self.id = id
        self.command = command
        self.description = description
        self.toolUseId = toolUseId
        self.status = status
        self.startedAt = startedAt
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        self.init(id: try c.or(.id, ""), command: try c.or(.command, ""), description: try c.opt(.description),
                  toolUseId: try c.opt(.toolUseId), status: try c.or(.status, "running"), startedAt: try c.or(.startedAt, 0))
    }
}

/// A shell the session started with Bash run_in_background. gone: the hub has no such shell (a restart ended it).
public struct BackgroundShell: Sendable, Hashable, Identifiable {
    public enum State: String, Sendable { case running, completed, failed, killed, gone }
    public var id: String
    public var command: String
    public var description: String?
    public var startedAt: Int64
    public var state: State
    public var toolUseId: String
    /// "done", "failed", "stopped", "ended" for a shell that is over.
    public var word: String {
        switch state {
        case .running: "running"
        case .killed: "stopped"
        case .failed: "failed"
        case .gone: "ended"
        case .completed: "done"
        }
    }
}

extension ConclaveClient {
    public func sessionDiff(_ id: String) async throws -> SessionDiff { try await get(["api", "sessions", id, "diff"]) }
    public func shells(_ id: String) async throws -> [ShellInfo] { try await get(["api", "sessions", id, "shells"]) }
}

public enum SessionPanel {
    /// Code has every card; the assistant works on the hub with no folder of yours (no Environment,
    /// no Changes); a chat has its Context and the memory it used (panel.ts panelCards).
    public static func cards(_ s: Session) -> [PanelCard] {
        if s.kind == .chat { return [.context, .memory] }
        if s.agent == "assistant" { return [.context, .plan, .tasks, .connectors, .memory] }
        return [.context, .environment, .plan, .changes, .tasks, .connectors, .memory]
    }

    /// The servers turned off in this session (session.meta.mcpOff).
    public static func mcpOff(_ s: Session) -> [String] {
        (s.meta?["mcpOff"]?.array ?? []).compactMap(\.string)
    }

    /// The next mcpOff list after turning `name` on or off; nil when none stay off.
    public static func mcpOff(_ off: [String], _ name: String, on: Bool) -> [String]? {
        let next = on ? off.filter { $0 != name } : (off.contains(name) ? off : off + [name])
        return next.isEmpty ? nil : next
    }

    /// The files of a unified diff with their counts. A "--- " or "+++ " line inside a hunk is a line.
    public static func diffFiles(_ diff: String) -> [DiffFile] {
        var files: [DiffFile] = []
        var inHunk = false
        for raw in diff.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n") {
            if raw.hasPrefix("diff --git") {
                let path = raw.range(of: " b/").map { String(raw[$0.upperBound...]) } ?? "file"
                files.append(DiffFile(path: path))
                inHunk = false
                continue
            }
            if !inHunk, raw.hasPrefix("+++ ") {
                let p = String(raw.dropFirst(4)).replacingOccurrences(of: "b/", with: "", options: .anchored).trimmingCharacters(in: .whitespaces)
                if files.isEmpty { files.append(DiffFile(path: p)) } else if p != "/dev/null" { files[files.count - 1].path = p }
                continue
            }
            if !inHunk, raw.hasPrefix("--- ") {
                if files.isEmpty { files.append(DiffFile(path: String(raw.dropFirst(4)).replacingOccurrences(of: "a/", with: "", options: .anchored))) }
                continue
            }
            if !inHunk, raw.hasPrefix("index ") || raw.hasPrefix("new file") || raw.hasPrefix("deleted file") || raw.hasPrefix("similarity") || raw.hasPrefix("rename ") || raw.hasPrefix("old mode") || raw.hasPrefix("new mode") { continue }
            if files.isEmpty { if raw.isEmpty { continue }; files.append(DiffFile(path: "file")) }
            if raw.hasPrefix("@@") { inHunk = true }
            let line = Diffs.parse(raw).first ?? DiffLine(.context, raw)
            if inHunk, !raw.hasPrefix("@@") {
                if raw.hasPrefix("+") { files[files.count - 1].added += 1 } else if raw.hasPrefix("-") { files[files.count - 1].removed += 1 }
            }
            if raw.isEmpty, !inHunk { continue }
            files[files.count - 1].lines.append(inHunk && raw.hasPrefix("---") ? DiffLine(.del, raw) : inHunk && raw.hasPrefix("+++") ? DiffLine(.add, raw) : line)
        }
        return files
    }

    /// "Before editing auth.ts" from the first edit after the checkpoint, "Before git commit" for a
    /// command, else "Checkpoint 9f3c2a7" (web ContextPanel checkpointLabel).
    public static func checkpointLabel(_ c: Checkpoint, _ messages: [Message]) -> String {
        for m in messages where m.seq >= c.seq {
            for b in m.content {
                guard case .toolUse(let u) = b else { continue }
                if Diffs.isEditTool(u.name) {
                    let p = u.input["file_path"]?.string ?? u.input["path"]?.string ?? ""
                    if !p.isEmpty { return "Before editing \(p.split(separator: "/").last.map(String.init) ?? p)" }
                }
                if u.name == "Bash" {
                    let cmd = (u.input["command"]?.string ?? "a command").split(separator: " ").prefix(2).joined(separator: " ")
                    return "Before \(cmd)"
                }
            }
        }
        return "Checkpoint \(c.commit.prefix(7))"
    }

    /// The memories given to this session (meta.recalled or meta.memories), plus what it learned.
    public static func memoryUsed(_ memories: [MemoryEntry], messages: [Message], sessionId: String) -> [MemoryEntry] {
        var ids = Set<String>()
        for m in messages {
            for v in (m.meta?["recalled"] ?? m.meta?["memories"])?.array ?? [] { if let s = v.string { ids.insert(s) } }
        }
        return memories.filter { ids.contains($0.id) || $0.sourceSessionId == sessionId }
    }

    /// The shells Bash run_in_background started, with the last state BashOutput or KillShell said.
    /// With `hub` (what the hub holds now) the hub decides: a shell it has not got is gone, and one
    /// the transcript lost to compaction is listed from it. Oldest first (panel.ts backgroundShells).
    public static func shells(_ messages: [Message], hub: [ShellInfo]?) -> [BackgroundShell] {
        var byId: [String: BackgroundShell] = [:]
        var calls: [String: (name: String, input: JSONObject, at: Int64)] = [:]
        for m in messages {
            for b in m.content {
                switch b {
                case .toolUse(let u): calls[u.id] = (u.name, u.input, m.createdAt)
                case .toolResult(let r):
                    guard let call = calls[r.toolUseId] else { continue }
                    let said = r.text
                    if call.name == "Bash", call.input["run_in_background"]?.bool == true, !r.isError {
                        let id = r.meta?["shellId"]?.string ?? said.range(of: #"\bid bash_\d+"#, options: .regularExpression).map { String(said[$0].dropFirst(3)) }
                        if let id {
                            byId[id] = BackgroundShell(id: id, command: call.input["command"]?.string ?? "", description: call.input["description"]?.string,
                                                       startedAt: call.at, state: .running, toolUseId: r.toolUseId)
                        }
                    } else if call.name == "BashOutput" || call.name == "KillShell" {
                        guard let id = r.meta?["shellId"]?.string ?? call.input["bash_id"]?.string ?? call.input["shell_id"]?.string, byId[id] != nil else { continue }
                        if call.name == "KillShell", !r.isError, said.hasPrefix("Killed") { byId[id]?.state = .killed }
                        else if let s = r.meta?["status"]?.string, let st = BackgroundShell.State(rawValue: s), st != .gone { byId[id]?.state = st }
                        else if r.isError, said.contains("No background shell") { byId[id]?.state = .gone }
                    }
                default: break
                }
            }
        }
        if let hub {
            // ids start again at bash_1 after a restart: match by the call that started it
            let byCall = Dictionary(hub.compactMap { h in h.toolUseId.map { ($0, h) } }, uniquingKeysWith: { a, _ in a })
            for (k, sh) in byId {
                if let h = byCall[sh.toolUseId] { byId[k]?.state = BackgroundShell.State(rawValue: h.status) ?? .running }
                else if sh.state == .running { byId[k]?.state = .gone }
            }
            let known = Set(byId.values.map(\.toolUseId))
            for h in hub {
                guard let t = h.toolUseId, !known.contains(t) else { continue }
                byId["hub:\(t)"] = BackgroundShell(id: h.id, command: h.command, description: h.description, startedAt: h.startedAt,
                                                   state: BackgroundShell.State(rawValue: h.status) ?? .running, toolUseId: t)
            }
        }
        return byId.values.sorted { $0.startedAt < $1.startedAt }
    }
}
