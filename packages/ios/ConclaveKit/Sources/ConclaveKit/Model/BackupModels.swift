import Foundation

// Settings > Backup and restore (core client HubBackup and RestoreResult; web settings/backup.tsx). The
// file is the hub's own JSON: the app downloads it and posts it back as bytes, never decoding it whole.

public struct BackupCounts: Sendable, Hashable, Decodable {
    public var agents = 0
    public var routines = 0
    public var tasks = 0
    public var memories = 0
    public var sessions = 0
    public var messages = 0
}

public struct RestoreResult: Sendable, Hashable, Decodable {
    public var config = false
    public var secrets = 0
    public var restored = BackupCounts()
    public var skipped = BackupCounts()
    public var missingKeys: [String] = []
    public var redacted: [String] = []
}

public enum BackupWords {
    /// Same name the hub puts in Content-Disposition: conclave-backup-<hub>-<yyyy-mm-dd>.json.
    public static func fileName(hub: String, at: Date) -> String {
        let lowered = hub.lowercased()
        var slug = ""
        var dash = false
        for ch in lowered {
            if ch.isASCII, ch.isLetter || ch.isNumber || ch == "." || ch == "-" { slug.append(ch); dash = false } else if !dash { slug.append("-"); dash = true }
        }
        slug = slug.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .iso8601)
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd"
        return "conclave-backup-\(slug.isEmpty ? "hub" : slug)-\(f.string(from: at)).json"
    }

    private static func counts(_ c: BackupCounts) -> String {
        let parts: [(Int, String)] = [(c.sessions, "session"), (c.messages, "message"), (c.tasks, "task"), (c.memories, "memory"), (c.routines, "routine"), (c.agents, "agent")]
        let said = parts.filter { $0.0 > 0 }.map { n, w in "\(n) \(n == 1 ? w : (w == "memory" ? "memories" : w + "s"))" }
        return said.isEmpty ? "nothing" : said.joined(separator: ", ")
    }

    /// What the restore did, in two or three sentences.
    public static func result(_ r: RestoreResult) -> String {
        var s = "Added \(counts(r.restored))."
        if counts(r.skipped) != "nothing" { s += " Already here: \(counts(r.skipped))." }
        if r.config { s += " Settings merged in." }
        if !r.missingKeys.isEmpty { s += " Add keys for " + r.missingKeys.joined(separator: ", ") + "." }
        return s
    }
}

extension ConclaveClient {
    /// GET /api/backup as the file's bytes.
    public func backupFile(sessions: Bool, secrets: Bool) async throws -> Data {
        let q: [(String, String?)] = [("secrets", secrets ? "1" : nil), ("sessions", sessions ? nil : "0")]
        return try await request("GET", ["api", "backup"], query: q).0
    }

    /// POST /api/restore with the file as it is.
    public func restore(_ file: Data, settings: Bool) async throws -> RestoreResult {
        try await call("POST", ["api", "restore"], query: [("config", settings ? nil : "0")], body: file)
    }
}
