import Foundation

// A Map node's details (web map/Drawer.tsx, model.ts) and the iPad map's places (a simpler
// web map/layout.ts: the hub in the middle, devices and projects in columns to each side).

extension MapWords {
    /// "running", "waiting on you": the web's STATE_WORD.
    public static func stateWord(_ state: String) -> String {
        state == "waiting" ? "waiting on you" : state
    }

    /// "Chat", "Session", "Subagent", "Workflow run", "Workflow agent".
    public static func kindWord(_ kind: String) -> String {
        switch kind {
        case "chat": "Chat"
        case "subagent": "Subagent"
        case "workflow": "Workflow run"
        case "agent": "Workflow agent"
        default: "Session"
        }
    }

    /// Stop applies to work that is going or waiting, and to a paused workflow run.
    public static func canStop(_ n: MapNode) -> Bool {
        n.state == "running" || n.state == "waiting" || (n.kind == "workflow" && n.state == "paused")
    }

    /// The nodes that hang off a node, oldest first.
    public static func childrenOf(_ s: MapSnapshot, _ id: String) -> [MapNode] {
        s.nodes.filter { $0.parentId == id }.sorted { $0.startedAt < $1.startedAt }
    }

    /// "No progress 6m", "No progress 1h 5m" for a stuck node.
    public static func stuck(_ n: MapNode, now: Int64) -> String? {
        guard let since = n.stuckSince else { return nil }
        let m = max(1, Int(((Double(now - since)) / 60_000).rounded()))
        return m >= 60 ? "No progress \(m / 60)h \(m % 60)m" : "No progress \(m)m"
    }

    /// "12 agents done, 1 failed" for the finished children folded into a node.
    public static func folded(_ f: MapFolded?) -> String? {
        guard let f, f.done + f.failed > 0 else { return nil }
        let noun = f.done + f.failed == 1 ? " agent" : " agents"
        if f.done == 0 { return "\(f.failed)\(noun) failed" }
        return "\(f.done)\(noun) done" + (f.failed > 0 ? ", \(f.failed) failed" : "")
    }

    /// The last four characters of an id ("x7k2"); runs use their run id.
    public static func shortId(_ id: String) -> String {
        let raw = id.hasPrefix("wf:") ? String(id.dropFirst(3)) : id
        let tail = raw.split(separator: "_").last.map(String.init) ?? raw
        return String(tail.suffix(4))
    }

    /// "45s", "12m", "3h 5m", "2d 4h": a short span.
    public static func span(_ ms: Int64) -> String {
        let s = max(0, ms / 1000)
        if s < 60 { return "\(s)s" }
        if s < 3600 { return "\(s / 60)m" }
        if s < 86_400 { return s % 3600 / 60 == 0 ? "\(s / 3600)h" : "\(s / 3600)h \(s % 3600 / 60)m" }
        return "\(s / 86_400)d \(s % 86_400 / 3600)h"
    }

    /// The state line beside the state word: "for 5m", "resumes in 12m", "at 14:05".
    public static func when(_ n: MapNode, at: Int64) -> String? {
        if n.state == "running" || n.state == "waiting" { return "for \(span(at - n.startedAt))" }
        if n.state == "paused", let r = n.resumeAt { return "resumes in \(UsageWords.countdown(r - at))" }
        if let e = n.endedAt { return "at \(clock(e, now: at))" }
        return nil
    }

    /// "just now" or "4m ago".
    public static func lastActivity(_ n: MapNode, at: Int64) -> String {
        at - n.lastActivityAt < 45_000 ? "just now" : "\(span(at - n.lastActivityAt)) ago"
    }

    /// What it does this second: the tool, or Writing / Thinking / Nothing running.
    public static func now(_ n: MapNode) -> String {
        if let t = n.tool { return t.name }
        if n.state == "running" { return n.rate > 0 ? "Writing" : "Thinking" }
        return "Nothing running"
    }

    /// From when it started to when it ended, or to now while it works.
    public static func runFor(_ n: MapNode, at: Int64) -> Int64 {
        let busy = n.state == "running" || n.state == "waiting"
        return max(0, (n.endedAt ?? (busy ? at : n.lastActivityAt)) - n.startedAt)
    }

