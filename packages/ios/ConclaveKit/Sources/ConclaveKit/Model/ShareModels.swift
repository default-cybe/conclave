import Foundation

// Shares between friends' hubs (core client/friends.ts; Android friends/SharesScreen.kt, logic/ShareWords.kt).
// Nothing a friend sends is fetched before the owner accepts it.

public struct ShareSummary: Sendable, Hashable, Decodable {
    public struct Code: Sendable, Hashable, Decodable {
        public var kind = "diff"
        public var files = 0
    }

    public var messages = 0
    public var code: Code?

    public init(messages: Int = 0, code: Code? = nil) {
        self.messages = messages
        self.code = code
    }

    private enum K: String, CodingKey { case messages, code }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        messages = try c.or(.messages, 0)
        code = try? c.opt(.code)
    }
}

/// GET /api/shares/received.
public struct ReceivedShare: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var friendName = ""
    /// chat or session
    public var kind = "session"
    public var title = ""
    public var note: String?
    public var revision = 1
    public var updateWaiting = false
    public var summary = ShareSummary()
    /// offered, fetching, accepted, declined, revoked or expired
    public var state = "offered"
    public var receivedAt: Int64 = 0
    public var expiresAt: Int64?
    public var error: String?

    public init(id: String, friendName: String = "", state: String = "offered", receivedAt: Int64 = 0) {
        self.id = id
        self.friendName = friendName
        self.state = state
        self.receivedAt = receivedAt
    }

    private enum K: String, CodingKey { case id, friendName, kind, title, note, revision, updateWaiting, summary, state, receivedAt, expiresAt, error }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        friendName = try c.or(.friendName, "")
        kind = try c.or(.kind, "session")
        title = try c.or(.title, "")
        note = try? c.opt(.note)
        revision = try c.or(.revision, 1)
        updateWaiting = try c.or(.updateWaiting, false)
        summary = (try? c.or(.summary, ShareSummary())) ?? ShareSummary()
        state = try c.or(.state, "offered")
        receivedAt = try c.or(.receivedAt, 0)
        expiresAt = try? c.opt(.expiresAt)
        error = try? c.opt(.error)
    }
}

/// GET /api/shares/sent.
public struct SentShare: Sendable, Hashable, Decodable, Identifiable {
    public struct Recipient: Sendable, Hashable, Decodable {
        public var friendName = ""
        /// sent, delivered, accepted, failed, expired or revoked
        public var state = "sent"
        public var acceptedRevision: Int?
        public var lastError: String?
    }

    public var id: String
    public var sessionId = ""
    public var kind = "session"
    public var title = ""
    public var revision = 1
    /// active or revoked
    public var state = "active"
    public var summary = ShareSummary()
    public var updatedAt: Int64 = 0
    public var recipients: [Recipient] = []

    private enum K: String, CodingKey { case id, sessionId, kind, title, revision, state, summary, updatedAt, recipients }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        sessionId = try c.or(.sessionId, "")
        kind = try c.or(.kind, "session")
        title = try c.or(.title, "")
        revision = try c.or(.revision, 1)
        state = try c.or(.state, "active")
        summary = (try? c.or(.summary, ShareSummary())) ?? ShareSummary()
        updatedAt = try c.or(.updatedAt, 0)
        recipients = (try? c.or(.recipients, [Recipient]())) ?? []
    }
}

public enum ShareWords {
    private static func plural(_ n: Int, _ w: String) -> String { "\(n) \(w)\(n == 1 ? "" : "s")" }

    /// "Session, 42 messages, diff 12 files".
    public static func summary(_ kind: String, _ s: ShareSummary) -> String {
        let code = s.code.map { ", \($0.kind == "diff" ? "diff" : "git bundle") \(plural($0.files, "file"))" } ?? ""
        return "\(kind == "chat" ? "Chat" : "Session"), \(plural(s.messages, "message"))\(code)"
    }

