import Foundation

/// The review desk's local tools (web features/review/LocalTools.tsx): a JSON formatter, a time
/// converter and a side-by-side diff. Pasted text stays on the device: never evaluated, sent or saved.
public enum ReviewTools {
    public static let jsonMaxChars = 200_000
    public static let timeMaxChars = 64
    public static let diffMaxChars = 50_000
    /// 500 x 500 keeps the LCS table small, so the diff is real.
    public static let diffMaxLines = 500

    public struct TimeView: Sendable, Hashable {
        public var iso: String
        public var local: String
        public var seconds: Int64
        public var millis: Int64
    }

    public struct Cell: Sendable, Hashable {
        public var no: Int
        public var text: String
    }

    public struct DiffRow: Sendable, Hashable {
        public enum Kind: String, Sendable { case same, changed, removed, added }
        public var kind: Kind
        public var left: Cell?
        public var right: Cell?
    }

    static func blank(_ s: String) -> Bool { s.unicodeScalars.allSatisfy(ReviewImports.isSpace) }

    /// Formats (indent 2) or minifies (0) JSON, keeping key order as written.
    public static func formatJson(_ text: String, indent: Int = 2) -> Result<String, ReviewImportError> {
        if blank(text) { return .failure(.init(message: "Paste some JSON first.")) }
        if text.utf16.count > jsonMaxChars { return .failure(.init(message: "Too long: the limit is 200,000 characters.")) }
        do {
            _ = try JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])
        } catch {
            return .failure(.init(message: "Not valid JSON: \((error as NSError).userInfo[NSDebugDescriptionErrorKey] as? String ?? "it does not parse")"))
        }
        return .success(reindent(text, indent))
    }

    /// Re-lays valid JSON token by token: whitespace outside strings goes, strings stay as written.
    static func reindent(_ text: String, _ indent: Int) -> String {
        var out = ""
        var depth = 0
        var inString = false
        var escaped = false
        let chars = Array(text)
        func newline() { if indent > 0 { out += "\n" + String(repeating: " ", count: depth * indent) } }
        for (i, c) in chars.enumerated() {
            if inString {
                out.append(c)
                if escaped { escaped = false } else if c == "\\" { escaped = true } else if c == "\"" { inString = false }
                continue
            }
            switch c {
            case "\"": inString = true; out.append(c)
            case "{", "[":
                out.append(c)
                // an empty object or array stays on one line
                let next = chars[(i + 1)...].first { !$0.isWhitespace }
                depth += 1
                if next != "}" && next != "]" { newline() }
            case "}", "]":
                depth -= 1
                if out.last != "{" && out.last != "[" { newline() }
                out.append(c)
            case ",": out.append(c); newline()
            case ":": out += indent > 0 ? ": " : ":"
            case " ", "\t", "\n", "\r", "\r\n": break
            default: out.append(c)
            }
        }
        return out
    }

    static let badTime = "Not a time this can read. Try 1700000000 or 2026-01-31T12:00:00Z."

    /// A Unix time (12+ digits read as milliseconds, fewer as seconds) or an ISO date.
    public static func convertTime(_ text: String, zone: TimeZone = .current) -> Result<TimeView, ReviewImportError> {
        let t = ReviewImports.trim(text)
        if t.isEmpty { return .failure(.init(message: "Type a Unix time or a date.")) }
        if t.utf16.count > timeMaxChars { return .failure(.init(message: "Too long, the limit is \(timeMaxChars) characters.")) }
        var ms: Double?
        let digits = t.hasPrefix("-") ? t.dropFirst() : Substring(t)
        let parts = digits.split(separator: ".", omittingEmptySubsequences: false)
        if (1...2).contains(parts.count), parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy { $0.isASCII && $0.isNumber } }), let n = Double(t) {
            ms = parts[0].count >= 12 ? n : n * 1000
        } else {
            ms = parseDate(t, zone).map { $0.timeIntervalSince1970 * 1000 }
        }
        // JS Date's range
        guard let ms, ms.isFinite, abs(ms) <= 8.64e15 else { return .failure(.init(message: badTime)) }
        let millis = Int64(ms.rounded(.towardZero))
        let date = Date(timeIntervalSince1970: Double(millis) / 1000)
        let iso = DateFormatter()
        iso.locale = Locale(identifier: "en_US_POSIX")
        iso.timeZone = TimeZone(identifier: "UTC")
        iso.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
        let local = DateFormatter()
        local.locale = Locale(identifier: "en_US_POSIX")
        local.timeZone = zone
        local.dateFormat = "EEE MMM dd yyyy HH:mm:ss 'GMT'xx (zzzz)"
        let secs = millis >= 0 ? millis / 1000 : -((-millis + 999) / 1000)
        return .success(TimeView(iso: iso.string(from: date), local: local.string(from: date), seconds: secs, millis: millis))
    }

    /// ISO 8601: a date alone reads as UTC midnight, a date and time without an offset as local time.
    static func parseDate(_ t: String, _ zone: TimeZone) -> Date? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd"
        if !t.uppercased().contains("T") { return f.date(from: t) }
        let iso = ISO8601DateFormatter()
        for o: ISO8601DateFormatter.Options in [[.withInternetDateTime, .withFractionalSeconds], [.withInternetDateTime]] {
            iso.formatOptions = o
            if let d = iso.date(from: t.uppercased()) { return d }
        }
        f.timeZone = zone
        for p in ["yyyy-MM-dd'T'HH:mm:ss.SSS", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm"] {
            f.dateFormat = p
            if let d = f.date(from: t.uppercased()) { return d }
        }
        return nil
    }

    /// Side-by-side rows: same lines pair up, removed and added runs pair line by line.
    public static func sideBySide(_ a: String, _ b: String) -> Result<[DiffRow], ReviewImportError> {
        for s in [a, b] {
            if s.utf16.count > diffMaxChars { return .failure(.init(message: "Too long: each side holds at most 50,000 characters.")) }
            if s.unicodeScalars.filter({ $0 == "\n" }).count >= diffMaxLines { return .failure(.init(message: "Too many lines: each side holds at most \(diffMaxLines).")) }
        }
        let left = a.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n")
        let right = b.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n")
        let w = right.count + 1
        var dp = [Int](repeating: 0, count: (left.count + 1) * w)
        for i in left.indices.reversed() {
            for j in right.indices.reversed() {
                dp[i * w + j] = left[i] == right[j] ? dp[(i + 1) * w + j + 1] + 1 : max(dp[(i + 1) * w + j], dp[i * w + j + 1])
            }
        }
        var rows: [DiffRow] = []
        var i = 0, j = 0
        while i < left.count || j < right.count {
            if i < left.count, j < right.count, left[i] == right[j] {
                rows.append(DiffRow(kind: .same, left: Cell(no: i + 1, text: left[i]), right: Cell(no: j + 1, text: right[j])))
                i += 1
                j += 1
                continue
            }
            var l = i, r = j
            while i < left.count || j < right.count {
                if i < left.count, j < right.count, left[i] == right[j] { break }
                if j < right.count, i == left.count || dp[i * w + j + 1] >= dp[(i + 1) * w + j] { j += 1 } else { i += 1 }
            }
            while l < i || r < j {
                let old = l < i ? Cell(no: l + 1, text: left[l]) : nil
                let new = r < j ? Cell(no: r + 1, text: right[r]) : nil
                if old != nil { l += 1 }
                if new != nil { r += 1 }
                rows.append(DiffRow(kind: old == nil ? .added : new == nil ? .removed : .changed, left: old, right: new))
            }
        }
        return .success(rows)
    }
}