    /// What a node is in one word (web modeWord): Chat, Code, Assistant, Workflow, or its agent.
    public static func modeWord(_ n: MapNode) -> String {
        if n.kind == "chat" { return "Chat" }
        if n.kind == "workflow" { return "Workflow" }
        let a = n.agent ?? ""
        if a == "assistant" { return "Assistant" }
        if n.kind == "session", a.isEmpty || a == "coder" || a == "default" { return "Code" }
        return a.isEmpty ? "Code" : cap(sub(a, "[-_]+", " "))
    }

    /// A node's name on the map (web mapLabel): 2 to 5 words from its title that fit 30
    /// characters. Drops the project the marks around it already name, paths, ids, dates,
    /// asides and "so can you" openers, cuts at a word, and falls back to "<agent> chat on <device>".
    public static func label(_ n: MapNode, group: String? = nil, device: String? = nil) -> String {
        var t = n.title.trimmingCharacters(in: .whitespaces)
        let unquoted = sub(t, "\\s*[\"“][^\"”]*[\"”]?", " ").trimmingCharacters(in: .whitespaces)
        if count(unquoted) >= 2 { t = unquoted }
        t = sub(sub(t, "[*`“”\"]+", " "), "\\s+", " ").trimmingCharacters(in: .whitespaces)
        // "<workflow> / <step>": the run's mark already names the workflow
        if let r = t.range(of: " / ", options: .backwards), !t[..<r.lowerBound].isEmpty, !t[..<r.lowerBound].contains(" ") {
            t = String(t[r.upperBound...])
        }
        let folder = n.cwd?.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init)
        for name in [group, folder].compactMap({ $0 }) where name.count > 1 {
            t = sub(t, "^" + NSRegularExpression.escapedPattern(for: name) + "\\s*(-|–|—|:|/)\\s*", "", ci: true)
        }
        t = sub(t, "\\s*\\.\\.\\.$|\\s*…$", "")
        t = sub(t, "\\([^)]*\\)?", " ")
        t = sub(t, "(^|\\s)(~|\\.{1,2})?(?:/[^\\s/]+)*/([^\\s/]+)/?", "$1$3") // a path: its last part
        t = sub(t, "(^|\\s)[A-Za-z]:\\\\\\S*", " ")
        t = sub(t, "\\b\\d{4}-\\d\\d-\\d\\d([T ]\\d\\d:\\d\\d(:\\d\\d)?\\S*)?", " ")
        t = sub(t, "\\b(ses|chat|run|wf|wfr|dev|prj)_(?=[a-z]*\\d)[a-z0-9]{8,}\\b|\\b[0-9a-f]{8,}\\b|\\b[0-9a-f]{8}-[0-9a-f-]{27,}\\b", " ", ci: true)
        t = sub(t, "^skip to (main )?content\\b", "", ci: true)
        t = sub(t, "\\s+", " ").trimmingCharacters(in: .whitespaces)
        if empty(t) { t = "" }
        // a raw prompt: its first sentence
        if count(t) > 5, let first = t.components(separatedBy: rx("(?<=[?!.;])\\s")).first, count(first) >= 2 { t = first }
        for _ in 0..<3 {
            let less = sub(t, "^(yo|hey|hi|hello|so|ok(ay)?|um+|please|pls|can you|could you|would you|i want you to|i need you to|i want to|help me)\\b[\\s,]*", "", ci: true)
            if count(less) < 2 { break }
            t = less
        }
        if t.range(of: "^[a-z0-9]+(-[a-z0-9]+)+$", options: .regularExpression) != nil { t = t.replacingOccurrences(of: "-", with: " ") }
        let all = t.split(separator: " ").map(String.init)
        var words = Array(all.prefix(5))
        while words.count > 2, words.joined(separator: " ").count > 30 { words.removeLast() }
        // cut short: end at a clause ("Fix review findings: harness" reads "Fix review findings")
        if words.count < all.count, let end = words.dropLast().indices.last(where: { $0 >= 1 && words[$0].last.map { ":,;".contains($0) } == true }) {
            words = Array(words.prefix(end + 1))
        }
        t = words.joined(separator: " ")
        let stopEnd = "\\s+(to|the|a|an|of|for|and|or|in|on|at|with|is|are|from|by|that|this|my)$"
        for _ in 0..<3 where count(t) > 2 && t.range(of: stopEnd, options: [.regularExpression, .caseInsensitive]) != nil {
            t = sub(t, stopEnd, "", ci: true)
        }
        t = sub(t, "[\\s.,;:!?\\-–—]+$", "")
        if t.isEmpty || empty(t) {
            let who = n.kind == "chat" ? "Chat" : modeWord(n) == "Code" ? "Code chat" : "\(modeWord(n)) chat"
            return device.map { "\(who) on \($0)" } ?? who
        }
        return cap(t)
    }

    private static func empty(_ t: String) -> Bool {
        t.range(of: "^(new chat|untitled|conclave chat|continue previous \\w+ chat|continued in [\\w ]+ on .*|session continued from (the )?prior context)$", options: [.regularExpression, .caseInsensitive]) != nil
    }
    private static func count(_ t: String) -> Int { t.split(separator: " ").count }
    private static func cap(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
    private static func rx(_ p: String, ci: Bool = false) -> NSRegularExpression {
        // patterns are literals in this file, so a bad one is a programming error
        try! NSRegularExpression(pattern: p, options: ci ? [.caseInsensitive] : [])
    }
    private static func sub(_ s: String, _ p: String, _ with: String, ci: Bool = false) -> String {
        rx(p, ci: ci).stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: with)
    }
}

