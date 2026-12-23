import Foundation

/// The Bug dashboard, pure (web features/review/BugDashboard.tsx and core client/bugs.ts, Android
/// logic/BugBoard.kt): counts, filters, search, order and words.
public enum BugBoard {
    /// In the order the dashboard lists them.
    static let statuses = ["to-report", "reported", "accepted", "fixed", "duplicate", "closed", "parked"]
    /// Worst first.
    static let severities = ["critical", "high", "medium", "low", "unknown"]

    public enum Sort: String, CaseIterable, Sendable {
        case status = "Status", severity = "Severity", reported = "Latest reported"
    }

    private static func rank(_ order: [String], _ word: String) -> Int { order.firstIndex(of: word) ?? order.count }

    public static func sorted(_ bugs: [SecurityBug], by: Sort = .status) -> [SecurityBug] {
        // worst first, then the higher CVSS
        func worse(_ a: SecurityBug, _ b: SecurityBug) -> Bool {
            let (x, y) = (rank(severities, a.severity), rank(severities, b.severity))
            return x == y ? (a.cvss ?? -1) > (b.cvss ?? -1) : x < y
        }
        return bugs.sorted { a, b in
            switch by {
            case .status:
                let (x, y) = (rank(statuses, a.status), rank(statuses, b.status))
                return x == y ? worse(a, b) : x < y
            case .severity: return worse(a, b)
            case .reported: return a.reportedAt > b.reportedAt
            }
        }
    }

    /// Every word of the query is in the title, target, vendor, CWE or reference.
    public static func matches(_ b: SecurityBug, _ query: String) -> Bool {
        let text = [b.title, b.target, b.vendor, b.cwe, b.ref].joined(separator: "\n").lowercased()
        return query.lowercased().split(whereSeparator: \.isWhitespace).allSatisfy { text.contains($0) }
    }

    public static func shown(_ bugs: [SecurityBug], status: String?, query: String, by: Sort) -> [SecurityBug] {
        sorted(bugs.filter { (status == nil || $0.status == status) && matches($0, query) }, by: by)
    }

    /// All (a nil status), then each status that has a bug.
    public static func filters(_ bugs: [SecurityBug]) -> [(status: String?, label: String, count: Int)] {
        var out: [(status: String?, label: String, count: Int)] = [(nil, "All", bugs.count)]
        for s in statuses {
            let n = bugs.count { $0.status == s }
            if n > 0 { out.append((s, word(s), n)) }
        }
        return out
    }

    /// "31 bugs, 9 with vendors, 4 to report": with vendors is reported or accepted, not fixed yet.
    public static func summary(_ bugs: [SecurityBug]) -> String {
        let open = bugs.count { $0.status == "reported" || $0.status == "accepted" }
        return "\(bugs.count) \(bugs.count == 1 ? "bug" : "bugs"), \(open) with \(open == 1 ? "a vendor" : "vendors"), \(bugs.count { $0.status == "to-report" }) to report"
    }

    /// A status or severity as shown: "To report", "High".
    public static func word(_ s: String) -> String { s == "to-report" ? "To report" : s.prefix(1).uppercased() + s.dropFirst() }

    public static func cvss(_ b: SecurityBug) -> String? { b.cvss.map { String(format: "%.1f", $0) } }

    /// The address to open, https only. The hub checks this too.
    public static func link(_ b: SecurityBug) -> URL? {
        guard let u = URL(string: b.url), u.scheme?.lowercased() == "https", u.host()?.isEmpty == false else { return nil }
        return u
    }

    /// The reference as shown: its id, else the site its link is on, or "".
    public static func reference(_ b: SecurityBug) -> String { b.ref.isEmpty ? link(b)?.host() ?? "" : b.ref }
}
