import Foundation

// Memory > Files (web features/memory/ImportExport.tsx): other tools' memory files read on a device,
// previewed, then imported; all memory exported as markdown (share it, or write it into a folder on
// a device). Also the claude.ai / ChatGPT export upload of Import past chats.

/// POST /api/memory/import, with dryRun for the preview.
public struct MemoryFileImport: Sendable, Hashable, Decodable {
    public struct File: Sendable, Hashable, Decodable {
        public var path = ""
        /// claude-code, codex, gemini, opencode or file.
        public var source = "file"
        /// global or project.
        public var scope = "global"
        /// imported, unchanged, missing, empty, error or preview.
        public var status = "preview"
        public var added = 0
        public var updated = 0
        public var error: String?

        public init(path: String, source: String = "file", scope: String = "global", status: String, added: Int = 0, updated: Int = 0, error: String? = nil) {
            self.path = path
            self.source = source
            self.scope = scope
            self.status = status
            self.added = added
            self.updated = updated
            self.error = error
        }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            path = (try? c.or(.path, "")) ?? ""
            source = (try? c.or(.source, "file")) ?? "file"
            scope = (try? c.or(.scope, "global")) ?? "global"
            status = (try? c.or(.status, "preview")) ?? "preview"
            added = (try? c.or(.added, 0)) ?? 0
            updated = (try? c.or(.updated, 0)) ?? 0
            error = try? c.opt(.error)
        }
        enum CodingKeys: String, CodingKey { case path, source, scope, status, added, updated, error }
    }

    public struct Proposed: Sendable, Hashable, Decodable {
        public var content = ""
        public var kind = "fact"
        public var scope = "global"
        public var file = ""
    }

    public struct Update: Sendable, Hashable, Decodable {
        public var id = ""
        public var content = ""
        public var file = ""
    }

    public var files: [File] = []
    /// Counts only: the hub sends the saved notes, and memory events reload the list.
    public var added = 0
    public var updated = 0
    public var proposed: [Proposed] = []
    public var proposedUpdates: [Update] = []
    public var dropped = 0

    public init(files: [File] = [], proposed: [Proposed] = [], proposedUpdates: [Update] = [], dropped: Int = 0) {
        self.files = files
        self.proposed = proposed
        self.proposedUpdates = proposedUpdates
        self.dropped = dropped
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        files = (try? c.or(.files, [File]())) ?? []
        added = ((try? c.or(.added, [JSONValue]())) ?? []).count
        updated = ((try? c.or(.updated, [JSONValue]())) ?? []).count
        proposed = (try? c.or(.proposed, [Proposed]())) ?? []
        proposedUpdates = (try? c.or(.proposedUpdates, [Update]())) ?? []
        dropped = (try? c.or(.dropped, 0)) ?? 0
    }
    enum CodingKeys: String, CodingKey { case files, added, updated, proposed, proposedUpdates, dropped }
}

/// GET /api/memory/export: the markdown files, not written anywhere.
public struct MemoryExport: Sendable, Hashable, Decodable {
    public struct File: Sendable, Hashable, Decodable {
        public var path = ""
        public var content = ""
    }
    public var layout = "single"
    public var files: [File] = []
    public var count = 0
}

/// POST /api/memory/export: what was written on the device.
public struct MemoryExportWritten: Sendable, Hashable, Decodable {
    public var dir = ""
    public var files: [String] = []
    public var count = 0
}

/// POST /api/import/upload: scan it as device "upload:<uploadId>".
public struct ImportUpload: Sendable, Hashable, Decodable {
    public var uploadId = ""
    public var source = ""
    public var items = 0
}

public enum MemoryFileWords {
    public static let sources: [String: String] = ["claude-code": "Claude Code", "codex": "Codex", "gemini": "Gemini CLI", "opencode": "OpenCode", "file": "File"]
    static let kinds: [String: String] = ["profile": "Profile", "fact": "Fact", "procedure": "Procedure", "inspiration": "Inspiration"]

