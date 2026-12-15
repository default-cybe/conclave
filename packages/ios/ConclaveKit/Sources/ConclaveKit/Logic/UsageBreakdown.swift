import Foundation

/// One call from GET /api/usage/recent; what the Recap and Recent requests read.
public struct UsageRecord: Sendable, Hashable, Codable {
    public var id = ""
    public var ts: Int64 = 0
    public var provider = ""
    public var model = ""
    public var source = ""
    public var sessionId: String?
    public var costUsd: Double = 0
    public var apiValueUsd: Double?

    public init(ts: Int64, provider: String, costUsd: Double = 0, apiValueUsd: Double? = nil) {
        self.ts = ts
        self.provider = provider
        self.costUsd = costUsd
        self.apiValueUsd = apiValueUsd
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.or(.id, "")) ?? ""
        ts = (try? c.or(.ts, Int64(0))) ?? 0
        provider = (try? c.or(.provider, "")) ?? ""
        model = (try? c.or(.model, "")) ?? ""
        source = (try? c.or(.source, "")) ?? ""
        sessionId = try? c.opt(.sessionId)
        costUsd = (try? c.or(.costUsd, 0.0)) ?? 0
        apiValueUsd = try? c.opt(.apiValueUsd)
    }
}

/// By source, By purpose, Automatic switches and the 14-day Recap of the Usage page
/// (web features/usage/UsagePage.tsx BySource, ByPurpose, AutoSwitches; Recap.tsx recapSeries).
public enum UsageBreakdown {
    static let sources: [String: (name: String, help: String)] = [
        "api": ("Direct API", "Sessions, routines and juries calling providers"),
        "chat": ("Chat", "Conversations on the Chat page"),
        "gateway": ("Gateway", "CLIs routed through the hub"),
        "starter": ("Window starter", "One tiny request per 5-hour window"),
        "claude-code": ("Claude Code", "Read from its own logs"),
        "codex": ("Codex", "Read from its own logs"),
        "gemini-cli": ("Gemini CLI", "Read from its own logs"),
        "opencode": ("OpenCode", "Read from its own logs"),
    ]

    static let purposes = [
        "turn": "Session turns", "jury": "Juries", "debate": "Debates", "review": "Second opinions",
        "compaction": "Compaction", "title": "Titles", "memory": "Memory notes", "routine": "Routines",
        "summary": "Summaries", "handoff": "Switches", "starter": "Window starter",
    ]

    private static func capital(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }

    /// "Direct API" with its help line; an unknown source is its id, capitalised.
    public static func source(_ id: String) -> (name: String, help: String?) {
        sources[id].map { ($0.name, $0.help) } ?? (capital(id), nil)
    }

    /// Rows that used something, costliest first; plan rows (billed $0) by what they are worth, then calls.
    public static func rows(_ list: [UsageBucket]) -> [UsageBucket] {
        list.filter { $0.calls > 0 || $0.costUsd > 0 }.sorted {
            ($0.costUsd, ApiValue.worth($0.costUsd, $0.apiValueUsd), $0.calls) > ($1.costUsd, ApiValue.worth($1.costUsd, $1.apiValueUsd), $1.calls)
        }
    }

    /// By purpose with juries and debates as one line of work; a blank purpose is a session turn.
    public static func purposes(_ list: [UsageBucket]) -> [(label: String, bucket: UsageBucket)] {
        let both = list.contains { $0.key == "debate" }
        var merged: [String: UsageBucket] = [:]
        for b in list {
            let k = b.key == "debate" ? "jury" : b.key.isEmpty ? "turn" : b.key
            var cur = merged[k] ?? UsageBucket(key: k)
            cur.inputTokens += b.inputTokens
            cur.outputTokens += b.outputTokens
            cur.cacheReadTokens += b.cacheReadTokens
            cur.cacheWriteTokens += b.cacheWriteTokens
            cur.apiValueUsd = ApiValue.worth(cur.costUsd, cur.apiValueUsd) + ApiValue.worth(b.costUsd, b.apiValueUsd)
            cur.costUsd += b.costUsd
            if cur.estimatedUsd != nil || b.estimatedUsd != nil { cur.estimatedUsd = (cur.estimatedUsd ?? 0) + (b.estimatedUsd ?? 0) }
            cur.calls += b.calls
            merged[k] = cur
        }
        return rows(Array(merged.values)).map { b in
            (b.key == "jury" && both ? "Juries and debates" : purposes[b.key] ?? capital(b.key), b)
        }
    }

    /// One automatic switch the hub recorded on a session (meta.autoSwitches).
    public struct AutoSwitch: Sendable, Hashable {
        public var at: Int64
        public var from: String
        public var to: String
        public var estimateUsd: Double?
        public var paid: Bool
        public var harness: Bool
        public var sessionId: String
    }

    /// The switches in [from, to], newest first, at most 25.
    public static func autoSwitches(_ sessions: [Session], from: Int64, to: Int64) -> [AutoSwitch] {
        let all = sessions.flatMap { s in
            (s.meta?["autoSwitches"]?.array ?? []).compactMap { v -> AutoSwitch? in
                guard let o = v.object, let at = o["at"]?.number else { return nil }
                return AutoSwitch(at: Int64(at), from: o["from"]?.string ?? "", to: o["to"]?.string ?? "", estimateUsd: o["estimateUsd"]?.number,
                                  paid: o["paid"]?.bool ?? false, harness: o["harness"]?.bool ?? false, sessionId: s.id)
            }
        }
        return Array(all.filter { $0.at >= from && $0.at <= to }.sorted { $0.at > $1.at }.prefix(25))
    }

