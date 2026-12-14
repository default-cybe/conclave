import Foundation

/// "Sources 1 caddyserver.com 2 github.com" under a reply (web conversation/units.ts replySources):
/// the pages the reply links that its web searches found, else every result, one per host.
public enum ReplySources {
    public struct Source: Sendable, Hashable {
        public var n: Int
        public var url: String
        public var host: String
        public var title: String?
    }

    public static func host(_ url: String) -> String {
        if let h = URL(string: url)?.host, !h.isEmpty { return h.hasPrefix("www.") ? String(h.dropFirst(4)) : h }
        return url.replacingOccurrences(of: #"^https?://"#, with: "", options: .regularExpression).components(separatedBy: "/")[0]
    }

    static func norm(_ url: String) -> String {
        url.replacingOccurrences(of: #"#.*$"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression).lowercased()
    }

    /// Every WebSearch result in these messages, and the pages WebFetch read.
    public static func results(_ messages: [Message], _ results: [String: ToolResultBlock]) -> [(title: String, url: String)] {
        var out: [(title: String, url: String)] = []
        for m in messages {
            for case .toolUse(let u) in m.content {
                guard let r = results[u.id], !r.isError else { continue }
                if u.name == "WebSearch", let list = r.meta?["results"]?.array {
                    for item in list {
                        guard let o = item.object, let url = o["url"]?.string else { continue }
                        out.append((o["title"]?.string ?? host(url), url))
                    }
                }
                if u.name == "WebFetch", let url = r.meta?["url"]?.string ?? u.input["url"]?.string {
                    out.append((host(url), url))
                }
            }
        }
        return out
    }

    public static func list(_ text: String, _ results: [(title: String, url: String)]) -> [Source] {
        guard !results.isEmpty else { return [] }
        var byUrl: [String: (title: String, url: String)] = [:]
        for r in results where byUrl[norm(r.url)] == nil { byUrl[norm(r.url)] = r }
        var cited: [(title: String, url: String)] = []
        let re = try! NSRegularExpression(pattern: #"\]\((https?://[^)\s]+)\)|<(https?://[^>\s]+)>"#)
        for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            let g = m.range(at: 1).location != NSNotFound ? m.range(at: 1) : m.range(at: 2)
            guard let r = Range(g, in: text), let hit = byUrl[norm(String(text[r]))] else { continue }
            cited.append(hit)
        }
        var seen = Set<String>()
        var out: [Source] = []
        for r in cited.isEmpty ? results : cited {
            let h = host(r.url)
            guard seen.insert(h).inserted else { continue }
            out.append(Source(n: out.count + 1, url: r.url, host: h, title: r.title))
        }
        return out
    }

    /// The sources of the turn that ends at `end`: its messages after the owner's message before it.
    public static func forTurn(_ messages: [Message], end: Message, results: [String: ToolResultBlock]) -> [Source] {
        let from = SessionActions.asker(messages, before: end.seq)?.seq ?? Int64.min
        let turn = messages.filter { $0.seq > from && $0.seq <= end.seq }
        let text = turn.filter { $0.role == .assistant && $0.kind == .normal }.map(JuryWords.text).joined(separator: "\n\n")
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
        return list(text, Self.results(turn, results))
    }
}
