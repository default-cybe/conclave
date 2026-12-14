import Foundation

// Settings > Assistant (core assistant/types.ts AssistantSettingsDto; web settings/assistant.tsx): what
// reaches you and how, message hours and the time zone, the heartbeat with its checklist, and the
// nightly reflection. Every decoder is lenient: a field an older hub leaves out takes its default.

public struct AssistantSettings: Sendable, Hashable, Decodable {
    public struct Prefs: Sendable, Hashable, Decodable {
        public var tell: [String] = []
        public var never: [String] = []
        public var start = "09:00"
        public var end = "21:30"
        /// line, list or page
        public var how = "list"
        public var timezone: String?

        private struct Hours: Decodable { var start: String?; var end: String? }
        private enum K: String, CodingKey { case tell, never, hours, how, timezone }
        public init() {}
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            tell = (try? c.or(.tell, [String]())) ?? []
            never = (try? c.or(.never, [String]())) ?? []
            let h: Hours? = try? c.opt(.hours)
            start = h?.start ?? "09:00"
            end = h?.end ?? "21:30"
            how = (try? c.or(.how, "list")) ?? "list"
            timezone = try? c.opt(.timezone)
        }
    }

    public struct Zone: Sendable, Hashable, Decodable {
        public var zone = ""
        /// set, profile or hub
        public var source = "hub"
    }

    public struct Quiet: Sendable, Hashable, Decodable {
        public var now = false
        public var until: Int64?
    }

    public struct Run: Sendable, Hashable, Decodable {
        /// running, ok, error or skipped
        public var status = "ok"
        public var startedAt: Int64 = 0
        public var error: String?
        /// attention when it sent a message
        public var outcome: String?
    }

    public struct Today: Sendable, Hashable, Decodable {
        public var ran = 0
        public var skipped = 0
    }

    /// The heartbeat or the nightly reflection, as its routine.
    public struct Routine: Sendable, Hashable, Decodable {
        public var routineId: String?
        public var enabled = false
        public var nextRunAt: Int64?
        public var lastRun: Run?
        public var today = Today()
        public var checklist: String?

        private enum K: String, CodingKey { case routineId, enabled, nextRunAt, lastRun, today, checklist }
        public init() {}
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            routineId = try? c.opt(.routineId)
            enabled = (try? c.or(.enabled, false)) ?? false
            nextRunAt = try? c.opt(.nextRunAt)
            lastRun = try? c.opt(.lastRun)
            today = (try? c.or(.today, Today())) ?? Today()
            checklist = try? c.opt(.checklist)
        }
    }

    public var prefs = Prefs()
    public var timezone = Zone()
    public var quiet = Quiet()
    public var waiting = 0
    public var heartbeat = Routine()
    public var reflection = Routine()

    private enum K: String, CodingKey { case prefs, timezone, quiet, waiting, heartbeat, reflection }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        prefs = (try? c.or(.prefs, Prefs())) ?? Prefs()
        timezone = (try? c.or(.timezone, Zone())) ?? Zone()
        quiet = (try? c.or(.quiet, Quiet())) ?? Quiet()
        waiting = (try? c.or(.waiting, 0)) ?? 0
        heartbeat = (try? c.or(.heartbeat, Routine())) ?? Routine()
        reflection = (try? c.or(.reflection, Routine())) ?? Routine()
    }
}

public enum AssistantWords {
    /// "uni deadlines" per line; a leading "- " or "* " is dropped, blank lines go.
    public static func lines(_ s: String) -> [String] {
        s.split(separator: "\n").map { l in
            var t = l.trimmingCharacters(in: .whitespaces)
            if t.hasPrefix("- ") || t.hasPrefix("* ") { t.removeFirst(2) }
            return t.trimmingCharacters(in: .whitespaces)
        }.filter { !$0.isEmpty }
    }

    /// "09:00": two digit hours 00 to 23 and minutes 00 to 59.
    public static func validTime(_ s: String) -> Bool {
        let p = s.split(separator: ":")
        guard p.count == 2, p[0].count == 2, p[1].count == 2, let h = Int(p[0]), let m = Int(p[1]) else { return false }
        return (0...23).contains(h) && (0...59).contains(m)
    }

    /// What the routine last did (web RunRow): "2h ago, sent you a message. Today 3 ran, 9 skipped. Next 14:30."
    public static func run(_ r: AssistantSettings.Routine, now: Int64) -> String {
        let what: String
        if let run = r.lastRun {
            let ago = AppWords.ago(run.startedAt, now: now)
            switch run.status {
            case "skipped":
                var why = (run.error ?? "nothing new").lowercased()
                if why.hasSuffix(".") { why.removeLast() }
                what = "\(ago), skipped: \(why)."
            case "error": what = "\(ago), failed: \(run.error ?? "error")"
            case "running": what = "Running now."
            default: what = "\(ago), \(run.outcome == "attention" ? "sent you a message" : "ok")."
            }
        } else {
            what = r.routineId == nil ? "Off. Turning it on adds the routine." : "Has not run yet."
        }
        let today = r.today.ran + r.today.skipped > 0 ? " Today \(r.today.ran) ran, \(r.today.skipped) skipped." : ""
        let next = r.enabled ? r.nextRunAt.map { " Next " + Date(timeIntervalSince1970: Double($0) / 1000).formatted(date: .omitted, time: .shortened) + "." } ?? "" : ""
        return what + today + next
    }
}

extension ConclaveClient {
    public func assistantSettings() async throws -> AssistantSettings { try await get(["api", "assistant"]) }
    /// tell, never, hours {start,end}, how, timezone ("" clears it).
    public func setAssistantPrefs(_ patch: JSONObject) async throws -> AssistantSettings {
        try await send("PATCH", ["api", "assistant", "prefs"], JSONValue.object(patch))
    }
    public func setHeartbeat(_ body: JSONObject) async throws -> AssistantSettings {
        try await send("PUT", ["api", "assistant", "heartbeat"], JSONValue.object(body))
    }
    public func setReflection(enabled: Bool) async throws -> AssistantSettings {
        try await send("PUT", ["api", "assistant", "reflection"], JSONValue.object(["enabled": .bool(enabled)]))
    }
}