    /// ~/x for /home/kai/x, /Users/kai/x and /root/x.
    public static func tilde(_ p: String) -> String {
        if let r = p.range(of: #"^/(home|Users)/[^/]+(?=/|$)"#, options: .regularExpression) { return "~" + p[r.upperBound...] }
        if let r = p.range(of: #"^/root(?=/|$)"#, options: .regularExpression) { return "~" + p[r.upperBound...] }
        return p
    }

    private static func n(_ k: Int, _ one: String, _ many: String) -> String { "\(k) \(k == 1 ? one : many)" }

    /// The right-hand words of a file line; `strong` true when it brings something.
    public static func status(_ f: MemoryFileImport.File) -> (word: String, strong: Bool) {
        let some = f.added > 0 || f.updated > 0
        switch f.status {
        case "preview":
            return some ? ([f.added > 0 ? "\(f.added) new" : nil, f.updated > 0 ? n(f.updated, "change", "changes") : nil].compactMap { $0 }.joined(separator: ", "), true) : ("nothing new", false)
        case "imported":
            return some ? ([f.added > 0 ? "\(f.added) imported" : nil, f.updated > 0 ? "\(f.updated) updated" : nil].compactMap { $0 }.joined(separator: ", "), true) : ("nothing new", false)
        case "unchanged": return ("unchanged since the last import", false)
        case "missing": return ("not found", false)
        case "empty": return ("empty", false)
        case "error": return ("failed", false)
        default: return (f.status, false)
        }
    }

    /// "Claude Code, your user file".
    public static func origin(_ f: MemoryFileImport.File) -> String {
        "\(sources[f.source] ?? f.source), \(f.scope == "global" ? "your user file" : "project file")"
    }

    /// "Fact, global, from ~/.claude/CLAUDE.md".
    public static func proposed(_ p: MemoryFileImport.Proposed) -> String {
        let scope = p.scope == "global" ? "global" : p.scope == "project" ? "this project" : p.scope
        return "\(kinds[p.kind] ?? p.kind), \(scope), from \(tilde(p.file))"
    }

    /// The Import button: "Import 3 notes and 1 change"; nil when the preview has nothing to save.
    public static func importLabel(_ r: MemoryFileImport) -> String? {
        let parts = [r.proposed.isEmpty ? nil : n(r.proposed.count, "note", "notes"), r.proposedUpdates.isEmpty ? nil : n(r.proposedUpdates.count, "change", "changes")].compactMap { $0 }
        return parts.isEmpty ? nil : "Import " + parts.joined(separator: " and ")
    }

    public static func dropped(_ k: Int) -> String? {
        k == 0 ? nil : k == 1 ? "Dropped 1 line that looked like a secret." : "Dropped \(k) lines that looked like secrets."
    }

    /// After a real import: "Imported 3 notes and updated 1 from studio." or "Nothing new on studio."
    public static func imported(_ r: MemoryFileImport, device: String) -> String {
        guard r.added + r.updated > 0 else { return "Nothing new on \(device)." }
        return "Imported \(n(r.added, "note", "notes"))\(r.updated > 0 ? " and updated \(r.updated)" : "") from \(device)."
    }

    /// What to do about a file that failed.
    public static func hint(_ error: String) -> String {
        let e = error.lowercased()
        if e.range(of: #"\b(401|403)\b|authentication|api[ -]?key"#, options: .regularExpression) != nil { return "The small model could not run. Check its provider key in Settings, Providers, or pick another small model." }
        if e.contains("eacces") || e.contains("permission denied") { return "Conclave cannot read this file on that device. Check its owner and permissions." }
        if e.contains("rate limit") || e.contains("429") { return "The small model hit a rate limit. Try again in a minute." }
        if e.contains("timed out") || e.contains("timeout") { return "The device or the model was too slow. Try again." }
        return "Try again. If it keeps failing, look at the hub log."
    }

    /// "12 memories in 4 files."
    public static func exportCount(_ e: MemoryExport) -> String {
        "\(n(e.count, "memory", "memories")) in \(n(e.files.count, "file", "files"))."
    }

    /// The export files written under `dir` (subfolders kept), for the share sheet.
    public static func writeExport(_ e: MemoryExport, into dir: URL) throws -> [URL] {
        try e.files.map { f in
            // the hub's paths are relative; drop any ".." so nothing lands outside dir
            let parts = f.path.split(separator: "/").map(String.init).filter { $0 != ".." && $0 != "." && !$0.isEmpty }
            let url = parts.reduce(dir) { $0.appendingPathComponent($1) }
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(f.content.utf8).write(to: url)
            return url
        }
    }
}

extension ConclaveClient {
    public func importMemoryFiles(device: String, cwd: String?, force: Bool, dryRun: Bool) async throws -> MemoryFileImport {
        var body: JSONObject = ["device": .string(device), "force": .bool(force), "dryRun": .bool(dryRun)]
        if let cwd, !cwd.isEmpty { body["cwd"] = .string(cwd) }
        return try await send("POST", ["api", "memory", "import"], JSONValue.object(body))
    }

    public func exportMemory(layout: String, includeImported: Bool) async throws -> MemoryExport {
        try await get(["api", "memory", "export"], query: [("layout", layout), ("includeImported", includeImported ? "1" : nil)])
    }

    public func exportMemoryTo(dir: String, device: String, layout: String, includeImported: Bool) async throws -> MemoryExportWritten {
        try await send("POST", ["api", "memory", "export"], JSONValue.object(["dir": .string(dir), "device": .string(device), "layout": .string(layout), "includeImported": .bool(includeImported)]))
    }

    /// A claude.ai or ChatGPT export: the zip, or its conversations.json, sent as raw bytes.
    public func uploadImport(source: String, data: Data, name: String) async throws -> ImportUpload {
        try await call("POST", ["api", "import", "upload"], query: [("source", source), ("name", String(name.prefix(200)))], body: data)
    }
}
