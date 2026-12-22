import Foundation

/// The Security desk's views across sessions (web features/review/hubRows.ts and graphModel.ts):
/// filters, assets by documented location, the comparison of two sessions of one project, and the
/// evidence map. Built from the hub's finding rows only: nothing is scanned, probed or inferred.
public enum ReviewBoard {
    public static let states: [ReviewState] = [.confirmed, .partial, .refuted]
    /// Pages read for one session (100 each); past it the session reads as partial.
    public static let sessionPages = 20

    public static func projectName(_ cwd: String) -> String {
        cwd.split(separator: "/").last.map(String.init) ?? (cwd.isEmpty ? "No folder" : cwd)
    }

    /// The rows the owner may see: an incognito session's never, even if a hub sent them.
    public static func visible(_ rows: [ReviewRow], incognito: (String) -> Bool) -> [ReviewRow] {
        rows.filter { !incognito($0.sessionId) }
    }

    /// Newest first; ties keep their order.
    public static func newest(_ rows: [ReviewRow]) -> [ReviewRow] {
        rows.enumerated().sorted { $0.element.createdAt != $1.element.createdAt ? $0.element.createdAt > $1.element.createdAt : $0.offset < $1.offset }.map(\.element)
    }

    public struct Project: Sendable, Hashable, Identifiable {
        public var key: String
        public var device: String
        public var cwd: String
        public var count: Int
        public var id: String { key }
        public var name: String { ReviewBoard.projectName(cwd) }
    }

    /// Projects in the rows, most findings first.
    public static func projects(_ rows: [ReviewRow]) -> [Project] {
        var order: [String] = []
        var m: [String: Project] = [:]
        for r in rows {
            if m[r.projectKey] == nil { order.append(r.projectKey); m[r.projectKey] = Project(key: r.projectKey, device: r.device, cwd: r.cwd, count: 0) }
            m[r.projectKey]!.count += 1
        }
        return order.compactMap { m[$0] }.sorted { $0.count != $1.count ? $0.count > $1.count : $0.name.localizedCompare($1.name) == .orderedAscending }
    }

