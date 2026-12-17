import Foundation

// Memory > Import past chats (core client/import.ts; Android memory/ImportScreen.kt, web features/import):
// scan a computer for Claude Code, Codex and Gemini CLI chats, tick projects, choose what to do, read
// the cost, Start; the batches below with Pause, Resume, Cancel and Undo.

public struct ImportGroup: Sendable, Hashable, Decodable, Identifiable {
    public var key: String
    public var name = ""
    public var repo: String?
    public var cwd: String?
    public var sources: [String] = []
    public var sessions = 0
    public var imported = 0
    public var skipped = 0
    public var first: Int64 = 0
    public var last: Int64 = 0
    public var id: String { key }

    private enum K: String, CodingKey { case key, name, repo, cwd, sources, sessions, imported, skipped, first, last }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        key = try c.decode(String.self, forKey: .key)
        name = try c.or(.name, "")
        repo = try? c.opt(.repo)
        cwd = try? c.opt(.cwd)
        sources = try c.or(.sources, [])
        sessions = try c.or(.sessions, 0)
        imported = try c.or(.imported, 0)
        skipped = try c.or(.skipped, 0)
        first = try c.or(.first, 0)
        last = try c.or(.last, 0)
    }
}

/// One chat on the device; `skip` set for the ones a batch leaves out by default, `parentKey` for a subagent's.
public struct ImportChat: Sendable, Hashable, Decodable {
    public var key = ""
    public var skip: String?
    public var parentKey: String?
    public var title = ""
    public var source = ""
    public var updatedAt: Int64 = 0
    public var humanPrompts = 0
    /// The ledger's entry when it was imported or learned before: state, sessionId, learned, newThere.
    public var imported: JSONObject?

    private enum K: String, CodingKey { case key, skip, parentKey, title, source, updatedAt, humanPrompts, imported }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        key = try c.or(.key, "")
        skip = try? c.opt(.skip)
        parentKey = try? c.opt(.parentKey)
        title = (try? c.or(.title, "")) ?? ""
        source = (try? c.or(.source, "")) ?? ""
        updatedAt = (try? c.or(.updatedAt, Int64(0))) ?? 0
        humanPrompts = (try? c.or(.humanPrompts, 0)) ?? 0
        imported = try? c.opt(.imported)
    }
}

public struct ImportScan: Sendable, Hashable, Decodable {
    public struct Counts: Sendable, Hashable, Decodable {
        public var new = 0
        public var imported = 0
        public var behind = 0
        public var skipped = 0

        public init() {}
        private enum K: String, CodingKey { case new, imported, behind, skipped }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            new = try c.or(.new, 0)
            imported = try c.or(.imported, 0)
            behind = try c.or(.behind, 0)
            skipped = try c.or(.skipped, 0)
        }
    }

    public struct Failed: Sendable, Hashable, Decodable {
        public var source = ""
        public var error = ""
    }

    public var total = 0
    public var offline: Bool?
    public var scannedAt: Int64?
    public var failed: [Failed] = []
    public var counts = Counts()
    public var groups: [ImportGroup]?
    public var items: [ImportChat] = []
    public var next: String?
    /// CLIs on this device whose settings delete old chats (core ImportRetention).
    public var retention: [ImportRetention] = []

    private enum K: String, CodingKey { case total, offline, scannedAt, failed, counts, groups, items, next, retention }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        total = try c.or(.total, 0)
        offline = try? c.opt(.offline)
        scannedAt = try? c.opt(.scannedAt)
        failed = (try? c.or(.failed, [Failed]())) ?? []
        counts = (try? c.or(.counts, Counts())) ?? Counts()
        groups = try? c.opt(.groups)
        items = (try? c.or(.items, [ImportChat]())) ?? []
        next = try? c.opt(.next)
        retention = (try? c.or(.retention, [ImportRetention]())) ?? []
    }
}

/// A CLI setting that deletes old chats before they can be imported (core import ImportRetention).
public struct ImportRetention: Sendable, Hashable, Decodable {
    public var device = ""
    /// claude-code or gemini.
    public var tool = ""
    /// high: chats older than about a month are deleted.
    public var risk = "none"
    /// One plain sentence for the warning.
    public var text = ""
    public var fixable = false

    public init(device: String, tool: String, risk: String, text: String, fixable: Bool) {
        self.device = device; self.tool = tool; self.risk = risk; self.text = text; self.fixable = fixable
    }
}

public struct ImportEstimate: Sendable, Hashable, Decodable {
    public struct Option: Sendable, Hashable, Decodable {
        public var model = ""
        public var costUsd = 0.0
        public var configured: Bool?
        public var free: Bool?
        public var usable = false

