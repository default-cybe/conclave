import Foundation

/// The routine editor's other fields and words (web features/routines/RoutineEditor.tsx): Mode, Sessions,
/// Time zone, Active, Model, Notify, Needs approval, the allow and deny rules, Before it runs, Limits.
public struct RoutineForm: Sendable, Hashable {
    public var mode = "agent"
    public var sessionPolicy = "new"
    /// "" is the hub's zone.
    public var timezone = ""
    public var enabled = true
    /// "" uses the agent's model.
    public var model = ""
    public var notify = "on_error"
    public var onApproval = "deny"
    /// One rule per line, as typed.
    public var allow = ""
    public var deny = ""
    public var precheck = ""
    /// Minutes and dollars as typed; empty is no limit.
    public var timeout = ""
    public var cost = ""

    public init() {}

    public init(_ r: Routine) {
        mode = r.mode
        sessionPolicy = r.sessionPolicy
        timezone = r.timezone ?? ""
        enabled = r.enabled
        model = r.model ?? ""
        notify = r.notify
        onApproval = r.onApproval ?? "deny"
        allow = r.allow.joined(separator: "\n")
        deny = r.deny.joined(separator: "\n")
        precheck = r.precheck ?? ""
        timeout = r.timeoutMin.map(Self.plain) ?? ""
        cost = r.maxCostUsd.map(Self.plain) ?? ""
    }

    /// 15 or 0.5, never cut to a whole number.
    static func plain(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(v) }

    /// The hub's ceilings for the limits (core routines.ts cleanExtra).
    static let maxTimeout = 1440.0, maxCost = 1000.0

