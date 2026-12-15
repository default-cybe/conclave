import Foundation

// Settings > Logs (web settings/logs.tsx, core client logs.ts LogsStatus): the hub's log files,
// today's and this week's errors, debug lines for a while, and Download logs (one zip).

public struct LogsStatus: Sendable, Hashable, Decodable {
    public var dir = ""
    public var files = 0
    public var bytes = 0
    public var oldest: String?
    public var newest: String?
    public var keepDays = 0
    public var maxMB = 0
    public var errorsToday = 0
    public var errorsWeek = 0
    public var warningsToday = 0
    /// Debug lines are written until then (epoch ms). Unset or past: off.
    public var debugUntil: Int64?
    /// Writing failed (a full disk, no permission).
    public var problem: String?

    public init() {}

    enum CodingKeys: String, CodingKey { case dir, files, bytes, oldest, newest, keepDays, maxMB, errorsToday, errorsWeek, warningsToday, debugUntil, problem }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dir = try c.decodeIfPresent(String.self, forKey: .dir) ?? ""
        files = try c.decodeIfPresent(Int.self, forKey: .files) ?? 0
        bytes = try c.decodeIfPresent(Int.self, forKey: .bytes) ?? 0
        oldest = try c.decodeIfPresent(String.self, forKey: .oldest)
        newest = try c.decodeIfPresent(String.self, forKey: .newest)
        keepDays = try c.decodeIfPresent(Int.self, forKey: .keepDays) ?? 0
        maxMB = try c.decodeIfPresent(Int.self, forKey: .maxMB) ?? 0
        errorsToday = try c.decodeIfPresent(Int.self, forKey: .errorsToday) ?? 0
        errorsWeek = try c.decodeIfPresent(Int.self, forKey: .errorsWeek) ?? 0
        warningsToday = try c.decodeIfPresent(Int.self, forKey: .warningsToday) ?? 0
        debugUntil = try c.decodeIfPresent(Int64.self, forKey: .debugUntil)
        problem = try c.decodeIfPresent(String.self, forKey: .problem)
    }
}

public enum LogsWords {
    /// Debug lines stay on this long, then turn off on their own.
    public static let debugHours = 24

    public static func plural(_ n: Int, _ word: String) -> String { "\(n) \(n == 1 ? word : word + "s")" }

    /// web format.ts bytes: "812 B", "4.2 KB", "1.3 MB", "2.0 GB".
    public static func bytes(_ n: Int) -> String {
        let d = Double(n)
        if n < 1024 { return "\(n) B" }
        if d < 1024 * 1024 { return String(format: "%.1f KB", d / 1024) }
        if d < 1024 * 1024 * 1024 { return String(format: "%.1f MB", d / 1024 / 1024) }
        return String(format: "%.1f GB", d / 1024 / 1024 / 1024)
    }

    /// "12 files, 4.2 MB, 2026-10-14 to 2026-10-21"; "No files yet".
    public static func files(_ s: LogsStatus) -> String {
        guard s.files > 0 else { return "No files yet" }
        var span = ""
        if let o = s.oldest, let n = s.newest { span = o == n ? ", \(o)" : ", \(o) to \(n)" }
        return "\(plural(s.files, "file")), \(bytes(s.bytes))\(span)"
    }

    /// web format.ts durationShort: "45s", "12m", "3h 5m", "2d 4h".
    public static func durationShort(_ ms: Int64) -> String {
        let s = max(0, Int((Double(ms) / 1000).rounded()))
        if s < 60 { return "\(s)s" }
        let m = s / 60
        if m < 60 { return "\(m)m" }
        let h = m / 60
        if h < 24 { return m % 60 > 0 ? "\(h)h \(m % 60)m" : "\(h)h" }
        let d = h / 24
        return h % 24 > 0 ? "\(d)d \(h % 24)h" : "\(d)d"
    }

    public static func debugHelp(_ s: LogsStatus, now: Int64) -> String {
        if let u = s.debugUntil, u > now { return "More detail, to look into a problem. Off in \(durationShort(u - now))." }
        return "More detail, to look into a problem. It turns off on its own after \(debugHours) hours."
    }

    /// The zip's name from content-disposition, else conclave-logs.zip.
    public static func fileName(_ disposition: String?) -> String {
        guard let d = disposition, let r = d.range(of: #"filename="?([^";]+)"?"#, options: .regularExpression) else { return "conclave-logs.zip" }
        let part = d[r].replacingOccurrences(of: "filename=", with: "").replacingOccurrences(of: "\"", with: "")
        // the hub names the file: its last part only, plain characters, so it cannot point out of the folder
        let last = part.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        return last.range(of: #"^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$"#, options: .regularExpression) == nil ? "conclave-logs.zip" : last
    }
}

extension ConclaveClient {
    /// GET /api/logs (owner only).
    public func logs() async throws -> LogsStatus { try await get(["api", "logs"]) }

    /// PUT /api/logs/debug: debug lines for `hours`, 0 turns them off.
    public func setLogsDebug(_ hours: Int) async throws -> LogsStatus {
        try await send("PUT", ["api", "logs", "debug"], ["hours": hours])
    }

    /// GET /api/logs/export?days=: the zip and its name.
    public func exportLogs(days: Int) async throws -> (name: String, data: Data) {
        let (data, http) = try await request("GET", ["api", "logs", "export"], query: [("days", String(days))])
        return (LogsWords.fileName(http.value(forHTTPHeaderField: "content-disposition")), data)
    }
}