    /// "GPT 5.5 ← Opus 5.5" and "about $0.04, paid · 3h ago".
    public static func switchWords(_ a: AutoSwitch, now: Int64) -> (title: String, detail: String) {
        let dest = ModelRefs.displayName(a.to)
        let to = a.harness || ModelRefs.harnessId(a.to) != nil ? "\(dest) (external harness)" : dest
        let src = ModelRefs.displayName(a.from)
        let cost = a.estimateUsd.map { "about \(UsageWords.usd($0))\(a.paid ? ", paid" : "")" } ?? (a.paid ? "paid" : "")
        let ago = Ago.short(a.at, now: now)
        let when = ago == "now" ? "just now" : "\(ago) ago"
        return ("\(to) ← \(src.isEmpty ? a.from : src)", cost.isEmpty ? when : "\(cost) · \(when)")
    }

    public struct RecapProvider: Sendable, Hashable {
        public var provider: String
        public var spend: [Double]
        public var calls: [Int]
        public var totalSpend: Double { spend.reduce(0, +) }
        public var totalCalls: Int { calls.reduce(0, +) }
    }

    public struct Recap: Sendable, Hashable {
        /// Day starts, oldest first.
        public var days: [Date]
        /// By total worth, then requests; both series per day and zero-filled.
        public var providers: [RecapProvider]
        /// The feed holds 1000 calls and the oldest is inside the window: earlier days may miss some.
        public var truncated: Bool
    }

    /// The server caps /api/usage/recent at 1000.
    public static let recentCap = 1000

    /// The last `days` local days of spend (at API prices) and requests per provider.
    public static func recap(_ records: [UsageRecord], now: Date, days: Int = 14, calendar: Calendar = .current) -> Recap {
        let end = calendar.startOfDay(for: now)
        let list = (0..<days).compactMap { calendar.date(byAdding: .day, value: $0 - (days - 1), to: end) }
        let from = Int64((list.first ?? end).timeIntervalSince1970 * 1000)
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        var by: [String: RecapProvider] = [:]
        for r in records where r.ts >= from && r.ts <= nowMs {
            let day = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(r.ts) / 1000))
            guard let i = list.firstIndex(of: day) else { continue }
            var p = by[r.provider] ?? RecapProvider(provider: r.provider, spend: Array(repeating: 0, count: days), calls: Array(repeating: 0, count: days))
            p.spend[i] += ApiValue.worth(r.costUsd, r.apiValueUsd)
            p.calls[i] += 1
            by[r.provider] = p
        }
        let providers = by.values.sorted { ($0.totalSpend, $0.totalCalls, $1.provider) > ($1.totalSpend, $1.totalCalls, $0.provider) }
        // the feed is newest first: the last row still inside the window means older ones were cut
        let truncated = records.count >= recentCap && (records.last?.ts ?? 0) > from
        return Recap(days: list, providers: providers, truncated: truncated)
    }

    /// One column of the per-day chart (web UsagePage slotsOf): Today is 24 hours from byHour, else every
    /// day of the range, empty days included. A hub without byHour charts Today as its one day.
    public struct Slot: Sendable, Hashable {
        public var label: String
        public var bucket: UsageBucket
        public var future = false
    }

    public static func slots(_ s: UsageSummary, range: UsageRange, from: Int64, to: Int64, calendar: Calendar = .current) -> [Slot] {
        let toDate = Date(timeIntervalSince1970: Double(to) / 1000)
        if range == .today, let hours = s.byHour {
            // keys end "HH:00"
            let have = Dictionary(hours.map { (String($0.key.suffix(5).prefix(2)), $0) }, uniquingKeysWith: { a, _ in a })
            let nowHour = calendar.component(.hour, from: toDate)
            return (0..<24).map { h in
                let hh = h < 10 ? "0\(h)" : "\(h)"
                return Slot(label: hh, bucket: have[hh] ?? UsageBucket(key: hh), future: h > nowHour)
            }
        }
        let have = Dictionary(s.byDay.map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        var out: [Slot] = []
        var d = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(from) / 1000))
        while d <= toDate {
            let key = f.string(from: d)
            out.append(Slot(label: UsageWords.shortDay(key), bucket: have[key] ?? UsageBucket(key: key)))
            guard let next = calendar.date(byAdding: .day, value: 1, to: d) else { break }
            d = next
        }
        return out
    }
}

/// GET /api/usage/chats (core client ChatUsageDto): a top-level chat with its sessions rolled in.
public struct ChatUsage: Sendable, Hashable, Decodable, Identifiable {
    public var id: String { sessionId ?? kind + title }
    public var sessionId: String?
    public var title = ""
    /// chat, incognito or other
    public var kind = "chat"
    public var inputTokens: Int64 = 0
    public var outputTokens: Int64 = 0
    public var costUsd: Double = 0
    public var calls: Int64 = 0
    public var tokens: Int64 { inputTokens + outputTokens }

    private enum K: String, CodingKey { case id, title, kind, inputTokens, outputTokens, costUsd, calls }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sessionId = try? c.opt(.id)
        title = (try? c.or(.title, "")) ?? ""
        kind = (try? c.or(.kind, "chat")) ?? "chat"
        inputTokens = (try? c.or(.inputTokens, Int64(0))) ?? 0
        outputTokens = (try? c.or(.outputTokens, Int64(0))) ?? 0
        costUsd = (try? c.or(.costUsd, 0.0)) ?? 0
        calls = (try? c.or(.calls, Int64(0))) ?? 0
    }
}

public struct UsageByChat: Sendable, Hashable, Decodable {
    public var totalTokens: Int64 = 0
    public var chats: [ChatUsage] = []
    private enum K: String, CodingKey { case totalTokens, chats }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        totalTokens = (try? c.or(.totalTokens, Int64(0))) ?? 0
        chats = (try? c.or(.chats, [ChatUsage]())) ?? []
    }
}