extension String {
    /// Splits at every match of a regular expression.
    func components(separatedBy re: NSRegularExpression) -> [String] {
        var out: [String] = []
        var start = startIndex
        for m in re.matches(in: self, range: NSRange(startIndex..., in: self)) {
            guard let r = Range(m.range, in: self) else { continue }
            out.append(String(self[start..<r.lowerBound]))
            start = r.upperBound
        }
        out.append(String(self[start...]))
        return out
    }
}

/// One mark on the iPad map.
public struct MapPlace: Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable { case hub, device, group, node }
    public var id: String
    public var kind: Kind
    public var x: Double
    public var y: Double
    /// 1 right of the hub, -1 left, 0 the hub.
    public var side: Int
    public var parent: String?
    public var leaf: Bool
    public var title: String
    public var meta: String
    /// running, waiting, failed, idle...; a group or device takes its busiest node's.
    public var state: String
    /// Tokens a second flowing up this mark's link: its own and everything under it.
    public var flow = 0.0
}

extension MapWords {
    /// How many dots stream along a link at once (web streams.ts emitRate, fewer for a
    /// vector canvas): more with the tokens a second, one while it works without writing.
    public static func streamDots(flow: Double, state: String, mode: String = "full") -> Int {
        guard mode != "lines", state == "running" || state == "waiting" else { return 0 }
        let n = flow > 0 ? min(8, 2 + Int(flow / 3)) : 1
        // web streams.ts emitRate: Quiet is about a third of Full, a live link still shows one
        return mode == "quiet" ? max(1, Int((Double(n) * 0.3).rounded())) : n
    }

    /// The Streams choice (web MapPage MODES): Full, Quiet, Lines; under Reduce motion only Lines.
    public static let streamModes: [(String, String)] = [("full", "Full"), ("quiet", "Quiet"), ("lines", "Lines")]

    public static func streamMode(_ saved: String, reduced: Bool) -> String {
        reduced ? "lines" : streamModes.contains { $0.0 == saved } ? saved : "full"
    }
}

public enum MapLayout {
    public static let column = 230.0
    public static let row = 48.0

    private final class Item {
        let id: String
        let kind: MapPlace.Kind
        let title: String
        let meta: String
        let state: String
        var kids: [Item] = []
        var own = 0.0
        var flow: Double { own + kids.reduce(0) { $0 + $1.flow } }
        init(_ id: String, _ kind: MapPlace.Kind, _ title: String, _ meta: String, _ state: String) {
            self.id = id; self.kind = kind; self.title = title; self.meta = meta; self.state = state
        }
        var leaves: Int { kids.isEmpty ? 1 : kids.reduce(0) { $0 + $1.leaves } }
    }

