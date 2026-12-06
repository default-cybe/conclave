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

    /// A node's name on the map: up to 5 words that fit 30 characters, cut at a word.
    /// shortcut: the web's mapLabel also drops paths, ids and filler openers; port it if titles read badly.
    public static func label(_ title: String, fallback: String) -> String {
        var words: [Substring] = []
        for w in title.split(separator: " ").prefix(5) {
            if !words.isEmpty, (words + [w]).joined(separator: " ").count > 30 { break }
            words.append(w)
        }
        let t = words.joined(separator: " ")
        return t.isEmpty ? fallback : (t.count > 30 ? String(t.prefix(29)) + "…" : t)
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
        init(_ id: String, _ kind: MapPlace.Kind, _ title: String, _ meta: String, _ state: String) {
            self.id = id; self.kind = kind; self.title = title; self.meta = meta; self.state = state
        }
        var leaves: Int { kids.isEmpty ? 1 : kids.reduce(0) { $0 + $1.leaves } }
    }

    /// Where everything sits: the hub at (0, 0); its devices and projects split into a right and a
    /// left side by size; each subtree grows outward one column per level; every leaf has its own
    /// row and a parent sits at the middle of its children, so nothing overlaps.
    public static func places(_ s: MapSnapshot) -> [MapPlace] {
        let ids = Set(s.nodes.map(\.id))
        func node(_ n: MapNode) -> Item {
            let it = Item(n.id, .node, MapWords.label(n.title, fallback: MapWords.kindWord(n.kind)), MapWords.kindWord(n.kind) + " · " + MapWords.stateWord(n.state), n.state)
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
            if right.reduce(0, { $0 + $1.leaves }) <= left.reduce(0, { $0 + $1.leaves }) { right.append(k) } else { left.append(k) }
        }
        var out = [MapPlace(id: hub.id, kind: .hub, x: 0, y: 0, side: 0, parent: nil, leaf: hub.kids.isEmpty, title: hub.title, meta: hub.meta, state: hub.state)]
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
                placed.append(MapPlace(id: it.id, kind: it.kind, x: Double(side * depth) * column, y: y, side: side, parent: parent, leaf: it.kids.isEmpty, title: it.title, meta: it.meta, state: it.state))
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
