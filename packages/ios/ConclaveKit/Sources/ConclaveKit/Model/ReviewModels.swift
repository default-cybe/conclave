import Foundation

// The Security review inbox (server GET /api/review/findings, PATCH /api/review/findings/:messageId).
// One row per finding notice: its session, project (device + cwd), state, place, and the owner's
// note and fix with the revision a save must name. Lenient: a missing field reads empty, never fails.

public enum ReviewState: String, WireEnum {
    case confirmed, partial, refuted
    /// An unknown state reads partial, as the finding card does.
    public static let fallback = ReviewState.partial
}

/// Closed by the owner, or by an agent he told to. Not the hunt's verdict, which is ReviewState.
public enum ReviewStatus: String, Sendable, Hashable { case open, fixed, dismissed }

public struct ReviewRow: Sendable, Hashable, Decodable, Identifiable {
    /// The finding notice's message id.
    public var id: String
    public var sessionId = ""
    public var sessionTitle = ""
    public var device = ""
    public var cwd = ""
    /// Epoch ms.
    public var createdAt: Int64 = 0
    public var title = ""
    public var state: ReviewState = .partial
    public var location = ""
    public var summary = ""
    public var note = ""
    public var fix = ""
    public var revision = 0
    public var status = ReviewStatus.open
    public var statusReason = ""
    /// What the hunt recorded, nil when it did not: the route that reaches it, its CWE, and high, medium or low.
    public var entry: String?
    public var cwe: String?
    public var severity: String?

    public init(id: String, sessionId: String = "", sessionTitle: String = "", device: String = "", cwd: String = "", createdAt: Int64 = 0,
                title: String = "", state: ReviewState = .partial, location: String = "", summary: String = "", note: String = "", fix: String = "", revision: Int = 0) {
        self.id = id
        self.sessionId = sessionId
        self.sessionTitle = sessionTitle
        self.device = device
        self.cwd = cwd
        self.createdAt = createdAt
        self.title = title
        self.state = state
        self.location = location
        self.summary = summary
        self.note = note
        self.fix = fix
        self.revision = revision
    }

    private enum K: String, CodingKey { case id, sessionId, sessionTitle, device, cwd, createdAt, title, state, location, summary, note, fix, revision, status, statusReason, entry, cwe, severity }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        sessionId = (try? c.or(.sessionId, "")) ?? ""
        sessionTitle = (try? c.or(.sessionTitle, "")) ?? ""
        device = (try? c.or(.device, "")) ?? ""
        cwd = (try? c.or(.cwd, "")) ?? ""
        createdAt = (try? c.or(.createdAt, Int64(0))) ?? 0
        title = (try? c.or(.title, "")) ?? ""
        state = (try? c.or(.state, ReviewState.partial)) ?? .partial
        location = (try? c.or(.location, "")) ?? ""
        summary = (try? c.or(.summary, "")) ?? ""
        note = (try? c.or(.note, "")) ?? ""
        fix = (try? c.or(.fix, "")) ?? ""
        revision = (try? c.or(.revision, 0)) ?? 0
        status = ReviewStatus(rawValue: (try? c.or(.status, "")) ?? "") ?? .open
        statusReason = (try? c.or(.statusReason, "")) ?? ""
        entry = try? c.opt(.entry)
        cwe = try? c.opt(.cwe)
        severity = try? c.opt(.severity)
    }

    /// The project: one device and folder. Two hubs' devices never share an id, so device + cwd is unique.
    public var projectKey: String { device + "\u{1F}" + cwd }
}

/// One page, newest first; `next` reads the page after it.
public struct ReviewPage: Sendable, Hashable, Decodable {
    public var items: [ReviewRow] = []
    public var next: String?

    public init(items: [ReviewRow] = [], next: String? = nil) {
        self.items = items
        self.next = next
    }

    private enum K: String, CodingKey { case items, next }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        // one bad row drops itself, not the page; a row needs an id and a session
        let raw = (try? c.or(.items, [JSONValue]())) ?? []
        items = raw.compactMap { v in (try? JSONEncoder().encode(v)).flatMap { try? JSONDecoder().decode(ReviewRow.self, from: $0) } }
            .filter { !$0.id.isEmpty && !$0.sessionId.isEmpty }
        next = try? c.opt(.next)
        if next?.isEmpty == true { next = nil }
    }
}

/// PATCH body: the whole note and fix, and the revision they were written on.
public struct ReviewPatch: Sendable, Hashable, Encodable {
    public var note: String
    public var fix: String
    public var revision: Int
    /// open, fixed or dismissed; nil leaves it as it is.
    public var status: String?
    /// Needed to dismiss.
    public var statusReason: String?

    public init(note: String, fix: String, revision: Int, status: ReviewStatus? = nil, statusReason: String? = nil) {
        self.note = note
        self.fix = fix
        self.revision = revision
        self.status = status?.rawValue
        self.statusReason = statusReason
    }

    /// The hub's cap per field, in UTF-16 units as the server counts them.
    public static let maxChars = 4000
    public static let maxReason = 500
}
