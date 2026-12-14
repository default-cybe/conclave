import Foundation

// Reflect's report (core client/recap.ts, GET /api/reflect/report; web settings/reflectReport.tsx and
// reflectWords.ts): your week, month or last 3, 6 or 12 months, kept per range until Refresh.

public struct ReflectReport: Sendable, Hashable, Decodable {
    public struct Totals: Sendable, Hashable, Decodable {
        public var chats = 0, sessions = 0, workflows = 0, projects = 0
        public var hoursActive = 0.0, costUsd = 0.0
        public var tokens: Int64 = 0
        public init() {}
        private enum K: String, CodingKey { case chats, sessions, workflows, projects, hoursActive, costUsd, tokens }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            chats = try c.or(.chats, 0); sessions = try c.or(.sessions, 0); workflows = try c.or(.workflows, 0); projects = try c.or(.projects, 0)
            hoursActive = try c.or(.hoursActive, 0.0); costUsd = try c.or(.costUsd, 0.0); tokens = try c.or(.tokens, Int64(0))
        }
    }
    public struct Topic: Sendable, Hashable, Decodable { public var name: String; public var example: String?; public var sessions: Int? }
    public struct Named: Sendable, Hashable, Decodable { public var name: String; public var count: Int }
    public struct Habit: Sendable, Hashable, Decodable { public var key: String; public var observation: String; public var example: String? }
    public struct Suggestion: Sendable, Hashable, Decodable { public var text: String; public var why: String? }
    public struct Day: Sendable, Hashable, Decodable { public var date: String; public var count: Int }
    public struct Rhythm: Sendable, Hashable, Decodable {
        public var heatmap: [[Int]] = []
        public var messages = 0, activeDays = 0, longestStreak = 0
        public var busiestDay: Day?
        public var lateNightShare = 0.0
        public init() {}
        private enum K: String, CodingKey { case heatmap, messages, activeDays, longestStreak, busiestDay, lateNightShare }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            heatmap = try c.or(.heatmap, [[Int]]()); messages = try c.or(.messages, 0); activeDays = try c.or(.activeDays, 0)
            longestStreak = try c.or(.longestStreak, 0); busiestDay = try? c.opt(.busiestDay); lateNightShare = try c.or(.lateNightShare, 0.0)
        }
    }
    public struct ModelRow: Sendable, Hashable, Decodable { public var name: String; public var tokens: Int64?; public var costUsd: Double? }
    public struct Models: Sendable, Hashable, Decodable {
        public var models: [ModelRow] = [], agents: [Named] = []
        public var fallbacks = 0, finishedTurns = 0
        public var topFallback: String?
        public var costPerResult: Double?
        public init() {}
        private enum K: String, CodingKey { case models, agents, fallbacks, finishedTurns, topFallback, costPerResult }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            models = try c.or(.models, [ModelRow]()); agents = try c.or(.agents, [Named]()); fallbacks = try c.or(.fallbacks, 0)
            finishedTurns = try c.or(.finishedTurns, 0); topFallback = try? c.opt(.topFallback); costPerResult = try? c.opt(.costPerResult)
        }
    }
    public struct LongestChat: Sendable, Hashable, Decodable { public var title: String; public var messages: Int; public var sessionId: String }
    public struct Workflow: Sendable, Hashable, Decodable { public var name: String; public var agents: Int; public var costUsd: Double? }
    public struct Fun: Sendable, Hashable, Decodable {
        public var topTool: Named?
        public var longestChat: LongestChat?
        public var biggestWorkflow: Workflow?
        public var newPeople: [String] = [], skillsLearned: [String] = []
        public var memoriesAdded = 0, goalsMoved = 0, goalsDone = 0
        public init() {}
        private enum K: String, CodingKey { case topTool, longestChat, biggestWorkflow, newPeople, skillsLearned, memoriesAdded, goalsMoved, goalsDone }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            topTool = try? c.opt(.topTool); longestChat = try? c.opt(.longestChat); biggestWorkflow = try? c.opt(.biggestWorkflow)
            newPeople = try c.or(.newPeople, [String]()); skillsLearned = try c.or(.skillsLearned, [String]())
            memoriesAdded = try c.or(.memoriesAdded, 0); goalsMoved = try c.or(.goalsMoved, 0); goalsDone = try c.or(.goalsDone, 0)
        }
    }

    public var range = "week"
    public var start: Int64 = 0, end: Int64 = 0, generatedAt: Int64 = 0
    public var timezone = "UTC"
    /// model or basic
    public var insights = "basic"
    public var insightsNote: String?
    public var headline = ""
    public var totals = Totals()
    public var topics: [Topic] = [], projects: [Topic] = []
    public var newThisPeriod: [String] = []
    public var rhythm = Rhythm()
    public var habits: [Habit] = []
    public var models = Models()
    public var fun = Fun()
    public var suggestions: [Suggestion] = []
    public var question = ""
    public var health = 0, incognito = 0

    public init() {}

    private struct Work: Decodable { var topics: [Topic]?; var projects: [Topic]?; var newThisPeriod: [String]? }
    private struct Excluded: Decodable { var health: Int?; var incognito: Int? }
    private enum K: String, CodingKey { case range, start, end, generatedAt, timezone, insights, insightsNote, headline, totals, work, rhythm, habits, models, fun, suggestions, question, excluded }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        range = try c.or(.range, "week"); start = try c.or(.start, Int64(0)); end = try c.or(.end, Int64(0))
        generatedAt = try c.or(.generatedAt, Int64(0)); timezone = try c.or(.timezone, "UTC"); insights = try c.or(.insights, "basic")
        insightsNote = try? c.opt(.insightsNote); headline = try c.or(.headline, ""); totals = try c.or(.totals, Totals())
        let w: Work? = try? c.opt(.work)
        topics = w?.topics ?? []; projects = w?.projects ?? []; newThisPeriod = w?.newThisPeriod ?? []
        rhythm = try c.or(.rhythm, Rhythm()); habits = try c.or(.habits, [Habit]()); models = try c.or(.models, Models())
        fun = try c.or(.fun, Fun()); suggestions = try c.or(.suggestions, [Suggestion]()); question = try c.or(.question, "")
        let e: Excluded? = try? c.opt(.excluded)
        health = e?.health ?? 0; incognito = e?.incognito ?? 0
    }

    public var isEmpty: Bool { totals.chats == 0 && totals.sessions == 0 }
}

