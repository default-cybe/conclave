import Foundation

/// The project folder picked at the top of Extensions (web features/extensions/project.ts, ProjectPicker,
/// TrustBanner). Project items load from .conclave/, .claude/, .agents/, ... in that folder on the hub, so
/// every Extensions call passes it as cwd. nil is "No project".
public enum ExtProject {
    /// /home/kai/code/x -> ~/code/x, for display only.
    public static func shortPath(_ p: String) -> String {
        p.replacingOccurrences(of: #"^/(home|Users)/[^/]+(?=/|$)"#, with: "~", options: .regularExpression)
            .replacingOccurrences(of: #"^/root(?=/|$)"#, with: "~", options: .regularExpression)
    }

    /// Folders of recent sessions on the hub, newest first, no duplicates. A folder on another device
    /// would load nothing, since Extensions read the hub's own disk. ~ is expanded with the hub's home.
    public static func recentFolders(_ sessions: [Session], home: String?, limit: Int = 8) -> [String] {
        var seen: [String: Int64] = [:]
        let h = (home ?? "").replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression)
        for s in sessions where s.device == "local" && !s.cwd.isEmpty && s.cwd != "/" && s.cwd != "~" {
            var dir = s.cwd
            if dir.hasPrefix("~/") {
                if h.isEmpty { continue }
                dir = h + dir.dropFirst()
            }
            guard dir.hasPrefix("/") else { continue }
            seen[dir] = max(seen[dir] ?? 0, s.updatedAt)
        }
        return seen.sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }.prefix(limit).map(\.key)
    }

    /// A typed path as the hub needs it: full, ~ expanded, no trailing slash. Error words otherwise.
    public static func resolve(_ typed: String, home: String?) -> Result<String, Failure> {
        var p = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        while p.count > 1 && p.hasSuffix("/") { p.removeLast() }
        if p.isEmpty { return .failure(Failure("Type a folder path, for example /home/kai/code/conclave.")) }
        if p == "~" || p.hasPrefix("~/") {
            let h = (home ?? "").replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression)
            if h.isEmpty { return .failure(Failure("The hub did not say where its home folder is. Type the full path that starts with /.")) }
            p = h + p.dropFirst()
        }
        if !p.hasPrefix("/") { return .failure(Failure("Use a full path on the hub that starts with / or ~/.")) }
        return .success(p)
    }

    public struct Failure: Error, Equatable {
        public var message: String
        public init(_ m: String) { message = m }
    }

    /// "3 hooks and 2 allow rules", "1 hook", "4 allow rules".
    public static func trustWhat(_ t: ProjectTrustInfo) -> String {
        var parts: [String] = []
        if t.hooks > 0 { parts.append(t.hooks == 1 ? "1 hook" : "\(t.hooks) hooks") }
        if t.allow > 0 { parts.append(t.allow == 1 ? "1 allow rule" : "\(t.allow) allow rules") }
        return parts.joined(separator: " and ")
    }

    /// A file shown from the project folder: ".claude/settings.json".
    public static func inFolder(_ file: String, cwd: String) -> String {
        let base = cwd.replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression)
        if file.hasPrefix(base + "/") { return String(file.dropFirst(base.count + 1)) }
        return file
    }
}

/// Trust state of a project folder: its hooks and allow rules stay off until it is trusted.
public struct ProjectTrustInfo: Sendable, Hashable, Decodable {
    public var cwd = ""
    public var trusted = false
    public var hooks = 0
    public var allow = 0
    public var mcpServers = 0
    public var files: [String] = []
    /// A Security hunt worked in the folder, so the hub keeps it apart until it is trusted.
    public var hunt = false

    /// Show the banner: not trusted and something to trust (web needsTrust).
    public var needsTrust: Bool { !trusted && (hooks > 0 || allow > 0 || hunt) }

    public init(cwd: String = "", trusted: Bool = false, hooks: Int = 0, allow: Int = 0, mcpServers: Int = 0, files: [String] = [], hunt: Bool = false) {
        self.cwd = cwd; self.trusted = trusted; self.hooks = hooks; self.allow = allow; self.mcpServers = mcpServers; self.files = files; self.hunt = hunt
    }
    private enum K: String, CodingKey { case cwd, trusted, hooks, allow, mcpServers, files, hunt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        hunt = (try? c.or(.hunt, false)) ?? false
        cwd = (try? c.or(.cwd, "")) ?? ""
        trusted = (try? c.or(.trusted, false)) ?? false
        hooks = (try? c.or(.hooks, 0)) ?? 0
        allow = (try? c.or(.allow, 0)) ?? 0
        mcpServers = (try? c.or(.mcpServers, 0)) ?? 0
        files = (try? c.or(.files, [String]())) ?? []
    }
}

extension ConclaveClient {
    public func projectTrust(_ cwd: String) async throws -> ProjectTrustInfo { try await get(["api", "trust"], query: [("cwd", cwd)]) }
    public func setProjectTrust(_ cwd: String, trusted: Bool) async throws -> ProjectTrustInfo {
        try await send("POST", ["api", "trust"], JSONValue.object(["cwd": .string(cwd), "trusted": .bool(trusted)]))
    }
}
