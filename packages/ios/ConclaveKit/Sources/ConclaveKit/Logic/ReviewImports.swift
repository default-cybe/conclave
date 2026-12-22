import Foundation

/// Read-only parsers for existing SARIF 2.1.0, garak eval JSONL and KTAP reports (web
/// features/review/imports.ts). Text only: nothing is fetched, run or rendered as HTML, and no
/// result is marked confirmed. Any malformed part rejects the whole report; only results past
/// `Limits.items` are omitted (and counted). A file read here never leaves the device.
public struct ReviewReport: Sendable, Hashable {
    public enum Format: String, Sendable, Hashable { case sarif = "SARIF", garak, ktap = "KTAP" }
    public enum State: String, Sendable, Hashable { case review, passed, unscored }

    public struct Item: Sendable, Hashable {
        public var title: String
        public var detail: String
        public var state: State
        public var location: String?
        public var severity: String?

        public init(title: String, detail: String, state: State, location: String? = nil, severity: String? = nil) {
            self.title = title
            self.detail = detail
            self.state = state
            self.location = location
            self.severity = severity
        }
    }

    public struct Totals: Sendable, Hashable {
        public var passed = 0
        public var failed = 0
        public var unscored = 0
        public init(passed: Int = 0, failed: Int = 0, unscored: Int = 0) {
            self.passed = passed
            self.failed = failed
            self.unscored = unscored
        }
    }

    public var format: Format
    public var items: [Item]
    public var omitted: Int
    public var totals: Totals?
}

public struct ReviewImportError: Error, LocalizedError, Sendable, Equatable {
    public let message: String
    public init(message: String) { self.message = message }
    public var errorDescription: String? { message }
}

public enum ReviewImports {
    public enum Limits {
        public static let bytes = 2 * 1024 * 1024
        public static let lines = 50_000
        public static let lineChars = 256 * 1024
        public static let items = 1_000
        public static let sarifRuns = 100
        public static let sarifResults = 50_000
        public static let ktapDepth = 16
        public static let count = 1_000_000_000
        public static let title = 200
        public static let detail = 2_000
        public static let location = 500
    }

    typealias Item = ReviewReport.Item
    typealias State = ReviewReport.State
    typealias Obj = [String: JSONValue]

    /// A local file's bytes: refused over 2 MiB before any decoding, then read as UTF-8 text.
    public static func parse(data: Data) throws -> ReviewReport {
        if data.count > Limits.bytes { throw err("Report is larger than 2 MiB") }
        return try parse(String(decoding: data, as: UTF8.self))
    }

    public static func parse(_ text: String) throws -> ReviewReport {
        if text.utf16.count > Limits.bytes || text.utf8.count > Limits.bytes { throw err("Report is larger than 2 MiB") }
        var body = text
        if body.unicodeScalars.first == "\u{FEFF}" { body = String(body.unicodeScalars.dropFirst()) }
        let first = trimStart(body)
        let head = firstLine(first)
        if ["KTAP version 1", "TAP version 13", "TAP version 14"].contains(trimEnd(head)) { return try parseKtap(first) }
        if first.unicodeScalars.first == "{" {
            // as imports.ts: line 1 must be JSON on its own, so pretty-printed SARIF is refused there too
            if case .object(let o) = try json(head, "line 1"), o["entry_type"] != nil { return try parseGarak(body) }
            return try parseSarif(body)
        }
        throw err("Unrecognized report: expected SARIF 2.1.0 JSON, garak JSONL or KTAP text")
    }

    // MARK: - Helpers

