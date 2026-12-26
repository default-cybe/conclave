import Foundation

/// Settings > Appearance on this device (web settings/app.tsx AppearanceSection, lib/textSize.ts).
public enum AppearanceWords {
    public static let textSizes: [(String, String)] = [("small", "Small"), ("default", "Default"), ("large", "Large"), ("larger", "Larger")]

    /// Dynamic Type steps from the size the device reads at, close to the web's 0.875, 1, 1.125 and 1.25.
    public static func textSteps(_ v: String) -> Int { ["small": -1, "large": 1, "larger": 2][v] ?? 0 }

    /// Compact is one step smaller everywhere (the web's 13 px body against 15).
    public static func densitySteps(_ v: String) -> Int { v == "compact" ? -1 : 0 }

    /// Reduce motion: System, On or Off (web settings/app.tsx, Android motion).
    public static let motions: [(String, String)] = [("system", "System"), ("on", "On"), ("off", "Off")]

    /// The stored choice; the old Boolean key ("reduceMotion" true) counts as On, else System.
    public static func motion(_ stored: String?, legacy: Bool) -> String {
        if let s = stored, motions.contains(where: { $0.0 == s }) { return s }
        return legacy ? "on" : "system"
    }

    /// Whether motion is reduced: only System reads the OS setting, so Off moves even when iOS asks for less.
    public static func reduceMotion(_ choice: String, system: Bool) -> Bool {
        switch choice {
        case "on": true
        case "off": false
        default: system
        }
    }

    /// Security, Canvas and Meetings: shown or hidden for this account on every device (home/modes.tsx MODE_WORDS).
    public static let modes: [(key: String, label: String, line: String)] = [
        ("security", "Security", "For security research: scoped hunts, recon, findings."),
        ("canvas", "Canvas", "Build programs and workflows as blocks."),
        ("meetings", "Meetings", "Live transcripts, answers and notes for your calls."),
    ]

    /// Brand colors of the makers that publish one (@lobehub/icons *-color); the rest stay in the text's color.
    public static let brandColors: [String: UInt32] = [
        "anthropic": 0xD97757, "google": 0x3186FF, "gemini": 0x3186FF, "deepseek": 0x4D6BFE,
        "qwen": 0x6F69F7, "mistral": 0xFA500F, "meta": 0x0082FB,
    ]
}

/// GET /api/audit: one thing a person or a session did (core types.ts AuditEntry).
public struct AuditEntry: Sendable, Hashable, Codable, Identifiable {
    public var id = ""
    public var ts: Double = 0
    public var sessionId: String?
    public var device: String?
    public var actor = ""
    public var action = ""
    public var detail = ""

    public init(id: String, ts: Double, sessionId: String? = nil, device: String? = nil, actor: String, action: String, detail: String) {
        self.id = id
        self.ts = ts
        self.sessionId = sessionId
        self.device = device
        self.actor = actor
        self.action = action
        self.detail = detail
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.or(.id, "")
        ts = try c.or(.ts, 0)
        sessionId = try c.opt(.sessionId)
        device = try c.opt(.device)
        actor = try c.or(.actor, "")
        action = try c.or(.action, "")
        detail = try c.or(.detail, "")
    }
}

/// The audit log's filters and its CSV (web settings/app.tsx AuditSection).
public enum AuditLog {
    public static func filter(_ rows: [AuditEntry], device: String?, session: String?) -> [AuditEntry] {
        rows.filter { (device == nil || $0.device == device) && (session == nil || $0.sessionId == session) }
    }

    /// The devices and sessions that appear, first seen first.
    public static func ids(_ rows: [AuditEntry], _ key: KeyPath<AuditEntry, String?>) -> [String] {
        var seen = Set<String>()
        return rows.compactMap { $0[keyPath: key] }.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// "Kai · phone" reads "Kai, phone", as on the web.
    public static func actor(_ a: String) -> String {
        a.replacingOccurrences(of: #"\s*·\s*"#, with: ", ", options: .regularExpression)
    }

    public static func csv(_ rows: [AuditEntry], session: (String?) -> String, device: (String?) -> String) -> String {
        let esc = { (v: String) -> String in
            v.contains(where: { $0 == "\"" || $0 == "," || $0 == "\n" }) ? "\"" + v.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : v
        }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let lines = rows.map { r in
            [iso.string(from: Date(timeIntervalSince1970: r.ts / 1000)), r.actor, r.action, r.detail, device(r.device), session(r.sessionId)].map(esc).joined(separator: ",")
        }
        return (["time,actor,action,detail,device,session"] + lines).joined(separator: "\n")
    }
}

/// GET /api/notify/devices: a browser or web app the hub sends Web Push to.
public struct NotifyDevice: Sendable, Hashable, Codable, Identifiable {
    public var id = ""
    public var name: String?
    public var createdAt: Double?

    public init(id: String, name: String? = nil, createdAt: Double? = nil) {
        self.id = id
        self.name = name
        self.createdAt = createdAt
    }
}

/// Settings > Notifications (web notifications.tsx NOTIFY_EVENTS): each event with what it covers.
public enum NotifyWords {
    public static let events: [(key: String, label: String, help: String)] = [
        ("approvalNeeded", "Approvals and questions", "A session is waiting on you. Answer from the notification or the Inbox."),
        ("errors", "Failures", "A session, a routine or an account failed."),
        ("stuck", "Stuck sessions", "A running session made no progress for 5 minutes, or one tool failed the same way 3 times. Stop it or keep waiting from the Inbox."),
        ("fileConflict", "File conflicts", "Two chats edited the same file within 10 minutes. Both are linked from the Inbox."),
        ("limitReset", "Budgets and saved resets", "A budget you set is nearly or fully spent, or a saved reset was used. A plan at its limit does not notify you."),
        ("routineDone", "Routine finished", "Each routine run, with its summary. A routine can turn this off for itself."),
        ("updates", "Updates", "The hub updated itself, or an update failed or was rolled back."),
        ("sessionDone", "Session finished", "A session finished its turn while you were away."),
        ("friendMessage", "Friends", "A note or a request from a friend, a friend's hub with a new key, a note that could not be delivered."),
    ]

    public static let holds: [(String, String)] = [("0", "Never"), ("60", "1 min"), ("300", "5 min")]
}

/// Settings > Usage fallback (web usage-fallback.tsx moveItem): a list with one item moved, the same list past either end.
public enum ListMove {
    public static func move<T>(_ list: [T], _ from: Int, _ to: Int) -> [T] {
        guard from != to, list.indices.contains(from), list.indices.contains(to) else { return list }
        var out = list
        let x = out.remove(at: from)
        out.insert(x, at: to)
        return out
    }
}

extension ConclaveClient {
    /// GET /api/audit?limit= (owner only).
    public func audit(limit: Int = 500) async throws -> [AuditEntry] { try await get(["api", "audit"], query: [("limit", String(limit))]) }

    public func notifyDevices() async throws -> [NotifyDevice] { try await get(["api", "notify", "devices"]) }

    public func removeNotifyDevice(_ id: String) async throws { try await sendUnit("DELETE", ["api", "notify", "devices", id]) }
}