    /// Where everything sits: the hub at (0, 0); its devices and projects split into a right and a
    /// left side by size; each subtree grows outward one column per level; every leaf has its own
    /// row and a parent sits at the middle of its children, so nothing overlaps. `oneSide` puts every
    /// subtree to the right, for a canvas too narrow for both sides (an iPad map beside node details).
    public static func places(_ s: MapSnapshot, oneSide: Bool = false) -> [MapPlace] {
        let ids = Set(s.nodes.map(\.id))
        func node(_ n: MapNode) -> Item {
            let group = s.groups.first { $0.id == n.group }?.name ?? n.group.split(separator: ":").last.map(String.init)
            let device = n.device == "local" && !s.hubName.isEmpty ? s.hubName : MapWords.name(n.device, s)
            let title = MapWords.label(n, group: group, device: device)
            let it = Item(n.id, .node, title, MapWords.modeWord(n) + " · " + MapWords.stateWord(n.state), n.state)
            it.own = n.rate
            it.kids = s.nodes.filter { $0.parentId == n.id }.sorted { $0.startedAt < $1.startedAt }.map(node)
            return it
        }
        let top = s.nodes.filter { $0.parentId == nil || !ids.contains($0.parentId!) }
        func busiest(_ ns: [MapNode]) -> String {
            ns.contains { $0.state == "waiting" } ? "waiting" : ns.contains { $0.state == "running" } ? "running" : "idle"
        }
        func groups(on device: String) -> [Item] {
            var out: [Item] = s.groups.filter { $0.device == device }.compactMap { g in
                let mine = top.filter { $0.group == g.id }
                guard !mine.isEmpty else { return nil }
                let running = mine.filter { $0.state == "running" }.count
                let noun = g.kind == "chats" ? (mine.count == 1 ? "chat" : "chats") : (mine.count == 1 ? "agent" : "agents")
                let it = Item("g:" + g.id, .group, g.name.isEmpty ? "Chats" : g.name, "\(mine.count) \(noun)" + (running > 0 ? ", \(running) running" : ""), busiest(mine))
                it.kids = mine.sorted { $0.startedAt > $1.startedAt }.map(node)
                return it
            }
            // an older hub sends no groups: nodes hang off their device
            let known = Set(s.groups.map(\.id))
            out += top.filter { $0.device == device && !known.contains($0.group) }.sorted { $0.startedAt > $1.startedAt }.map(node)
            return out
        }
        let hubNodes = s.nodes.filter { $0.kind != "workflow" }
        let hub = Item("hub", .hub, s.hubName.isEmpty ? MapWords.name("local", s) : s.hubName, "", busiest(hubNodes))
        hub.kids = groups(on: "local")
        let remote = Array(Set(top.map(\.device)).subtracting(["local"])).sorted { MapWords.name($0, s) < MapWords.name($1, s) }
        for d in remote {
            let online = s.devices.first { $0.id == d }?.online
            let it = Item("d:" + d, .device, MapWords.name(d, s), online == false ? "offline" : "online", busiest(top.filter { $0.device == d }))
            it.kids = groups(on: d)
            hub.kids.append(it)
        }
        // split by size: each next subtree goes to the lighter side, right first
        var right: [Item] = [], left: [Item] = []
        for k in hub.kids {
            if oneSide || right.reduce(0, { $0 + $1.leaves }) <= left.reduce(0, { $0 + $1.leaves }) { right.append(k) } else { left.append(k) }
        }
        var out = [MapPlace(id: hub.id, kind: .hub, x: 0, y: 0, side: 0, parent: nil, leaf: hub.kids.isEmpty, title: hub.title, meta: hub.meta, state: hub.state, flow: hub.flow)]
        for (side, items) in [(1, right), (-1, left)] {
            var rowAt = 0.0
            var placed: [MapPlace] = []
            func place(_ it: Item, depth: Int, parent: String) -> Double {
                let y: Double
                if it.kids.isEmpty {
                    y = rowAt
                    rowAt += row
                } else {
                    let ys = it.kids.map { place($0, depth: depth + 1, parent: it.id) }
                    y = (ys.first! + ys.last!) / 2
                }
                placed.append(MapPlace(id: it.id, kind: it.kind, x: Double(side * depth) * column, y: y, side: side, parent: parent, leaf: it.kids.isEmpty, title: it.title, meta: it.meta, state: it.state, flow: it.flow))
                return y
            }
            for it in items { _ = place(it, depth: 1, parent: hub.id) }
            // centre the side on the hub
            let mid = (rowAt - row) / 2
            out += placed.map { var p = $0; p.y -= mid; return p }
        }
        return out
    }
}
