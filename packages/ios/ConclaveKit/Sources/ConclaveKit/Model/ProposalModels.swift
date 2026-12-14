import Foundation

// Calendar and mail proposals the owner approves (core pim/types.ts ProposalDto; web home/proposals.tsx,
// proposalWords.ts). Approve writes it once; Decline tells the assistant no.

public struct Proposal: Sendable, Hashable, Decodable, Identifiable {
    public struct Event: Sendable, Hashable, Decodable {
        public var title = ""
        public var start: Int64 = 0
        public var end: Int64 = 0
        public var allDay = false
        public var calendar = ""
        public var account = ""
        public var location: String?
        public var description: String?
        public var attendees: [String]?
        public var project: String?
        /// server or none
        public var invites: String?
    }

    public struct Before: Sendable, Hashable, Decodable {
        public var title = ""
        public var start: Int64 = 0
        public var end: Int64 = 0
        public var allDay = false
    }

    public struct Mail: Sendable, Hashable, Decodable {
        public var account = ""
        public var from = ""
        public var to: [String] = []
        public var cc: [String] = []
        public var subject = ""
        public var body = ""
    }

    public var id: String
    /// event or mail
    public var kind = "event"
    /// create, update, delete, draft or send
    public var action = "create"
    /// pending, applied, declined or failed
    public var status = "pending"
    public var summary = ""
    public var sessionId: String?
    public var event: Event?
    public var before: Before?
    public var mail: Mail?
    public var error: String?
}

public enum ProposalWords {
    public static func question(_ p: Proposal) -> String {
        if p.kind == "mail" { return p.action == "send" ? "Send this message?" : "Save this draft?" }
        let cal = p.event?.calendar ?? "the calendar"
        switch p.action {
        case "create": return "Add to \(cal)?"
        case "update": return "Change in \(cal)?"
        default: return "Delete from \(cal)?"
        }
    }

    public static func approve(_ p: Proposal) -> String {
        if p.kind == "mail" { return p.action == "send" ? "Send" : "Save draft" }
        return p.action == "delete" ? "Delete" : p.action == "update" ? "Change" : "Add"
    }

    public static func invites(_ p: Proposal) -> String? {
        guard let a = p.event?.attendees, !a.isEmpty else { return nil }
        let who = a.joined(separator: ", ")
        return p.event?.invites == "server" ? "Invites \(who). The calendar sends the invitations." : "With \(who). This calendar sends no invitations."
    }

    public static func outcome(_ p: Proposal) -> String {
        switch p.status {
        case "applied":
            if p.kind == "mail" { return p.action == "send" ? "Sent" : "Draft saved" }
            return p.action == "delete" ? "Deleted" : p.action == "update" ? "Changed" : "Added"
        case "declined": return "Declined"
        case "failed": return "Failed: \(p.error ?? "unknown error")"
        default: return "Waiting for you"
        }
    }

    /// "Thu 3 Dec, 14:00 to 15:00" or "Thu 3 Dec, all day", in the zone given.
    public static func when(start: Int64, end: Int64, allDay: Bool, zone: String?) -> String {
        let tz = zone.flatMap(TimeZone.init(identifier:)) ?? .current
        let d = Date(timeIntervalSince1970: Double(start) / 1000)
        let e = Date(timeIntervalSince1970: Double(end) / 1000)
        let day = d.formatted(Date.FormatStyle(timeZone: tz).weekday(.abbreviated).day().month(.abbreviated))
        if allDay { return "\(day), all day" }
        let t = Date.FormatStyle(timeZone: tz).hour().minute()
        return "\(day), \(d.formatted(t)) to \(e.formatted(t))"
    }
}

extension ConclaveClient {
    public func proposals(status: String = "pending") async throws -> [Proposal] { try await get(["api", "proposals"], query: [("status", status)]) }
    public func approveProposal(_ id: String) async throws -> Proposal { try await call("POST", ["api", "proposals", id, "approve"]) }
    public func declineProposal(_ id: String) async throws -> Proposal {
        try await send("POST", ["api", "proposals", id, "decline"], JSONValue.object([:]))
    }
}