    /// Waits for the owner: offered, or a new revision of an accepted one.
    public static func waiting(_ s: ReceivedShare) -> Bool { s.state == "offered" || (s.state == "accepted" && s.updateWaiting) }

    /// Waiting first, then newest.
    public static func receivedOrder(_ list: [ReceivedShare]) -> [ReceivedShare] {
        list.sorted { (waiting($0) ? 0 : 1, -$0.receivedAt) < (waiting($1) ? 0 : 1, -$1.receivedAt) }
    }

    /// Out first, then newest.
    public static func sentOrder(_ list: [SentShare]) -> [SentShare] {
        list.sorted { ($0.state == "active" ? 0 : 1, -$0.updatedAt) < ($1.state == "active" ? 0 : 1, -$1.updatedAt) }
    }

    /// How a share from a friend stands: the word, its tone, and the line under it.
    public static func received(_ s: ReceivedShare, now: Int64) -> (String, Providers.Tone, String?) {
        let who = s.friendName
        let err = s.error.map { " " + $0 } ?? ""
        switch s.state {
        case "offered":
            let days = s.expiresAt.map { Int((Double($0 - now) / 86_400_000).rounded()) }
            let when = days.map { $0 <= 0 ? "today" : $0 == 1 ? "tomorrow" : "in \($0) days" }
            return ("Waiting for you", .warn, "Nothing is fetched until you accept." + (when.map { " It expires \($0)." } ?? "") + err)
        case "fetching": return ("Fetching", .dim, "Fetching it from \(who)'s hub and checking the signature.")
        case "accepted":
            return s.updateWaiting ? ("Revision \(s.revision) waits", .warn, "\(who) sent a new revision. Accept it to fetch it." + err) : ("Accepted", .ok, s.error)
        case "declined": return ("Declined", .dim, "\(who)'s hub is not told. You can still accept it.")
        case "revoked": return ("Unsent", .dim, "\(who) unsent it. Their hub asked yours to delete its copy, and it did. Forks and handoffs you made stay yours.")
        case "expired": return ("Expired", .dim, "It was not accepted in 30 days. Ask \(who) to send it again.")
        default: return (s.state.capitalized, .dim, nil)
        }
    }

    /// How one friend has a share this hub sent.
    public static func recipient(_ r: SentShare.Recipient, _ share: SentShare) -> (String, Providers.Tone, String?) {
        if share.state == "revoked" || r.state == "revoked" { return ("Unsent", .dim, "\(r.friendName)'s hub is asked to delete its copy.") }
        switch r.state {
        case "accepted":
            if let a = r.acceptedRevision, a < share.revision { return ("Accepted revision \(a)", .ok, "Revision \(share.revision) waits for \(r.friendName).") }
            return ("Accepted", .ok, nil)
        case "delivered": return ("Delivered", .dim, "Waiting for \(r.friendName) to accept.")
        case "sent": return r.lastError.map { ("Not delivered yet", .warn, $0) } ?? ("Sending", .dim, nil)
        case "failed": return ("Not delivered", .fault, r.lastError ?? "\(r.friendName)'s hub could not be reached for 7 days.")
        case "expired": return ("Expired", .dim, "\(r.friendName) did not accept it in 30 days.")
        default: return (r.state.capitalized, .dim, nil)
        }
    }

    public static func acceptLabel(_ s: ReceivedShare) -> String { s.updateWaiting ? "Accept revision \(s.revision)" : "Accept" }
}

extension ConclaveClient {
    public func receivedShares() async throws -> [ReceivedShare] { try await get(["api", "shares", "received"]) }
    public func sentShares() async throws -> [SentShare] { try await get(["api", "shares", "sent"]) }
    public func acceptShare(_ id: String) async throws -> ReceivedShare { try await call("POST", ["api", "shares", "received", id, "accept"]) }
    public func declineShare(_ id: String) async throws -> ReceivedShare { try await call("POST", ["api", "shares", "received", id, "decline"]) }
    public func unsendShare(_ id: String) async throws -> SentShare { try await call("DELETE", ["api", "shares", "sent", id]) }
}