    /// JS `\s`: WhiteSpace and LineTerminator.
    static func isSpace(_ c: Unicode.Scalar) -> Bool {
        switch c.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        default: false
        }
    }

    static func trimStart(_ s: String) -> String { String(String.UnicodeScalarView(s.unicodeScalars.drop(while: isSpace))) }

    static func trimEnd(_ s: String) -> String {
        var v = Array(s.unicodeScalars)
        while let last = v.last, isSpace(last) { v.removeLast() }
        return String(String.UnicodeScalarView(v))
    }

    public static func trim(_ s: String) -> String { trimEnd(trimStart(s)) }

    static func firstLine(_ s: String) -> String {
        String(String.UnicodeScalarView(s.unicodeScalars.prefix { $0 != "\n" }))
    }

    private static func isHidden(_ c: Unicode.Scalar) -> Bool {
        switch c.value {
        case 0x00...0x08, 0x0B...0x1F, 0x7F...0x9F, 0x200E, 0x200F, 0x202A...0x202E, 0x2066...0x2069: true
        default: false
        }
    }

    /// Drops control and bidi-override characters, folds whitespace on one line, then caps the length
    /// in UTF-16 units with "…", never cutting a surrogate pair.
    public static func clean(_ s: String, _ max: Int, oneLine: Bool = true) -> String {
        var out: [Unicode.Scalar] = []
        var inSpace = false
        for c in s.unicodeScalars where !isHidden(c) {
            if oneLine, isSpace(c) {
                if !inSpace { out.append(" ") }
                inSpace = true
            } else {
                out.append(c)
                inSpace = false
            }
        }
        let t = trim(String(String.UnicodeScalarView(out)))
        if t.utf16.count <= max { return t }
        var kept = String.UnicodeScalarView()
        var units = 0
        for c in t.unicodeScalars {
            let n = c.value > 0xFFFF ? 2 : 1
            if units + n > max - 1 { break }
            kept.append(c)
            units += n
        }
        return String(kept) + "…"
    }

    static func json(_ text: String, _ at: String) throws -> JSONValue {
        guard let v = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) else { throw err("\(at): invalid JSON") }
        return v
    }

    static func err(_ m: String) -> ReviewImportError { ReviewImportError(message: m) }

    /// Splits on "\n" (a "\r" before it goes), refusing too many or too long lines.
    static func lines(_ text: String, _ format: String) throws -> [String] {
        var out: [String] = []
        var cur = String.UnicodeScalarView()
        func push() throws {
            out.append(String(cur))
            cur = String.UnicodeScalarView()
            if out.count > Limits.lines { throw err("\(format): more than \(Limits.lines) lines") }
        }
        for c in text.unicodeScalars {
            if c == "\n" { try push() } else { cur.append(c) }
        }
        try push()
        return try out.enumerated().map { i, line in
            if line.utf16.count > Limits.lineChars { throw err("\(format) line \(i + 1): longer than \(Limits.lineChars) characters") }
            return line.hasSuffix("\r") ? String(String.UnicodeScalarView(line.unicodeScalars.dropLast())) : line
        }
    }

    /// Keeps the first `Limits.items` items, counts the rest as omitted, and counts every state.
    struct Collector {
        var items: [Item] = []
        var totals = ReviewReport.Totals()
        var omitted = 0
        mutating func add(_ state: State, _ make: () -> Item) {
            switch state {
            case .review: totals.failed += 1
            case .passed: totals.passed += 1
            case .unscored: totals.unscored += 1
            }
            if items.count < Limits.items { items.append(make()) } else { omitted += 1 }
        }
        func done(_ f: ReviewReport.Format) -> ReviewReport { ReviewReport(format: f, items: items, omitted: omitted, totals: totals) }
    }

    static func safeInt(_ v: JSONValue?) -> Int? {
        guard case .number(let d)? = v, d.isFinite, d.rounded() == d, abs(d) <= 9_007_199_254_740_991 else { return nil }
        return Int(d)
    }

    // MARK: - garak (NVIDIA/garak a1288e2 evaluators/base.py:213-223). Only eval aggregates are kept.

    static func garakName(_ s: String) -> Bool {
        let u = Array(s.unicodeScalars)
        guard (1...120).contains(u.count) else { return false }
        func word(_ c: Unicode.Scalar) -> Bool { c.isASCII && (CharacterSet.alphanumerics.contains(c) || c == "_") }
        return word(u[0]) && u.dropFirst().allSatisfy { word($0) || $0 == "." || $0 == ":" || $0 == "-" }
    }

    static func parseGarak(_ text: String) throws -> ReviewReport {
        var out = Collector()
        var totals = ReviewReport.Totals()
        var evals = 0
        for (i, line) in try lines(text, "garak").enumerated() {
            if trim(line).isEmpty { continue }
            let at = "garak line \(i + 1)"
            guard case .object(let e) = try json(line, at), case .string(let type)? = e["entry_type"] else { throw err("\(at): missing entry_type") }
            if type != "eval" { continue } // attempts, prompts and outputs are never read further
            guard case .string(let probe)? = e["probe"], garakName(probe) else { throw err("\(at): invalid probe name") }
            guard case .string(let detector)? = e["detector"], garakName(detector) else { throw err("\(at): invalid detector name") }
            let n = try ["passed", "fails", "nones", "total_evaluated", "total_processed"].map { k in
                guard let v = safeInt(e[k]), v >= 0, v <= Limits.count else { throw err("\(at): \(k) must be a whole number from 0 to \(Limits.count)") }
                return v
            }
            let (passed, fails, nones, evaluated, processed) = (n[0], n[1], n[2], n[3], n[4])
            if passed + fails != evaluated { throw err("\(at): passed + fails does not equal total_evaluated") }
            if evaluated + nones != processed { throw err("\(at): total_evaluated + nones does not equal total_processed") }
            evals += 1
            totals.passed += passed
            totals.failed += fails
            totals.unscored += nones
            let state: State = fails > 0 ? .review : nones > 0 || evaluated == 0 ? .unscored : .passed
            out.add(state) {
                Item(title: "\(probe) · \(detector)",
                     detail: "\(passed) passed · \(fails) failed · \(nones) not scored (\(evaluated) of \(processed) scored). Detector counts, not confirmed issues.",
                     state: state)
            }
        }
        if evals == 0 { throw err("garak: no eval entries found") }
        // garak totals sum detector evaluations, not items.
        var r = out.done(.garak)
        r.totals = totals
        return r
    }

    // MARK: - SARIF 2.1.0: runs[].results[] as plain text. message.markdown and external files are ignored.

    static let kinds: Set<String> = ["pass", "open", "informational", "notApplicable", "review", "fail"]
    static let levels: Set<String> = ["none", "note", "warning", "error"]

    /// Absent reads empty; present and not an array (null too) is refused, as imports.ts optArray.
    static func optArray(_ v: JSONValue?, _ at: String) throws -> [JSONValue] {
        guard let v else { return [] }
        guard case .array(let a) = v else { throw err("\(at) must be an array") }
        return a
    }

    static func optString(_ v: JSONValue?, _ at: String) throws -> String? {
        guard let v else { return nil }
        guard case .string(let s) = v else { throw err("\(at) must be a string") }
        return s
    }

    static func optIndex(_ v: JSONValue?, _ at: String) throws -> Int? {
        guard let v else { return nil }
        guard let n = safeInt(v), n >= 0 else { throw err("\(at) must be a whole number of 0 or more") }
        return n
    }

    /// `a ?? b` in JS: null counts as missing.
    static func present(_ v: JSONValue?) -> JSONValue? { v == .null ? nil : v }

    static func parseSarif(_ text: String) throws -> ReviewReport {
        guard case .object(let log) = try json(text, "SARIF"), log["version"] == .string("2.1.0"), case .array(let runs)? = log["runs"] else {
            throw err("SARIF: expected version \"2.1.0\" with a runs array")
        }
        if runs.count > Limits.sarifRuns { throw err("SARIF: more than \(Limits.sarifRuns) runs") }
        var out = Collector()
        var seen = 0
        for (r, run) in runs.enumerated() {
            let at = "SARIF run \(r + 1)"
            guard case .object(let runObj) = run, case .object(let tool)? = runObj["tool"], case .object(let driver)? = tool["driver"],
                  case .string(let driverName)? = driver["name"] else { throw err("\(at): missing tool.driver.name") }
            if runObj["externalPropertyFileReferences"] != nil { throw err("\(at): external property files are not supported") }
            let rules = try optArray(driver["rules"], "\(at): tool.driver.rules")
            let artifacts = try optArray(runObj["artifacts"], "\(at): artifacts")
            var byId: [String: Obj] = [:]
            for rule in rules { if case .object(let o) = rule, case .string(let id)? = o["id"], byId[id] == nil { byId[id] = o } }
            guard let resultsValue = present(runObj["results"]) else { continue } // the tool did not report results
            guard case .array(let results) = resultsValue else { throw err("\(at): results must be an array") }
            for (i, res) in results.enumerated() {
                seen += 1
                if seen > Limits.sarifResults { throw err("SARIF: more than \(Limits.sarifResults) results") }
                let wh = "\(at) result \(i + 1)"
                guard case .object(let o) = res else { throw err("\(wh): must be an object") }
                let kindValue = present(o["kind"]) ?? .string("fail")
                guard case .string(let kind) = kindValue, kinds.contains(kind) else { throw err("\(wh): unknown kind") }
                var resLevel: String?
                if let lv = o["level"] {
                    guard case .string(let s) = lv, levels.contains(s) else { throw err("\(wh): unknown level") }
                    resLevel = s
                }
                let ruleId = try optString(o["ruleId"], "\(wh): ruleId")
                let ruleIndex = try optIndex(o["ruleIndex"], "\(wh): ruleIndex")
                var rule: Obj?
                if let ri = ruleIndex {
                    guard ri < rules.count, case .object(let ro) = rules[ri] else { throw err("\(wh): ruleIndex is out of range") }
                    rule = ro
                } else if let ruleId { rule = byId[ruleId] }
                guard case .object(let m)? = o["message"] else { throw err("\(wh): missing message") }
                let args = try optArray(m["arguments"], "\(wh): message.arguments")
                var detail: String
                if let t = try optString(m["text"], "\(wh): message.text") {
                    detail = t
                } else {
                    guard let id = try optString(m["id"], "\(wh): message.id") else { throw err("\(wh): message needs text or id") }
                    guard case .object(let strings)? = rule?["messageStrings"], case .object(let entry)? = strings[id], case .string(let t)? = entry["text"] else {
                        throw err("\(wh): message id \"\(clean(id, 80))\" not found in rule")
                    }
                    detail = placeholders(t, args)
                }
                let location = try sarifLocation(o["locations"], artifacts, wh)
                var ruleLevel: String?
                if case .object(let dc)? = rule?["defaultConfiguration"], case .string(let s)? = dc["level"], levels.contains(s) { ruleLevel = s }
                let level = resLevel ?? ruleLevel ?? (kind == "fail" ? "warning" : "none")
                let state: State = kind == "pass" ? .passed : kind == "informational" || kind == "notApplicable" ? .unscored : .review
                let ruleName: String = { if case .string(let s)? = rule?["id"] { return s }; return "" }()
                out.add(state) {
                    let title = clean(ruleId ?? ruleName, Limits.title)
                    var item = Item(title: title.isEmpty ? clean("\(driverName) result", Limits.title) : title, detail: clean(detail, Limits.detail, oneLine: false), state: state)
                    if let location, !location.isEmpty { item.location = clean(location, Limits.location) }
                    if level != "none" { item.severity = level }
                    return item
                }
            }
        }
        return out.done(.sarif)
    }

    /// SARIF placeholders are {0}, {1}...; unknown ones stay as written.
    static func placeholders(_ text: String, _ args: [JSONValue]) -> String {
        let u = Array(text.unicodeScalars)
        var out = String.UnicodeScalarView()
        var i = 0
        while i < u.count {
            var j = i + 1
            while j < u.count, j - i <= 3, (0x30...0x39).contains(u[j].value) { j += 1 }
            if u[i] == "{", (2...4).contains(j - i), j < u.count, u[j] == "}" {
                let n = Int(String(String.UnicodeScalarView(u[(i + 1)..<j])))!
                if n < args.count, case .string(let s) = args[n] { out.append(contentsOf: s.unicodeScalars) } else { out.append(contentsOf: u[i...j]) }
                i = j + 1
            } else {
                out.append(u[i])
                i += 1
            }
        }
        return String(out)
    }

    static func sarifLocation(_ locations: JSONValue?, _ artifacts: [JSONValue], _ wh: String) throws -> String? {
        guard let first = try optArray(locations, "\(wh): locations").first else { return nil }
        guard case .object(let f) = first else { throw err("\(wh): location must be an object") }
        guard let phys = f["physicalLocation"] else {
            let logical = try optArray(f["logicalLocations"], "\(wh): logicalLocations").first
            guard case .object(let l)? = logical else { return nil }
            return try optString(present(l["fullyQualifiedName"]) ?? l["name"], "\(wh): logical location name")
        }
        guard case .object(let p) = phys else { throw err("\(wh): physicalLocation must be an object") }
        var a: Obj = [:]
        if let art = p["artifactLocation"] {
            guard case .object(let o) = art else { throw err("\(wh): artifactLocation must be an object") }
            a = o
        }
        var uri = try optString(a["uri"], "\(wh): artifactLocation.uri")
        let index = try optIndex(a["index"], "\(wh): artifactLocation.index")
        if uri == nil, let index {
            guard index < artifacts.count, case .object(let listed) = artifacts[index] else { throw err("\(wh): artifact index is out of range") }
            if case .object(let loc)? = listed["location"] { uri = try optString(loc["uri"], "\(wh): artifact uri") }
        }
        var line: Int?
        if let region = p["region"] {
            guard case .object(let r) = region else { throw err("\(wh): region must be an object") }
            line = try optIndex(r["startLine"], "\(wh): region.startLine")
        }
        if line == 0 { throw err("\(wh): region.startLine must be 1 or more") }
        guard let uri else { return nil }
        return line.map { "\(uri):\($0)" } ?? uri
    }

    // MARK: - KTAP (Documentation/dev-tools/ktap.rst) and kselftest TAP 13/14. Counts leaf tests only.

    struct Level {
        var header = false
        var plan: Int?
        var count = 0
        var items: [Item] = []
    }

    static func isWord(_ c: Unicode.Scalar) -> Bool { c.isASCII && (CharacterSet.alphanumerics.contains(c) || c == "_") }

    /// `^word\b`: the line starts with `word` and the next character is not a word character.
    static func startsWord(_ s: String, _ word: String) -> Bool {
        guard s.hasPrefix(word) else { return false }
        let rest = s.unicodeScalars.dropFirst(word.unicodeScalars.count)
        return rest.first.map { !isWord($0) } ?? true
    }

    static func parseKtap(_ text: String) throws -> ReviewReport {
        var levels: [Level] = []
        var notes: [String] = []
        var noteChars = 0
        for (i, raw) in try lines(text, "KTAP").enumerated() {
            let at = "KTAP line \(i + 1)"
            let body = trimStart(raw)
            if body.isEmpty { continue }
            let indent = raw.unicodeScalars.count - body.unicodeScalars.count
            let structural = body.hasPrefix("KTAP version") || body.hasPrefix("TAP version") || body.hasPrefix("1..") || body.hasPrefix("# Subtest:")
                || startsWord(body, "ok") || startsWord(body, "not ok")
            if !structural {
                // diagnostics and test log lines: kept as plain text for the next result
                if noteChars < Limits.detail {
                    var u = body.unicodeScalars[...]
                    if u.first == "#" {
                        u = u.dropFirst()
                        if let c = u.first, isSpace(c) { u = u.dropFirst() }
                    }
                    notes.append(String(String.UnicodeScalarView(u)))
                }
                noteChars += body.utf16.count
                continue
            }
            if !raw.unicodeScalars.prefix(indent).allSatisfy({ $0 == " " }) || indent % 4 != 0 { throw err("\(at): indentation must be a multiple of 4 spaces") }
            let depth = indent / 4
            if depth + 1 < levels.count, !(startsWord(body, "ok") || startsWord(body, "not ok")) { throw err("\(at): subtest has no result line") }
            if depth > levels.count { throw err("\(at): indentation skips a level") }
            if depth >= Limits.ktapDepth { throw err("\(at): nested deeper than \(Limits.ktapDepth) levels") }
            if depth == levels.count { levels.append(Level()) }
            let line = trimEnd(body)
            if body.hasPrefix("KTAP version") || body.hasPrefix("TAP version") {
                if !["KTAP version 1", "TAP version 13", "TAP version 14"].contains(line) { throw err("\(at): unsupported version line") }
                if levels[depth].header || levels[depth].count > 0 || levels[depth].plan != nil { throw err("\(at): repeated version line") }
                levels[depth].header = true
            } else if body.hasPrefix("1..") {
                let n = line.dropFirst(3)
                guard (1...6).contains(n.count), n.allSatisfy({ $0.isASCII && $0.isNumber }), let plan = Int(n) else { throw err("\(at): invalid plan") }
                if levels[depth].plan != nil { throw err("\(at): repeated plan") }
                levels[depth].plan = plan
            } else if body.hasPrefix("# Subtest:") {
                continue // the name comes again on the result line
            } else {
                let (okWord, num, rest) = try result(line, at)
                if num != levels[depth].count + 1 { throw err("\(at): expected test \(levels[depth].count + 1), found \(num)") }
                levels[depth].count += 1
                let (name0, diag) = splitHash(rest)
                let cleaned = clean(name0, Limits.title)
                let name = cleaned.isEmpty ? "test \(num)" : cleaned
                let word = directive(diag)
                let state: State = ["SKIP", "TODO", "XFAIL"].contains(word ?? "") ? .unscored : okWord == "not ok" || word != nil ? .review : .passed
                let head = "\(okWord) \(num)" + (diag.isEmpty ? "" : " # \(diag)")
                let me = Item(title: name, detail: clean(([head] + notes).joined(separator: "\n"), Limits.detail, oneLine: false), state: state)
                notes = []
                noteChars = 0
                let child = depth + 1 < levels.count ? levels[depth + 1] : nil
                levels.removeSubrange((depth + 1)...)
                if let child, let plan = child.plan, child.count != plan { throw err("\(at): subtest plan says \(plan), found \(child.count)") }
                if let child, child.count > 0 {
                    levels[depth].items += child.items.map { var it = $0; it.location = it.location.map { "\(name)/\($0)" } ?? name; return it }
                    // a failed parent whose subtests all passed still needs review (a suite init failure)
                    if state == .review, !child.items.contains(where: { $0.state == .review }) { levels[depth].items.append(me) }
                } else {
                    levels[depth].items.append(me)
                }
            }
        }
        if levels.count > 1 { throw err("KTAP: report ends inside a subtest") }
        guard let top = levels.first else { throw err("KTAP: no test results found") }
        if let plan = top.plan, top.count != plan { throw err("KTAP: plan says \(plan), found \(top.count)") }
        if top.plan == nil, top.count == 0 { throw err("KTAP: no test results found") }
        var out = Collector()
        for var item in top.items {
            if let l = item.location { item.location = clean(l, Limits.location) }
            out.add(item.state) { item }
        }
        return out.done(.ktap)
    }

    /// `^(ok|not ok) ([1-9]\d{0,8})(?:$| (?:- )?(.*)$)`
    static func result(_ line: String, _ at: String) throws -> (String, Int, String) {
        let okWord = line.hasPrefix("not ok ") ? "not ok" : line.hasPrefix("ok ") ? "ok" : nil
        guard let okWord else { throw err("\(at): invalid result line") }
        let after = line.dropFirst(okWord.count + 1)
        let digits = after.prefix { $0.isASCII && $0.isNumber }
        guard (1...9).contains(digits.count), digits.first != "0", let num = Int(digits) else { throw err("\(at): invalid result line") }
        var rest = after.dropFirst(digits.count)
        if rest.isEmpty { return (okWord, num, "") }
        guard rest.first == " " else { throw err("\(at): invalid result line") }
        rest = rest.dropFirst()
        if rest.hasPrefix("- ") { rest = rest.dropFirst(2) }
        // `.` stops at line terminators
        if rest.unicodeScalars.contains(where: { $0 == "\r" || $0 == "\u{2028}" || $0 == "\u{2029}" }) { throw err("\(at): invalid result line") }
        return (okWord, num, String(rest))
    }

    /// The name before the first "#" that starts the text or follows whitespace, and the trimmed directive after it.
    static func splitHash(_ rest: String) -> (String, String) {
        let u = Array(rest.unicodeScalars)
        for i in u.indices where u[i] == "#" && (i == 0 || isSpace(u[i - 1])) {
            let start = i == 0 ? 0 : i - 1
            return (String(String.UnicodeScalarView(u[..<start])), trim(String(String.UnicodeScalarView(u[(i + 1)...]))))
        }
        return (rest, "")
    }

    /// SKIP, TODO, XFAIL, TIMEOUT or ERROR at the directive's start, any case, as a whole word.
    static func directive(_ diag: String) -> String? {
        let u = Array(diag.unicodeScalars)
        // ASCII case only: JS /i never folds a non-ASCII letter onto an ASCII one
        func up(_ c: Unicode.Scalar) -> Unicode.Scalar { (0x61...0x7A).contains(c.value) ? Unicode.Scalar(c.value - 32)! : c }
        for w in ["SKIP", "TODO", "XFAIL", "TIMEOUT", "ERROR"] {
            let ws = Array(w.unicodeScalars)
            guard u.count >= ws.count, zip(u, ws).allSatisfy({ up($0) == $1 }) else { continue }
            if u.count == ws.count || !isWord(u[ws.count]) { return w }
        }
        return nil
    }
}