/// A skill or routine idea from requests you repeat (core client/learnings.ts SkillIdea).
public struct SkillIdea: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// skill or routine
    public var kind: String
    public var name: String
    public var description: String
    public var examples: [String]
    private enum K: String, CodingKey { case id, kind, name, description, examples }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "skill"); name = try c.or(.name, id); description = try c.or(.description, "")
        examples = try c.or(.examples, [String]())
    }
}

public enum ReflectReportWords {
    public static let ranges: [(String, String)] = [("week", "Week"), ("month", "Month"), ("3m", "3 mo"), ("6m", "6 mo"), ("12m", "12 mo")]
    public static let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    public static let habits: [String: (String, String)] = [
        "delegation": ("Delegation", "What you hand off, and to whom"),
        "description": ("Description", "How clearly you set up the work"),
        "discernment": ("Discernment", "How you judge what comes back"),
        "diligence": ("Diligence", "How you check before it counts"),
    ]

    private static func n(_ c: Int, _ one: String, _ many: String) -> String { "\(c) \(c == 1 ? one : many)" }

    private static func fmt(_ ts: Int64, _ zone: String, _ pattern: String) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.timeZone = TimeZone(identifier: zone) ?? .current
        f.dateFormat = pattern
        return f.string(from: Date(timeIntervalSince1970: Double(ts) / 1000))
    }

    /// "30 Oct to 5 Nov", or with years when the range crosses one.
    public static func range(_ r: ReflectReport) -> String {
        let sameYear = fmt(r.start, r.timezone, "yyyy") == fmt(r.end - 1, r.timezone, "yyyy")
        let p = sameYear ? "d MMM" : "d MMM yyyy"
        return "\(fmt(r.start, r.timezone, p)) to \(fmt(r.end - 1, r.timezone, p))"
    }

    /// "Made 2 h ago with your small model. ..."
    public static func made(_ r: ReflectReport, now: Int64) -> String {
        let mins = Int((Double(now - r.generatedAt) / 60_000).rounded())
        let at = mins < 1 ? "just now" : mins < 60 ? "\(mins) min ago" : mins < 1440 ? "\(Int((Double(mins) / 60).rounded())) h ago" : "on \(fmt(r.generatedAt, r.timezone, "d MMM"))"
        return "Made \(at)\(r.insights == "model" ? " with your small model" : " from the numbers only"). It is made again each week, or when you press Refresh."
    }

    /// The big numbers: (value, label).
    public static func big(_ t: ReflectReport.Totals) -> [(String, String)] {
        let hours = t.hoursActive >= 10 ? String(Int(t.hoursActive.rounded())) : String(format: "%g", t.hoursActive)
        let cost = t.costUsd >= 100 ? "$\(Int(t.costUsd.rounded()))" : String(format: "$%.2f", t.costUsd)
        return [
            (String(t.chats + t.sessions), "\(n(t.chats, "chat", "chats")), \(n(t.sessions, "session", "sessions"))"),
            (hours, "hours active"),
            (UsageWords.tokens(t.tokens), t.costUsd > 0 ? "tokens, \(cost)" : "tokens"),
            (String(t.projects), t.projects == 1 ? "project" : "projects"),
        ]
    }

    /// 0 to 4 against the busiest hour.
    public static func heat(_ v: Int, max: Int) -> Int { v == 0 || max == 0 ? 0 : min(4, Int((Double(v) / Double(max) * 4).rounded(.up))) }

    public static func late(_ share: Double, messages: Int) -> String? {
        guard share >= 0.2, messages >= 20 else { return nil }
        return "\(Int((share * 100).rounded()))% of your messages came between 23:00 and 05:00. Quiet hours keep the hub from pinging you then."
    }

    /// "Tue 3 Nov" from YYYY-MM-DD.
    public static func day(_ date: String) -> String {
        let p = DateFormatter()
        p.locale = Locale(identifier: "en_US_POSIX")
        p.timeZone = TimeZone(identifier: "UTC")
        p.dateFormat = "yyyy-MM-dd"
        guard let d = p.date(from: date) else { return date }
        return fmt(Int64(d.timeIntervalSince1970 * 1000) + 43_200_000, "UTC", "EEE d MMM")
    }

    public static func rhythm(_ r: ReflectReport.Rhythm) -> String {
        let busiest = r.busiestDay.map { ", busiest \(day($0.date)) with \($0.count) messages" } ?? ""
        let lateShare = late(r.lateNightShare, messages: r.messages) == nil ? " \(Int((r.lateNightShare * 100).rounded()))% late at night." : ""
        return "\(n(r.activeDays, "active day", "active days")), longest streak \(n(r.longestStreak, "day", "days"))\(busiest).\(lateShare)"
    }

    /// Agents, fallbacks and cost per finished turn, in one paragraph.
    public static func modelsLine(_ m: ReflectReport.Models) -> String {
        var parts: [String] = []
        if !m.agents.isEmpty { parts.append("Agents: " + m.agents.map { "\($0.name) \($0.count)" }.joined(separator: ", ") + ".") }
        if m.fallbacks > 0 {
            let top = m.topFallback.map { ", most often " + $0.components(separatedBy: " to ").map { ModelRefs.displayName($0) }.joined(separator: " to ") } ?? ""
            parts.append("\(n(m.fallbacks, "fallback", "fallbacks"))\(top).")
        }
        if let c = m.costPerResult { parts.append("About \(UsageWords.usd(c)) per finished turn over \(m.finishedTurns) turns.") }
        return parts.joined(separator: " ")
    }

    /// Fun stats rows: (label, value). Shown when there are 2 or more.
    public static func fun(_ f: ReflectReport.Fun) -> [(String, String)] {
        var rows: [(String, String)] = []
        if let t = f.topTool { rows.append(("Most-used tool", "\(t.name), \(t.count) calls")) }
        if let l = f.longestChat { rows.append(("Longest chat", "\(l.title), \(l.messages) messages from you")) }
        if let w = f.biggestWorkflow { rows.append(("Biggest workflow", "\(w.name), \(w.agents) agents" + ((w.costUsd ?? 0) > 0 ? ", \(UsageWords.usd(w.costUsd ?? 0))" : ""))) }
        if !f.newPeople.isEmpty { rows.append(("New people", f.newPeople.joined(separator: ", "))) }
        if f.memoriesAdded > 0 { rows.append(("Memories added", String(f.memoriesAdded))) }
        if !f.skillsLearned.isEmpty { rows.append(("Skills learned", f.skillsLearned.joined(separator: ", "))) }
        if f.goalsMoved > 0 || f.goalsDone > 0 { rows.append(("Goals", "\(f.goalsMoved) progress \(f.goalsMoved == 1 ? "entry" : "entries")" + (f.goalsDone > 0 ? ", \(f.goalsDone) done" : ""))) }
        return rows
    }

    public static func excluded(_ r: ReflectReport) -> String? {
        var parts: [String] = []
        if r.health > 0 { parts.append("\(n(r.health, "health-related session", "health-related sessions")) (found by topic)") }
        if r.incognito > 0 { parts.append(n(r.incognito, "incognito chat", "incognito chats")) }
        guard !parts.isEmpty else { return nil }
        return "Left out: \(parts.joined(separator: " and ")). Only titles and short summaries are read, never mail, files or tool output."
    }

    /// The first message of "Talk it through".
    public static func talk(_ r: ReflectReport) -> String {
        "Let's talk through a question from my Reflect report (\(range(r))): \"\(r.question)\"\n\n\(r.headline)\n\nAsk me one thing at a time and keep it short."
    }
}

extension ConclaveClient {
    public func reflectReport(_ range: String) async throws -> ReflectReport { try await get(["api", "reflect", "report"], query: [("range", range)]) }
    public func reflectRefresh(_ range: String) async throws -> ReflectReport { try await call("POST", ["api", "reflect", "report", "refresh"], query: [("range", range)]) }
    public func findIdeas() async throws -> LearningsList { try await call("POST", ["api", "reflect", "ideas", "find"]) }
    public func saveIdea(_ id: String) async throws -> LearningsList { try await call("POST", ["api", "reflect", "ideas", id, "save"]) }
    public func skipIdea(_ id: String) async throws -> LearningsList { try await call("POST", ["api", "reflect", "ideas", id, "skip"]) }
}
