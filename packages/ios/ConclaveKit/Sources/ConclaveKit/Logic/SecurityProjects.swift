import Foundation

/// The pure parts of the Security project pages (web features/review/projects.ts): entry points merged
/// across chats, what needs work, the weaknesses found, and which copy of a project stands.
public enum SecurityProjects {
    // MARK: - Copies

    /// A read that began before a save answers with the old name, brief and inbox: the copy that changed last stands.
    public static func newer(_ read: SecurityProject, held: SecurityProject?) -> SecurityProject {
        guard let held, held.id == read.id, held.updatedAt > read.updatedAt else { return read }
        return held
    }

    /// The hub's answer for `id`, or nil when it is another project's. Rows of chats that are not its own are dropped.
    public static func own(_ d: SecurityProjectDetail, id: String, incognito: (String) -> Bool) -> SecurityProjectDetail? {
        guard d.project.id == id else { return nil }
        let chats = Set(d.sessions.map(\.id))
        var out = d
        out.findings = ReviewBoard.visible(d.findings.filter { chats.contains($0.sessionId) }, incognito: incognito)
        out.surface = d.surface.filter { chats.contains($0.sessionId) }
        out.sweeps = d.sweeps.filter { chats.contains($0.sessionId) }
        return out
    }

    private static func tilde(_ p: String) -> String {
        p.replacingOccurrences(of: #"^((/home|/Users|[A-Za-z]:/Users)/[^/]+|/root)(?=/|$)"#, with: "~", options: .regularExpression)
    }

    /// The same folder on the same device. A chat may hold ~/hunts/acme where the project holds the whole path.
    public static func samePlace(_ s: Session, _ p: SecurityProject) -> Bool {
        guard s.device == p.device, !s.cwd.isEmpty, !p.cwd.isEmpty else { return false }
        let x = FolderWords.trim(s.cwd.replacingOccurrences(of: "\\", with: "/")), y = FolderWords.trim(p.cwd.replacingOccurrences(of: "\\", with: "/"))
        return x == y || (x.hasPrefix("~") != y.hasPrefix("~") && tilde(x) == tilde(y))
    }

    // MARK: - Findings

    private static func rank(_ r: ReviewRow) -> Int { ["high", "medium", "low"].firstIndex(of: r.severity ?? "") ?? 3 }

    /// Groups of findings, worst first: a refuted or closed finding weighs less than any other, no finding least.
    private static func worse(_ a: [ReviewRow], _ b: [ReviewRow]) -> Bool? {
        let top = { (rows: [ReviewRow]) in rows.map { $0.state == .refuted || $0.status != .open ? 8 : rank($0) }.min() ?? 9 }
        let confirmed = { (rows: [ReviewRow]) in rows.count { $0.state == .confirmed } }
        if top(a) != top(b) { return top(a) < top(b) }
        if confirmed(a) != confirmed(b) { return confirmed(a) > confirmed(b) }
        return a.count == b.count ? nil : a.count > b.count
    }

    /// Open findings to work on, worst first. One recorded in two chats counts once, as its newest record has it.
    public static func needsWork(_ rows: [ReviewRow]) -> [ReviewRow] {
        var seen = Set<String>()
        return ReviewBoard.newest(rows).filter { seen.insert(ReviewBoard.matchKey($0)).inserted }
            .filter { $0.state != .refuted && $0.status == .open }
            .sorted { a, b in
                if rank(a) != rank(b) { return rank(a) < rank(b) }
                if (a.state == .confirmed) != (b.state == .confirmed) { return a.state == .confirmed }
                return a.createdAt > b.createdAt
            }
    }

    /// The recorded CWE, else one the title names.
    public static func weakness(_ r: ReviewRow) -> String? {
        r.cwe ?? r.title.range(of: #"\bCWE-\d{1,5}\b"#, options: [.regularExpression, .caseInsensitive]).map { r.title[$0].uppercased() }
    }

    public struct Weakness: Sendable, Hashable, Identifiable {
        /// Nil: the findings that name none.
        public var cwe: String?
        public var rows: [ReviewRow]
        public var id: String { cwe ?? "" }
    }

    /// The weaknesses found, worst first; the findings that name none come last. A refuted finding is no weakness.
    public static func weaknesses(_ rows: [ReviewRow]) -> [Weakness] {
        Dictionary(grouping: rows.filter { $0.state != .refuted }, by: weakness).map { Weakness(cwe: $0.key, rows: $0.value) }
            .sorted { a, b in
                if (a.cwe == nil) != (b.cwe == nil) { return b.cwe == nil }
                return worse(a.rows, b.rows) ?? (a.id < b.id)
            }
    }

    /// The retests of one finding or bug, newest first.
    public static func retests(_ list: [SecurityRetest]?, of id: String) -> [SecurityRetest] {
        (list ?? []).filter { $0.subject == id }.sorted { $0.at > $1.at }
    }

    // MARK: - Entry points

    public struct Endpoint: Sendable, Hashable, Identifiable {
        public var id: String
        public var entry: String
        /// Where it is handled, as each chat wrote it.
        public var places: [String] = []
        public var rows: [ReviewRow] = []
        /// The newest test per weakness and role, worst result first.
        public var tests: [SecurityTest] = []

        /// "GET" and "/users/{id}"; no method when the entry names none.
        public var parts: (method: String, path: String) {
            let words = entry.split(maxSplits: 1, whereSeparator: \.isWhitespace)
            guard words.count == 2, words[0].allSatisfy({ $0.isASCII && $0.isUppercase }) else { return ("", entry) }
            return (String(words[0]), words[1].trimmingCharacters(in: .whitespaces))
        }
    }

    private static let methods: Set<String> = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE", "CONNECT"]
    private static let param = #"^(\d+|[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}|:[\w-]+|\[[\w-]+\]|\{[\w-]+\}|<[\w:-]+>)$"#

    /// One key for a method and path, whatever its parameters are called (web graphModel.ts placeKey).
    public static func placeKey(_ location: String) -> String {
        let text = ReviewImports.clean(location, .max)
        var method = "", path = Substring(text)
        let words = text.split(separator: " ", maxSplits: 1)
        let url = { (s: Substring) in s.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil }
        if words.count == 2, methods.contains(words[0].uppercased()), words[1].hasPrefix("/") || url(words[1]) {
            method = words[0].uppercased()
            path = words[1]
        }
        // a file or free text is its own place, without its line
        guard !method.isEmpty || url(path) else { return "\u{1F}" + ReviewBoard.resource(text) }
        let route = path.prefix { $0 != "?" && $0 != "#" }.replacingOccurrences(of: "^https?://([^/]*@)?", with: "", options: [.regularExpression, .caseInsensitive])
        let steps = route.split(separator: "/").map { $0.range(of: param, options: .regularExpression) != nil ? "{id}" : String($0) }
        return method + "\u{1F}" + (route.hasPrefix("/") ? "/" : "") + steps.joined(separator: "/")
    }

    /// Every mapped or tested entry point once: the same method and path in two chats is one row.
    public static func endpoints(_ surface: [SecuritySurface], _ rows: [ReviewRow], _ tests: [SecurityTest]) -> [Endpoint] {
        var by: [String: Endpoint] = [:]
        for e in surface.flatMap(\.entries) {
            let key = placeKey(e.entry)
            var at = by[key] ?? Endpoint(id: key, entry: e.entry)
            if !e.place.isEmpty, !at.places.contains(e.place) { at.places.append(e.place) }
            by[key] = at
        }
        for t in tests.sorted(by: { $0.at > $1.at }) {
            let key = placeKey(t.entry)
            var at = by[key] ?? Endpoint(id: key, entry: t.entry)
            if !at.tests.contains(where: { $0.id == t.id }) { at.tests.append(t) }
            by[key] = at
        }
        for r in rows { by[placeKey(r.entry.flatMap { $0.isEmpty ? nil : $0 } ?? r.location)]?.rows.append(r) }
        let order = { (t: SecurityTest) in SecurityTest.Result.allCases.firstIndex(of: t.result) ?? 0 }
        return by.values.map { e in
            var e = e
            e.tests.sort { order($0) != order($1) ? order($0) < order($1) : $0.id < $1.id }
            return e
        }.sorted { a, b in worse(a.rows, b.rows) ?? ((a.parts.path, a.entry) < (b.parts.path, b.entry)) }
    }

    /// "1 vulnerable, 2 clean", or "not tested".
    public static func coverage(_ tests: [SecurityTest]) -> String {
        if tests.isEmpty { return "not tested" }
        return SecurityTest.Result.allCases.compactMap { r in
            let n = tests.count { $0.result == r }
            return n > 0 ? "\(n) \(r.rawValue)" : nil
        }.joined(separator: ", ")
    }

    // MARK: - Words

    /// The scope in one line; `warn` when hunts cannot rely on it. `today` is YYYY-MM-DD.
    public static func scopeWords(_ s: SecurityScope, device: String, today: String) -> (text: String, warn: Bool) {
        let until = s.expires.map { String($0.prefix(10)) }
        switch s.state {
        case .offline: return ("\(device) is offline, so its scope.yaml cannot be read now. Everything else is from the hub.", true)
        case .none: return ("No scope.yaml in this folder, so every host is asked about before any call.", true)
        case .bad: return ("scope.yaml cannot be used: \(s.why.isEmpty ? "it could not be read" : s.why)", true)
        case .ok:
            if let until, until < today { return ("The scope expired on \(until).", true) }
            if s.inScope.isEmpty { return ("No host is in scope, so every one is asked about before any call.", false) }
            let more = s.inScope.count - 3
            return ("In scope: " + s.inScope.prefix(3).joined(separator: ", ") + (more > 0 ? " and \(more) more" : "") + (until.map { ", until \($0)" } ?? ""), false)
        }
    }

    /// Hosts as typed, one per line or with commas, each once.
    public static func hosts(_ text: String) -> [String] {
        var seen = Set<String>()
        return text.components(separatedBy: CharacterSet(charactersIn: ",\n")).map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// What is wrong with the headers typed, nil when nothing is. Checked before they are sent, so a value
    /// pasted into the name never leaves the form, nor comes back in the hub's answer.
    public static func headerProblem(_ headers: [(name: String, value: String)]) -> String? {
        if headers.contains(where: { $0.name.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) == nil }) {
            return "A header name has letters, digits and dashes only. The value goes in the second field."
        }
        if headers.contains(where: { $0.value.isEmpty }) { return "Give every header a value, or take it off the list." }
        if Set(headers.map { $0.name.lowercased() }).count < headers.count { return "Each header can be there once." }
        return nil
    }
}
