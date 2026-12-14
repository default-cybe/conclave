import Foundation

/// One readable line for a tool call's fold (Android logic/Tools.kt ToolSummary).
/// A file reads relative to the session's folder when it is inside it (Android Paths.pathIn, web format.ts).
public enum ToolSummary {
    private static let drive = #"^[A-Za-z]:[\\/]"#

    /// "C:\Users\sam\x" as "C:/Users/sam/x", so one set of rules reads both.
    static func slashes(_ p: String) -> String {
        p.range(of: drive, options: .regularExpression) != nil || (p.contains("\\") && !p.contains("/")) ? p.replacingOccurrences(of: "\\", with: "/") : p
    }

    /// /home/sam, /Users/sam and C:/Users/sam as ~, no trailing slash.
    static func homeRel(_ p: String) -> String {
        var s = slashes(p).replacingOccurrences(of: #"^(/(home|Users)|[A-Za-z]:/Users)/[^/]+"#, with: "~", options: .regularExpression)
        while s.count > 1, s.hasSuffix("/") { s.removeLast() }
        return s
    }

    /// Last path segments with ~ for home: "…/data/conf/site.yaml".
    public static func shortPath(_ p: String, segments: Int = 2) -> String {
        let h = slashes(p).replacingOccurrences(of: #"^(/(home|Users)|[A-Za-z]:/Users)/[^/]+"#, with: "~", options: .regularExpression)
        let parts = h.split(separator: "/")
        return parts.count <= segments + 1 ? h : "…/" + parts.suffix(segments).joined(separator: "/")
    }

    /// A file as a session talks about it: relative to cwd when inside it, else shortPath with 3 segments.
    public static func pathIn(_ p: String, cwd: String?) -> String {
        guard !p.isEmpty else { return "" }
        let base = (cwd ?? "").isEmpty ? "" : homeRel(cwd!)
        let full = homeRel(p)
        let win = cwd?.range(of: drive, options: .regularExpression) != nil
        let fold = { (s: String) in win ? s.lowercased() : s }
        if !base.isEmpty, base != "~", fold(full).hasPrefix(fold(base) + "/") { return String(full.dropFirst(base.count + 1)) }
        return shortPath(p, segments: 3)
    }

    public static func of(_ name: String, _ input: JSONObject, cwd: String? = nil) -> String {
        func s(_ key: String) -> String? {
            input[key]?.string?.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", omittingEmptySubsequences: false).first.map(String.init)
        }
        let detail: String? = switch name {
        case "Read": s("file_path").map { "Read \(pathIn($0, cwd: cwd))" }
        case "Write": s("file_path").map { "Write \(pathIn($0, cwd: cwd))" }
        case "Edit", "MultiEdit": s("file_path").map { "Edit \(pathIn($0, cwd: cwd))" }
        case "NotebookEdit": s("notebook_path").map { "Edit \(pathIn($0, cwd: cwd))" }
        case "Bash": s("command").map { "Run: \($0)" }
        case "Glob": s("pattern").map { "Find \($0)" }
        case "Grep": s("pattern").map { "Search \"\($0)\"" }
        case "WebFetch": s("url").map { "Fetch \($0)" }
        case "WebSearch": s("query").map { "Web search \"\($0)\"" }
        case "Task": s("description").map { "Subagent: \($0)" }
        case "Delegate": (s("description") ?? s("prompt")).map { "\(s("to") == "assistant" ? "Assistant" : "Code"): \($0)" }
        case "TodoWrite": "Update todo list"
        case "AskUserQuestion": "Ask a question"
        case "Skill": s("skill").map { "Use skill \($0)" }
        default: nil
        }
        if let detail, !detail.isEmpty { return detail }
        // the wire's key order is lost in a Swift dictionary: the first string key by name
        let first = input.keys.sorted().lazy.compactMap { input[$0]?.string }.first?
            .split(separator: "\n", omittingEmptySubsequences: false).first.map(String.init)
        guard let first, !first.trimmingCharacters(in: .whitespaces).isEmpty else { return name }
        return "\(name): \(first)"
    }
}