        private enum K: String, CodingKey { case model, costUsd, configured, free, usable }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            model = try c.or(.model, "")
            costUsd = try c.or(.costUsd, 0.0)
            configured = try? c.opt(.configured)
            free = try? c.opt(.free)
            usable = try c.or(.usable, false)
        }
    }

    public var sessions = 0
    public var alreadyImported = 0
    public var options: [Option] = []
    public var model = ""

    private enum K: String, CodingKey { case sessions, alreadyImported, options, model }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sessions = try c.or(.sessions, 0)
        alreadyImported = try c.or(.alreadyImported, 0)
        options = try c.or(.options, [])
        model = try c.or(.model, "")
    }
}

public struct ImportBatch: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var device = ""
    /// chats, chats-learn or learn
    public var mode = "chats"
    public var status = "importing"
    public var total = 0
    public var imported = 0
    public var updated = 0
    public var skipped = 0
    public var failed = 0
    public var learnedSessions = 0
    public var memoriesAdded = 0
    public var costUsd = 0.0
    public var createdAt: Int64 = 0
    public var resumeAt: Int64?
    public var error: String?
    public var undoUntil: Int64?

    private enum K: String, CodingKey { case id, device, mode, status, total, imported, updated, skipped, failed, learnedSessions, memoriesAdded, costUsd, createdAt, resumeAt, error, undoUntil }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        device = try c.or(.device, "")
        mode = try c.or(.mode, "chats")
        status = try c.or(.status, "importing")
        total = try c.or(.total, 0)
        imported = try c.or(.imported, 0)
        updated = try c.or(.updated, 0)
        skipped = try c.or(.skipped, 0)
        failed = try c.or(.failed, 0)
        learnedSessions = try c.or(.learnedSessions, 0)
        memoriesAdded = try c.or(.memoriesAdded, 0)
        costUsd = try c.or(.costUsd, 0.0)
        createdAt = try c.or(.createdAt, 0)
        resumeAt = try? c.opt(.resumeAt)
        error = try? c.opt(.error)
        undoUntil = try? c.opt(.undoUntil)
    }
}

public struct ImportBatches: Sendable, Hashable, Decodable {
    public var batches: [ImportBatch] = []
    public var notLearned = 0

    public init() {}
    private enum K: String, CodingKey { case batches, notLearned }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        batches = try c.or(.batches, [])
        notLearned = try c.or(.notLearned, 0)
    }
}

public enum ImportWords {
    public static let modes: [(String, String, String)] = [
        ("chats", "Chats only", "Copied in as chats you can read and continue. Nothing is learned."),
        ("chats-learn", "Chats and learn memory", "Copied in, then read once for facts about you and your work."),
        ("learn", "Learn memory only", "Read once for facts about you; the chats are not kept."),
    ]

    public static let sourceNames = ["claude-code": "Claude Code", "codex": "Codex", "gemini-cli": "Gemini CLI", "claude-ai": "claude.ai", "chatgpt": "ChatGPT"]

    /// "24 chats, 6 imported, Claude Code and Codex"
    public static func group(_ g: ImportGroup) -> String {
        let srcs = g.sources.map { sourceNames[$0] ?? $0 }
        var parts = ["\(g.sessions) \(g.sessions == 1 ? "chat" : "chats")"]
        if g.imported > 0 { parts.append("\(g.imported) imported") }
        if !srcs.isEmpty { parts.append(srcs.count == 1 ? srcs[0] : srcs.dropLast().joined(separator: ", ") + " and " + srcs.last!) }
        return parts.joined(separator: ", ")
    }

    /// A review answer: "2 accepted, 1 rejected." and the ones the hub skipped (answered elsewhere, or gone).
    public static func answered(_ r: MemoryReviewAnswer, asked: Int) -> String {
        let parts = [r.accepted > 0 ? "\(r.accepted) accepted" : nil, r.rejected > 0 ? "\(r.rejected) rejected" : nil].compactMap { $0 }
        let skipped = asked - r.accepted - r.rejected
        if parts.isEmpty { return asked == 1 ? "Already answered." : "Already answered: nothing changed." }
        return parts.joined(separator: ", ") + (skipped > 0 ? ", \(skipped) already answered." : ".")
    }

    /// Reject all's confirmation: it deletes them.
    public static func rejectAll(_ n: Int) -> String { n == 1 ? "Reject 1 memory?" : "Reject \(n) memories?" }

    /// "Importing, 12 of 40." and its tone.
    public static func batch(_ b: ImportBatch) -> (String, Bool?) {
        let done = b.imported + b.updated + b.skipped + b.failed
        switch b.status {
        case "scanning": return ("Reading the chats.", nil)
        case "importing": return ("Importing, \(done) of \(b.total).", nil)
        case "learning": return ("Learning, \(b.learnedSessions) of \(b.total).", nil)
        case "consolidating": return ("Merging what it learned.", nil)
        case "paused": return ("Paused at \(done) of \(b.total).", nil)
        case "waiting_reset": return ("Waiting for the model's limit to reset.", nil)
        case "done":
            let learned = b.memoriesAdded > 0 ? ", \(b.memoriesAdded) memories" : ""
            return ("Done: \(b.imported + b.updated) chats\(learned)" + (b.failed > 0 ? ", \(b.failed) failed." : "."), true)
        case "failed": return ("Failed: \(b.error ?? "unknown error").", false)
        case "cancelled": return ("Cancelled at \(done) of \(b.total).", nil)
        default: return ("Undone.", nil)
        }
    }

