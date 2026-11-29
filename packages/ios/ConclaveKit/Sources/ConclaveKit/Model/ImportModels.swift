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
}

/// One chat on the device; `skip` set for the ones a batch leaves out by default, `parentKey` for a subagent's.
public struct ImportChat: Sendable, Hashable, Decodable {
    public var key = ""
    public var skip: String?
    public var parentKey: String?
}

public struct ImportScan: Sendable, Hashable, Decodable {
    public struct Counts: Sendable, Hashable, Decodable {
        public var new = 0
        public var imported = 0
        public var behind = 0
        public var skipped = 0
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
}

public struct ImportEstimate: Sendable, Hashable, Decodable {
    public struct Option: Sendable, Hashable, Decodable {
        public var model = ""
        public var costUsd = 0.0
        public var configured: Bool?
        public var free: Bool?
        public var usable = false
    }

    public var sessions = 0
    public var alreadyImported = 0
    public var options: [Option] = []
    public var model = ""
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
}

public struct ImportBatches: Sendable, Hashable, Decodable {
    public var batches: [ImportBatch] = []
    public var notLearned = 0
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
    public func importBatches() async throws -> ImportBatches { try await get(["api", "import", "batches"]) }
    /// pause, resume, cancel
    public func importBatch(_ id: String, _ action: String) async throws -> ImportBatch { try await call("POST", ["api", "import", "batches", id, action]) }
    public func undoImport(_ id: String) async throws { try await sendUnit("POST", ["api", "import", "batches", id, "undo"]) }

    /// The ticked projects' chats, by key.
    private func selection(_ device: String, _ keys: [String], _ mode: String) -> JSONObject {
        ["device": .string(device), "mode": .string(mode), "keys": .array(keys.map(JSONValue.string))]
    }
}
