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
        timeout = r.timeoutMin.map { String(Int($0)) } ?? ""
        cost = r.maxCostUsd.map { $0 == $0.rounded() ? String(Int($0)) : String($0) } ?? ""
    }

    /// The fields as the hub reads them: "" clears a field on update (core routines.ts cleanExtra).
    public var body: JSONObject {
        var o: JSONObject = [
            "mode": .string(mode), "sessionPolicy": .string(sessionPolicy), "enabled": .bool(enabled), "notify": .string(notify),
            "onApproval": .string(onApproval), "timezone": .string(timezone), "model": .string(model),
            "allow": .array(Self.rules(allow).map(JSONValue.string)), "deny": .array(Self.rules(deny).map(JSONValue.string)),
            "precheck": .string(precheck.trimmingCharacters(in: .whitespacesAndNewlines)),
        ]
        o["timeoutMin"] = Double(timeout).flatMap { $0 > 0 ? JSONValue.number($0) : nil } ?? .string("")
        o["maxCostUsd"] = Double(cost).flatMap { $0 > 0 ? JSONValue.number($0) : nil } ?? .string("")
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
    public struct Mark: Sendable, Hashable, Identifiable {
        public var id: String
        public var at: Int64
        /// false: the last run, today; true: the next one, later today
        public var scheduled: Bool
        public var name: String
    }

    /// shortcut: one mark per routine from lastRunAt and nextRunAt (the web expands every cron time and
    /// loads each routine's runs); upgrade with a cron reader in ConclaveKit.
    public static func marks(_ routines: [Routine], now: Int64, calendar: Calendar = .current) -> [Mark] {
        let start = Int64(calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000)).timeIntervalSince1970 * 1000)
        let end = start + 86_400_000
        var out: [Mark] = []
        for r in routines where r.enabled {
            if let t = r.lastRunAt, t >= start, t <= now { out.append(Mark(id: "\(r.id):last", at: t, scheduled: false, name: r.name)) }
            if let t = r.nextRunAt, t > now, t < end { out.append(Mark(id: "\(r.id):\(t)", at: t, scheduled: true, name: r.name)) }
        }
        return out.sorted { $0.at < $1.at }
    }

    /// Where a time sits on today's axis, 0 to 1.
    public static func fraction(_ t: Int64, now: Int64, calendar: Calendar = .current) -> Double {
        let start = calendar.startOfDay(for: Date(timeIntervalSince1970: Double(now) / 1000)).timeIntervalSince1970 * 1000
        return min(1, max(0, (Double(t) - start) / 86_400_000))
    }
}