    /// The state word at the end of a chat row (web import/words.ts rowState); `pickable` false for one a
    /// batch would not bring (imported and current, or skipped).
    public static func chatState(_ x: ImportChat) -> (word: String, pickable: Bool) {
        if let imp = x.imported {
            let state = imp["state"]?.string
            let learned = imp["learned"]?.bool == true
            if state == "diverged" { return ("continued in both places", true) }
            if state == "behind" { return (imp["newThere"]?.number.map { "\(Int($0)) new there" } ?? "has new messages", true) }
            if imp["sessionId"]?.string == nil { return (learned ? "learned, not imported" : "new", true) }
            return (learned ? "imported, learned" : "imported", false)
        }
        let skips = ["automation": "skipped, automation", "subagent": "skipped, subagent", "internal": "skipped, internal", "too-short": "skipped, too short"]
        if let s = x.skip { return (skips[s] ?? "skipped", false) }
        return ("new", true)
    }

    /// "Claude Code, 2 Oct, 5 prompts".
    public static func chatLine(_ x: ImportChat) -> String {
        let date = x.updatedAt > 0 ? Date(timeIntervalSince1970: Double(x.updatedAt) / 1000).formatted(.dateTime.day().month(.abbreviated)) : nil
        return [sourceNames[x.source] ?? (x.source.isEmpty ? nil : x.source), date, "\(x.humanPrompts) \(x.humanPrompts == 1 ? "prompt" : "prompts")"].compactMap { $0 }.joined(separator: ", ")
    }

    public static func running(_ b: ImportBatch) -> Bool { ["scanning", "importing", "learning", "consolidating", "waiting_reset"].contains(b.status) }

    /// The estimate's cost line for the chosen model: "About $0.42 with Claude Haiku 5." or "Free on your plan."
    public static func cost(_ e: ImportEstimate, mode: String) -> String {
        if mode == "chats" { return "\(e.sessions) chats. Copying costs nothing." }
        guard let o = e.options.first(where: { $0.model == e.model }) ?? e.options.first else { return "\(e.sessions) chats." }
        if o.free == true { return "\(e.sessions) chats. Free on your plan with \(ModelRefs.displayName(o.model))." }
        return "\(e.sessions) chats. About \(UsageWords.usd(o.costUsd)) with \(ModelRefs.displayName(o.model))."
    }
}

extension ConclaveClient {
    public func importScan(device: String) async throws -> ImportScan {
        try await get(["api", "import", "scan"], query: [("device", device), ("limit", "1")])
    }
    /// POST /api/import/retention: sets the CLI to keep chats for 10 years; answers the device's list again.
    public func fixImportRetention(device: String, tool: String) async throws -> [ImportRetention] {
        try await send("POST", ["api", "import", "retention"], ["device": device, "tool": tool])
    }
    /// The chat keys a whole project brings (Android ImportSelection.toRequest): every chat that is not
    /// skipped by default and not a subagent's, page by page.
    public func importProjectKeys(device: String, project: String) async throws -> [String] {
        var out: [String] = []
        var cursor: String?
        repeat {
            let page: ImportScan = try await get(["api", "import", "scan"], query: [("device", device), ("project", project), ("limit", "500"), ("cursor", cursor)])
            out += page.items.filter { $0.skip == nil && $0.parentKey == nil }.map(\.key)
            cursor = page.next
        } while cursor != nil && out.count < 20_000
        return out
    }
    public func importEstimate(device: String, keys: [String], mode: String) async throws -> ImportEstimate {
        try await send("POST", ["api", "import", "estimate"], JSONValue.object(selection(device, keys, mode)))
    }
    public func startImport(device: String, keys: [String], mode: String) async throws -> ImportBatch {
        try await send("POST", ["api", "import", "batches"], JSONValue.object(selection(device, keys, mode)))
    }
    /// The chats of one project (first page, 200), for picking single chats.
    public func importProjectChats(device: String, project: String) async throws -> [ImportChat] {
        let page: ImportScan = try await get(["api", "import", "scan"], query: [("device", device), ("project", project), ("limit", "200")])
        return page.items
    }
    public func importBatches() async throws -> ImportBatches { try await get(["api", "import", "batches"]) }
    /// pause, resume, cancel
    public func importBatch(_ id: String, _ action: String) async throws -> ImportBatch { try await call("POST", ["api", "import", "batches", id, action]) }
    public func undoImport(_ id: String) async throws { try await sendUnit("POST", ["api", "import", "batches", id, "undo"]) }

    /// The ticked projects' chats, by key.
    private func selection(_ device: String, _ keys: [String], _ mode: String) -> JSONObject {
        ["device": .string(device), "mode": .string(mode), "keys": .array(keys.map(JSONValue.string))]
    }
}