    public struct SessionInfo: Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var device: String
        public var cwd: String
        public var at: Int64
        public var count: Int
        public var projectKey: String { device + "\u{1F}" + cwd }
    }

    /// Sessions in the rows, newest first, plus listed Security sessions with no row loaded yet.
    public static func sessions(_ rows: [ReviewRow], extra: [Session] = []) -> [SessionInfo] {
        var m: [String: SessionInfo] = [:]
        for r in rows {
            var s = m[r.sessionId] ?? SessionInfo(id: r.sessionId, title: r.sessionTitle, device: r.device, cwd: r.cwd, at: 0, count: 0)
            s.count += 1
            s.at = max(s.at, r.createdAt)
            m[r.sessionId] = s
        }
        for s in extra where m[s.id] == nil {
            m[s.id] = SessionInfo(id: s.id, title: s.title, device: s.device, cwd: s.cwd, at: s.createdAt, count: 0)
        }
        return m.values.sorted { $0.at != $1.at ? $0.at > $1.at : $0.id < $1.id }
    }

    public struct Filter: Sendable, Hashable {
        public var project = "all"
        public var session = "all"
        public var state: ReviewState?
        public var query = ""
        public init() {}
    }

    /// Every word must appear in the title, place, summary, note, fix or session title.
    public static func pick(_ rows: [ReviewRow], _ f: Filter) -> [ReviewRow] {
        let words = ReviewImports.trim(f.query).lowercased().split(whereSeparator: { $0.isWhitespace })
        return rows.filter { r in
            if f.project != "all", r.projectKey != f.project { return false }
            if f.session != "all", r.sessionId != f.session { return false }
            if let s = f.state, r.state != s { return false }
            if words.isEmpty { return true }
            let text = [r.title, r.location, r.summary, r.note, r.fix, r.sessionTitle].joined(separator: "\n").lowercased()
            return words.allSatisfy { text.contains($0) }
        }
    }

    public static func counts(_ rows: [ReviewRow]) -> [ReviewState: Int] {
        var c: [ReviewState: Int] = [.confirmed: 0, .partial: 0, .refuted: 0]
        for r in rows { c[r.state, default: 0] += 1 }
        return c
    }

    // MARK: - Assets

    /// The resource a documented location names: a file without line and column, a URL without its
    /// fragment, a route as written. Empty: unknown.
    public static func resource(_ location: String) -> String {
        let l = ReviewImports.trim(location).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        if l.isEmpty { return "" }
        if let r = l.range(of: "://"), isScheme(l[..<r.lowerBound]) {
            return l.firstIndex(of: "#").map { String(l[..<$0]) } ?? l
        }
        return stripLine(stripGithubLine(l))
    }

    static func isScheme(_ s: Substring) -> Bool {
        guard let f = s.first, f.isASCII, f.isLetter else { return false }
        return s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "+.-".contains($0)) }
    }

    static func digits(_ s: Substring) -> Bool { !s.isEmpty && s.allSatisfy { $0.isASCII && $0.isNumber } }

    /// "#L12" or "#L12-L20" / "#L12-20" at the end.
    static func stripGithubLine(_ l: String) -> String {
        guard let h = l.lastIndex(of: "#") else { return l }
        let tail = l[l.index(after: h)...]
        guard tail.first == "L" || tail.first == "l" else { return l }
        let parts = tail.dropFirst().split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
        guard digits(parts[0]) else { return l }
        if parts.count == 2 {
            let end = parts[1].first == "L" || parts[1].first == "l" ? parts[1].dropFirst() : parts[1]
            guard digits(end) else { return l }
        }
        return String(l[..<h])
    }

    /// ":12", ":12:4", ":12-20" or ":12:4-20" at the end.
    static func stripLine(_ l: String) -> String {
        var s = Substring(l)
        if let dash = s.lastIndex(of: "-"), digits(s[s.index(after: dash)...]) {
            let before = s[..<dash]
            if let c = before.lastIndex(of: ":"), digits(before[before.index(after: c)...]) { s = before }
        }
        guard let c = s.lastIndex(of: ":"), digits(s[s.index(after: c)...]) else { return String(s) }
        var head = s[..<c]
        if let c2 = head.lastIndex(of: ":"), digits(head[head.index(after: c2)...]) { head = head[..<c2] }
        return String(head)
    }

    public struct Asset: Sendable, Hashable, Identifiable {
        public var key: String
        public var resource: String
        public var rows: [ReviewRow]
        public var counts: [ReviewState: Int]
        public var sessions: Int
        public var id: String { key }
    }

    public struct AssetGroup: Sendable, Hashable, Identifiable {
        public var project: Project
        public var assets: [Asset]
        /// Rows with no documented location: kept apart, never merged into one "unknown" asset.
        public var unknown: [ReviewRow]
        public var id: String { project.key }
    }

    public static func assetGroups(_ rows: [ReviewRow]) -> [AssetGroup] {
        projects(rows).map { p in
            var order: [String] = []
            var by: [String: [ReviewRow]] = [:]
            var unknown: [ReviewRow] = []
            for r in rows where r.projectKey == p.key {
                let res = resource(r.location)
                if res.isEmpty { unknown.append(r); continue }
                if by[res] == nil { order.append(res) }
                by[res, default: []].append(r)
            }
            let assets = order.map { res in
                let list = by[res]!
                return Asset(key: p.key + "\u{1F}" + res, resource: res, rows: newest(list), counts: counts(list), sessions: Set(list.map(\.sessionId)).count)
            }.sorted { a, b in
                let ca = a.counts[.confirmed] ?? 0, cb = b.counts[.confirmed] ?? 0
                if ca != cb { return ca > cb }
                if a.rows.count != b.rows.count { return a.rows.count > b.rows.count }
                return a.resource < b.resource
            }
            return AssetGroup(project: p, assets: assets, unknown: newest(unknown))
        }
    }

    // MARK: - Compare

    /// Rows match on the title (case and spacing aside) and the exact documented location.
    public static func matchKey(_ r: ReviewRow) -> String {
        let fold = { (s: String) in ReviewImports.trim(s).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ") }
        return fold(r.title).lowercased() + "\u{1F}" + fold(r.location)
    }

    public struct Match: Sendable, Hashable, Identifiable {
        public var key: String
        public var title: String
        public var location: String
        /// Rows in the earlier session; more than one: recorded more than once.
        public var a: [ReviewRow]
        public var b: [ReviewRow]
        public var id: String { key }
        /// The newest state on each side.
        public var from: ReviewState? { a.first?.state }
        public var to: ReviewState? { b.first?.state }
        public var moved: Bool { from != nil && to != nil && from != to }
    }

    public struct Comparison: Sendable, Hashable {
        public var both: [Match]
        /// Recorded in the later session only.
        public var added: [Match]
        /// Recorded in the earlier session only. Not seen is not fixed.
        public var notSeen: [Match]
        /// A side was not read whole: new and not seen may be wrong.
        public var partial: Bool
    }

    public static func compare(_ a: [ReviewRow], _ b: [ReviewRow], completeA: Bool, completeB: Bool) -> Comparison {
        var order: [String] = []
        var m: [String: Match] = [:]
        func add(_ r: ReviewRow, _ later: Bool) {
            let k = matchKey(r)
            if m[k] == nil { order.append(k); m[k] = Match(key: k, title: r.title, location: r.location, a: [], b: []) }
            if later { m[k]!.b.append(r) } else { m[k]!.a.append(r) }
        }
        a.forEach { add($0, false) }
        b.forEach { add($0, true) }
        let all = order.map { k in var x = m[k]!; x.a = newest(x.a); x.b = newest(x.b); return x }
        let sort = { (l: [Match]) in l.sorted { $0.title.lowercased() < $1.title.lowercased() } }
        return Comparison(both: sort(all.filter { !$0.a.isEmpty && !$0.b.isEmpty }), added: sort(all.filter { $0.a.isEmpty }),
                          notSeen: sort(all.filter { $0.b.isEmpty }), partial: !completeA || !completeB)
    }

    // MARK: - Notes on the hub

    /// What is typed in a row's fields, the revision it was typed over, and the saved text it started from.
    public struct Draft: Sendable, Hashable {
        public var note: String
        public var fix: String
        public var rev: Int
        public var fromNote: String
        public var fromFix: String
        public init(_ r: ReviewRow) {
            note = r.note
            fix = r.fix
            rev = r.revision
            fromNote = r.note
            fromFix = r.fix
        }
        public var dirty: Bool { note != fromNote || fix != fromFix }
        /// Saved elsewhere since this was typed: a newer revision while something is typed.
        public func conflict(_ live: ReviewRow) -> Bool { live.revision > rev && dirty }
        /// Keep what is typed, now over the latest revision.
        public func rebased(_ live: ReviewRow) -> Draft {
            var d = Draft(live)
            d.note = note
            d.fix = fix
            return d
        }
    }

    /// A row into the cache: never back to an older revision.
    public static func merge(_ old: ReviewRow?, _ new: ReviewRow) -> ReviewRow {
        guard let old, old.revision > new.revision else { return new }
        return old
    }

    // MARK: - Evidence map

    public enum NodeKind: Int, Sendable, Hashable { case project, asset, finding, fix }

    public struct Node: Sendable, Hashable, Identifiable {
        public var id: String
        public var kind: NodeKind
        public var label: String
        public var sub: String
        public var rows: [ReviewRow]
        public var x: Double
        public var y: Double
        public var collapsed = false
    }

    public struct Edge: Sendable, Hashable, Identifiable {
        public var from: String
        public var to: String
        public var id: String { from + ">" + to }
    }

    public struct Graph: Sendable, Hashable {
        public var nodes: [Node]
        public var edges: [Edge]
        public var width: Double
        public var height: Double
        public var drawn: Int
        public var omitted: Int
    }

    public static let nodeW = 232.0
    public static let nodeH = 56.0
    static let row = nodeH + 12
    static let groupGap = 28.0
    static let col = nodeW + 64
    public static let drawLimit = 150
    public static let collapseAt = 60

    /// Untrusted text as one plain line: no controls or direction overrides, bounded.
    public static func clean(_ s: String, _ max: Int = 500) -> String { ReviewImports.clean(s, max) }

    /// Node ids from tuples, so no text can collide with a separator or another kind.
    static func nid(_ kind: String, _ parts: String...) -> String {
        let data = (try? JSONEncoder().encode(parts)) ?? Data()
        return kind + ":" + String(decoding: data, as: UTF8.self)
    }

    /// The project a row was recorded in: device and folder exactly; without both, its own session stands alone.
    static func projectNode(_ r: ReviewRow) -> (id: String, label: String, sub: String) {
        let device = clean(r.device, 200), cwd = clean(r.cwd, 300)
        if !device.isEmpty, !cwd.isEmpty { return (nid("project", device, cwd), projectName(cwd), "\(device), \(cwd)") }
        let title = clean(r.sessionTitle, 120)
        return (nid("project", "", "", clean(r.sessionId, 200)), title.isEmpty ? "Untitled session" : title,
                device.isEmpty ? "No device or folder recorded" : "\(device), no folder recorded")
    }

    /// Fix text more than one row records word for word (spacing aside). One row's fix is not a node.
    public static func sharedFixes(_ rows: [ReviewRow]) -> [String: [ReviewRow]] {
        var by: [String: [ReviewRow]] = [:]
        for r in rows { let f = clean(r.fix); if !f.isEmpty { by[f, default: []].append(r) } }
        return by.filter { $0.value.count >= 2 }
    }

    /// Projects in column 1, recorded locations in 2, findings in 3, shared remediation in 4. Only
    /// recorded links: a finding to its project, its location and a fix another row records too.
    public static func graph(_ rows: [ReviewRow], collapsed: Set<String>, limit: Int = drawLimit) -> Graph {
        var nodes: [Node] = [], edges: [Edge] = []
        let shared = sharedFixes(rows)
        var fixOf: [Int: String] = [:]
        for (i, r) in rows.enumerated() { let f = clean(r.fix); if shared[f] != nil { fixOf[i] = f } }
        var fixYs: [String: [Double]] = [:], fixFindings: [String: [String]] = [:], fixOrder: [String] = []
        // finding ids: session and id, with a count when the same pair repeats
        var seen: [String: Int] = [:]
        let ids = rows.map { r -> String in
            let base = nid("finding", clean(r.sessionId, 200), clean(r.id, 200))
            let n = seen[base, default: 0]
            seen[base] = n + 1
            return n > 0 ? "\(base)#\(n)" : base
        }
        // projects in order of their newest row, locations likewise
        let order = rows.indices.sorted { rows[$0].createdAt != rows[$1].createdAt ? rows[$0].createdAt > rows[$1].createdAt : $0 < $1 }
        var pOrder: [String] = []
        var pInfo: [String: (label: String, sub: String)] = [:]
        var aOrder: [String: [String]] = [:]
        var aItems: [String: [Int]] = [:]
        var aLabel: [String: String] = [:]
        for i in order {
            let p = projectNode(rows[i])
            if pInfo[p.id] == nil { pOrder.append(p.id); pInfo[p.id] = (p.label, p.sub) }
            let loc = clean(rows[i].location, 300)
            // no location: the finding hangs off its project, never off a shared "unknown"
            let a = loc.isEmpty ? p.id + "|none" : nid("asset", p.id, loc)
            if aItems[a] == nil { aOrder[p.id, default: []].append(a); aLabel[a] = loc }
            aItems[a, default: []].append(i)
        }
        var y = 0.0, drawn = 0, omitted = 0
        for pid in pOrder {
            let all = (aOrder[pid] ?? []).flatMap { aItems[$0]! }.map { rows[$0] }
            let top = y
            var node = Node(id: pid, kind: .project, label: pInfo[pid]!.label, sub: pInfo[pid]!.sub, rows: all, x: 0, y: 0)
            if collapsed.contains(pid) {
                node.collapsed = true
                node.y = y
                nodes.append(node)
                y += row + groupGap
                continue
            }
            let at = nodes.count
            nodes.append(node)
            for a in aOrder[pid] ?? [] {
                let items = Array(aItems[a]!.prefix(max(0, limit - drawn)))
                omitted += aItems[a]!.count - items.count
                if items.isEmpty { continue }
                let aTop = y
                let label = aLabel[a] ?? ""
                for i in items {
                    let r = rows[i]
                    let title = clean(r.title, 200), loc = clean(r.location, 120)
                    nodes.append(Node(id: ids[i], kind: .finding, label: title.isEmpty ? "Untitled finding" : title,
                                      sub: "\(r.state.rawValue), \(loc.isEmpty ? "no location recorded" : loc)", rows: [r], x: col * 2, y: y))
                    edges.append(Edge(from: label.isEmpty ? pid : a, to: ids[i]))
                    if let f = fixOf[i] {
                        if fixYs[f] == nil { fixOrder.append(f) }
                        fixYs[f, default: []].append(y)
                        fixFindings[f, default: []].append(ids[i])
                    }
                    y += row
                    drawn += 1
                }
                if !label.isEmpty {
                    let n = aItems[a]!.count
                    nodes.append(Node(id: a, kind: .asset, label: label, sub: "\(n) \(n == 1 ? "finding" : "findings") recorded here",
                                      rows: aItems[a]!.map { rows[$0] }, x: col, y: (aTop + y - row) / 2))
                    edges.append(Edge(from: pid, to: a))
                }
            }
            nodes[at].y = y > top ? (top + y - row) / 2 : top
            if y == top { y += row }
            y += groupGap
        }
        // fixes: at the middle of their findings, pushed down past the one above
        var floor = -Double.infinity
        let fixes = fixOrder.map { f in (f, fixYs[f]!.reduce(0, +) / Double(fixYs[f]!.count)) }.sorted { $0.1 < $1.1 }
        for (text, want) in fixes {
            let at = max(want, floor)
            floor = at + row
            let id = nid("fix", text)
            let rs = shared[text]!
            nodes.append(Node(id: id, kind: .fix, label: text, sub: "Recorded on \(rs.count) findings", rows: newest(rs), x: col * 3, y: at))
            for fid in fixFindings[text]! { edges.append(Edge(from: fid, to: id)) }
        }
        let cols = Double((nodes.map(\.kind.rawValue).max() ?? 0) + 1)
        return Graph(nodes: nodes, edges: edges, width: col * (cols - 1) + nodeW, height: nodes.map { $0.y + nodeH }.max() ?? 0, drawn: drawn, omitted: omitted)
    }

    /// A node and the nodes one wire away: what a pick lights up.
    public static func neighbours(_ g: Graph, _ id: String?) -> Set<String> {
        guard let id else { return [] }
        var out: Set<String> = [id]
        for e in g.edges {
            if e.from == id { out.insert(e.to) }
            if e.to == id { out.insert(e.from) }
        }
        return out
    }

    /// "2 confirmed, 1 partial": states with none left out.
    public static func stateWords(_ rows: [ReviewRow]) -> String {
        let c = counts(rows)
        return states.compactMap { s in c[s].flatMap { $0 > 0 ? "\($0) \(s.rawValue)" : nil } }.joined(separator: ", ")
    }
}