    /// A limit as typed: nil for empty, a number for "0.5" or a decimal-pad "2,50", .nan when it does not read.
    static func limit(_ text: String, _ locale: Locale) -> Double? {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return nil }
        if let v = Double(t) { return v }
        let f = NumberFormatter()
        f.locale = locale
        f.numberStyle = .decimal
        return f.number(from: t)?.doubleValue ?? .nan
    }

    /// Why the limits cannot be saved, nil when they can (the hub takes above 0, at most 1440 min and $1000).
    public func limitError(locale: Locale = .current) -> String? {
        for (text, max, word) in [(timeout, Self.maxTimeout, "The timeout"), (cost, Self.maxCost, "The cost limit")] {
            guard let v = Self.limit(text, locale) else { continue }
            if !(v > 0 && v <= max) { return "\(word) must be a number above 0 and at most \(Self.plain(max)), or empty for no limit." }
        }
        return nil
    }

    /// The fields as the hub reads them: "" clears a field on update (core routines.ts cleanExtra). A limit
    /// that does not read is left out, so the hub keeps the old one; Save is off while limitError says why.
    public func body(locale: Locale = .current) -> JSONObject {
        var o: JSONObject = [
            "mode": .string(mode), "sessionPolicy": .string(sessionPolicy), "enabled": .bool(enabled), "notify": .string(notify),
            "onApproval": .string(onApproval), "timezone": .string(timezone), "model": .string(model),
            "allow": .array(Self.rules(allow).map(JSONValue.string)), "deny": .array(Self.rules(deny).map(JSONValue.string)),
            "precheck": .string(precheck.trimmingCharacters(in: .whitespacesAndNewlines)),
        ]
        for (k, text, max) in [("timeoutMin", timeout, Self.maxTimeout), ("maxCostUsd", cost, Self.maxCost)] {
            guard let v = Self.limit(text, locale) else { o[k] = .string(""); continue }
            if v > 0 && v <= max { o[k] = .number(v) }
        }
        return o
    }

    /// What Save sends: name, place and schedule with the form's fields. On update a cleared folder or
    /// model goes as null, which the hub removes ("" would reach the session as the folder or model);
    /// a new routine leaves them out.
    public func saveBody(name: String, schedule: String, prompt: String, agent: String, device: String, cwd: String, update: Bool, locale: Locale = .current) -> JSONObject {
        var o = body(locale: locale)
        for (k, v) in ["name": name.trimmingCharacters(in: .whitespaces), "schedule": schedule, "prompt": prompt, "agent": agent, "device": device] { o[k] = .string(v) }
        let folder = cwd.trimmingCharacters(in: .whitespaces)
        let cleared: JSONValue? = update ? .null : nil
        o["cwd"] = folder.isEmpty ? cleared : JSONValue.string(folder)
        o["model"] = model.isEmpty ? cleared : JSONValue.string(model)
        return o
    }

    /// Rules one per line: trimmed, blanks and repeats dropped (web cleanRules).
    public static func rules(_ text: String) -> [String] {
        var seen = Set<String>()
        return text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    public static let modes: [(value: String, label: String, help: String)] = [
        ("agent", "Agent", "Uses tools and works until done."),
        ("chat", "Chat", "Answers without tools."),
        ("jury", "Jury", "Several models answer and a judge decides."),
    ]

    /// Post into the Assistant chat is left out for a watch, as save refuses it.
    public static func sessions(watch: Bool) -> [(value: String, label: String)] {
        [("new", "New each run"), ("reuse", "Keep one session")] + (watch ? [] : [("home", "Post into the Assistant chat")])
    }

    public static func sessionHelp(_ p: String) -> String {
        switch p {
        case "reuse": "Every run adds to the same session, so it remembers earlier runs."
        case "home": "Each run posts its prompt and answer into your Assistant chat. A webhook run still gets its own session."
        default: "Each run starts clean and shows up as its own session."
        }
    }

    public static let notifyOptions: [(value: String, label: String)] = [("on_error", "On failure"), ("on_attention", "On problems"), ("always", "Always"), ("never", "Never")]

    public static func notifyHelp(_ n: String) -> String {
        switch n {
        case "on_attention": "When a run fails, or its reply starts with STATUS: attention or STATUS: problem."
        case "always": "After every run, with the first lines of the reply."
        case "never": "Runs stay in the history."
        default: "When a run fails."
        }
    }

    public static func approvalHelp(_ v: String) -> String {
        v == "wait"
            ? "A scheduled run waits until you approve or deny the call. Later runs are skipped while it waits."
            : "A scheduled run refuses the call, lists it on the run and goes on. Run now still asks you."
    }

    public static let zones = ["UTC", "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Amsterdam", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney"]

    /// web webhookUrl: a POST here runs the routine now.
    public static func webhook(_ r: Routine, hub: String) -> String {
        let base = hub.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        return "curl -X POST '\(base)/api/routines/\(r.id)/trigger\(r.webhookSecret.map { "?secret=\($0)" } ?? "")'"
    }
}

/// The 24-hour day axis over the routine list (web components/routines/DayAxis.tsx dayMarks).
public enum RoutineDay {
    public enum Kind: Sendable, Hashable { case done, failed, running, scheduled, tick }

    public struct Mark: Sendable, Hashable, Identifiable {
        public var id: String
        public var at: Int64
        public var kind: Kind
        public var name: String
    }

    /// Interval routines at or under this many minutes are drawn as ticks.
    static let tickMaxMin: Int64 = 180

    /// Today's runs filled, the rest of today's schedule hollow, short interval routines as ticks.
    /// `runs` is each routine's loaded runs; a routine without them shows its last run if it was today.
    public static func marks(_ routines: [Routine], runs: [String: [RoutineRun]] = [:], now: Int64, calendar: Calendar = .current) -> [Mark] {
        let start = dayStart(now, calendar)
        var out: [Mark] = []
        for r in routines where r.enabled {
            let list = (runs[r.id] ?? []).filter { $0.startedAt >= start && $0.startedAt <= now }
            if let every = everyMs(r.schedule), every <= tickMaxMin * 60_000 {
                for t in scheduled(r, now: now, calendar: calendar) { out.append(Mark(id: "\(r.id):\(t)", at: t, kind: .tick, name: r.name)) }
                for run in list where run.status == "error" { out.append(Mark(id: run.id, at: run.startedAt, kind: .failed, name: r.name)) }
                continue
            }
            for run in list { out.append(Mark(id: run.id, at: run.startedAt, kind: run.status == "error" ? .failed : run.status == "running" ? .running : .done, name: r.name)) }
            if runs[r.id] == nil, let t = r.lastRunAt, t >= start, t <= now { out.append(Mark(id: "\(r.id):last", at: t, kind: .done, name: r.name)) }
            for t in scheduled(r, now: now, calendar: calendar) where t > now { out.append(Mark(id: "\(r.id):\(t)", at: t, kind: .scheduled, name: r.name)) }
        }
        return out.sorted { $0.at < $1.at }
    }

    /// A routine's times on the local day of `now`. Cron and @once read in the routine's own zone (its
    /// day can start on the day before or after this one); @every follows its last or next run.
    public static func scheduled(_ r: Routine, now: Int64, calendar: Calendar = .current) -> [Int64] {
        if everyMs(r.schedule) != nil { return occurrencesToday(r.schedule, now: now, anchor: r.nextRunAt ?? r.lastRunAt, calendar: calendar) }
        guard let tz = r.timezone.flatMap(TimeZone.init(identifier:)), tz != calendar.timeZone else {
            return occurrencesToday(r.schedule, now: now, anchor: r.nextRunAt, calendar: calendar)
        }
        var zoned = calendar
        zoned.timeZone = tz
        let start = dayStart(now, calendar), end = start + 86_400_000
        // the local day overlaps at most two of the zone's days: the ones holding its first and last ms
        return Set([start, end - 1].flatMap { occurrencesToday(r.schedule, now: $0, calendar: zoned) }).filter { $0 >= start && $0 < end }.sorted()
    }

    /// When a routine's runs were last read, and what the routine looked like then.
    public struct RunsRead: Sendable, Hashable {
        public var stamp: String
        public var at: Int64
        public init(stamp: String, at: Int64) { self.stamp = stamp; self.at = at }
    }

    /// What changes when a routine runs or is edited.
    public static func stamp(_ r: Routine) -> String { "\(r.lastRunAt ?? 0) \(r.nextRunAt ?? 0) \(r.enabled) \(r.timezone ?? "") \(r.schedule)" }

    /// The routines whose runs to read again (web loadRuns on each run event): never read, changed since,
    /// a run still running, or a scheduled time passed since the last read.
    public static func runsToLoad(_ routines: [Routine], runs: [String: [RoutineRun]], read: [String: RunsRead], now: Int64, calendar: Calendar = .current) -> [String] {
        routines.filter { r in
            guard let seen = read[r.id], seen.stamp == stamp(r) else { return true }
            if runs[r.id]?.contains(where: { $0.status == "running" }) == true { return true }
            return r.enabled && scheduled(r, now: now, calendar: calendar).contains { $0 > seen.at && $0 <= now }
        }.map(\.id)
    }

    static func dayStart(_ now: Int64, _ calendar: Calendar) -> Int64 {
        Int64(calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000)).timeIntervalSince1970 * 1000)
    }

    /// "@every 30m" in ms (web lib/schedule.ts everyMs).
    public static func everyMs(_ schedule: String) -> Int64? {
        let s = schedule.trimmingCharacters(in: .whitespaces)
        guard s.hasPrefix("@every"), s.dropFirst(6).first?.isWhitespace == true else { return nil }
        let v = s.dropFirst(6).filter { !$0.isWhitespace }
        guard let unit = v.last, let n = Int64(v.dropLast()), n >= 0 else { return nil }
        let ms: [Character: Int64] = ["s": 1000, "m": 60_000, "h": 3_600_000, "d": 86_400_000]
        return ms[unit].map { n * $0 }
    }

    /// One cron field as its set of values, nil when it does not parse (web parseField).
    static func field(_ spec: Substring, _ lo0: Int, _ hi0: Int) -> Set<Int>? {
        var out = Set<Int>()
        for part in spec.split(separator: ",", omittingEmptySubsequences: false) {
            let rs = part.split(separator: "/", omittingEmptySubsequences: false)
            let step = rs.count > 1 ? Int(rs[1]) ?? 0 : 1
            var lo = lo0, hi = hi0
            if rs[0] != "*" {
                let ab = rs[0].split(separator: "-", omittingEmptySubsequences: false)
                guard let a = Int(ab[0]) else { return nil }
                lo = a
                hi = ab.count > 1 ? Int(ab[1]) ?? (rs.count > 1 ? hi0 : a) : (rs.count > 1 ? hi0 : a)
            }
            guard lo >= lo0, hi <= hi0, step > 0 else { return nil }
            if lo <= hi { for i in stride(from: lo, through: hi, by: step) { out.insert(i) } }
        }
        return out
    }

    /// Every time a schedule fires on the local day that holds `now` (web occurrencesToday): 5 field
    /// cron, "@every" aligned to `anchor`, or "@once <date>".
    public static func occurrencesToday(_ schedule: String, now: Int64, anchor: Int64? = nil, calendar: Calendar = .current) -> [Int64] {
        let start = dayStart(now, calendar)
        let end = start + 86_400_000
        let s = schedule.trimmingCharacters(in: .whitespaces)
        if let every = everyMs(s), every > 0 {
            let base = anchor ?? start
            var t = base - Int64((Double(base - start) / Double(every)).rounded(.down)) * every
            var out: [Int64] = []
            while t < end, out.count < 2000 { if t >= start { out.append(t) }; t += every }
            return out
        }
        if s.hasPrefix("@once") {
            let iso = s.dropFirst(5).trimmingCharacters(in: .whitespaces)
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = calendar.timeZone
            var d: Date?
            for fmt in ["yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd"] where d == nil { f.dateFormat = fmt; d = f.date(from: iso) }
            if d == nil { d = ISO8601DateFormatter().date(from: iso) }
            guard let d else { return [] }
            let t = Int64(d.timeIntervalSince1970 * 1000)
            return t >= start && t < end ? [t] : []
        }
        let f = s.split(whereSeparator: { $0 == " " || $0 == "\t" })
        guard f.count == 5, let minute = field(f[0], 0, 59), let hour = field(f[1], 0, 23), let dom = field(f[2], 1, 31),
              let month = field(f[3], 1, 12), let dow = field(Substring(f[4].replacingOccurrences(of: "7", with: "0")), 0, 6) else { return [] }
        let c = calendar.dateComponents([.month, .day, .weekday], from: Date(timeIntervalSince1970: Double(start) / 1000))
        guard let m = c.month, let dd = c.day, let wd = c.weekday, month.contains(m), dom.contains(dd), dow.contains(wd - 1) else { return [] }
        return hour.sorted().flatMap { h in minute.sorted().map { start + Int64(h) * 3_600_000 + Int64($0) * 60_000 } }
    }

    /// Where a time sits on today's axis, 0 to 1.
    public static func fraction(_ t: Int64, now: Int64, calendar: Calendar = .current) -> Double {
        let start = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000)).timeIntervalSince1970 * 1000
        return min(1, max(0, (Double(t) - start) / 86_400_000))
    }
}
