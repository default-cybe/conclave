import Foundation

// Chats with more than one person: core/src/client/index.ts (ChatParticipantDto, ChatInviteCard,
// Contact) and web features/chat/shared.tsx. The owner invites people from their contacts as Viewer or
// Participant; the sidebar lists chats someone else owns under "Shared with you", with invites to
// Accept or Decline. A participant's turns run on their own seat session (meta.seat.chatId).

public struct ChatParticipant: Sendable, Hashable, Decodable, Identifiable {
    public var accountId: String
    public var name = ""
    public var avatarVersion: Int?
    /// "viewer" or "participant".
    public var access = "participant"
    /// "invited", "active", "left", "removed" or "declined".
    public var state = "active"
    /// "joined" (from the join on) or "all" (sees earlier messages).
    public var history = "joined"
    public var seatId: String?
    public var addedAt: Int64 = 0
    public var id: String { accountId }

    private enum K: String, CodingKey { case accountId, name, avatarVersion, access, state, history, seatId, addedAt }

    public init(accountId: String, name: String, access: String = "participant", state: String = "active", history: String = "joined") {
        self.accountId = accountId
        self.name = name
        self.access = access
        self.state = state
        self.history = history
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        accountId = try c.decode(String.self, forKey: .accountId)
        name = try c.or(.name, "")
        avatarVersion = try c.opt(.avatarVersion)
        access = try c.or(.access, "participant")
        state = try c.or(.state, "active")
        history = try c.or(.history, "joined")
        seatId = try c.opt(.seatId)
        addedAt = try c.or(.addedAt, 0)
    }
}

/// An invite, or a chat you are in that someone else owns: its name and owner, no transcript.
public struct ChatInviteCard: Sendable, Hashable, Decodable, Identifiable {
    public var chatId: String
    public var title = ""
    public var owner = ""
    public var access = "participant"
    public var history = "joined"
    public var invitedAt: Int64 = 0
    public var id: String { chatId }

    private enum K: String, CodingKey { case chatId, title, owner, access, history, invitedAt }

    public init(chatId: String, title: String, owner: String, access: String = "participant", history: String = "joined") {
        self.chatId = chatId
        self.title = title
        self.owner = owner
        self.access = access
        self.history = history
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        chatId = try c.decode(String.self, forKey: .chatId)
        title = try c.or(.title, "")
        owner = try c.or(.owner, "")
        access = try c.or(.access, "participant")
        history = try c.or(.history, "joined")
        invitedAt = try c.or(.invitedAt, 0)
    }
}

/// A person on this hub (GET /api/contacts); `party` is "account:<id>".
public struct Contact: Sendable, Hashable, Decodable, Identifiable {
    public var party: String
    public var name = ""
    public var avatarVersion: Int?
    public var id: String { party }

    private enum K: String, CodingKey { case party, name, avatarVersion }

    public init(party: String, name: String) { self.party = party; self.name = name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        party = try c.decode(String.self, forKey: .party)
        name = try c.or(.name, "")
        avatarVersion = try c.opt(.avatarVersion)
    }
}

/// The words and rules of web shared.tsx.
public enum SharedChats {
    public static func role(_ access: String) -> String { access == "viewer" ? "Viewer" : "Participant" }

    /// The people the header shows: in the chat or invited, not those who left or were removed.
    public static func shown(_ rows: [ChatParticipant]) -> [ChatParticipant] {
        rows.filter { $0.state == "active" || $0.state == "invited" }
    }

    /// Your own active row: you are a guest in someone else's chat.
    public static func mine(_ rows: [ChatParticipant], meId: String?) -> ChatParticipant? {
        rows.first { $0.accountId == (meId ?? "owner") && $0.state == "active" }
    }

    /// A person's line under their name: "Invited as Viewer, not joined yet", "Participant, sees earlier messages".
    public static func line(_ r: ChatParticipant) -> String {
        if r.state == "invited" { return "Invited as \(role(r.access)), not joined yet" }
        return r.history == "all" ? "\(role(r.access)), sees earlier messages" : role(r.access)
    }

    /// The sidebar row's second line: "Maya's chat, Participant".
    public static func cardLine(_ c: ChatInviteCard) -> String { "\(c.owner)'s chat, \(role(c.access))" }

    /// An invite's line: "Maya invited you as a Viewer, with earlier messages".
    public static func inviteLine(_ c: ChatInviteCard) -> String {
        "\(c.owner) invited you as a \(role(c.access))" + (c.history == "all" ? ", with earlier messages" : "")
    }

    /// The name over another person's message, nil for your own (web senderName): the hub stamps a
    /// participant's messages with their name; the owner's carry only their account.
    public static func senderName(_ m: Message, meId: String?, owner: String?) -> String? {
        guard let s = m.sender, s != "account:\(meId ?? "owner")" else { return nil }
        return m.author ?? owner ?? "Owner"
    }

    /// The chat a seat session belongs to (meta.seat.chatId), nil for any other session.
    public static func seatChat(_ s: Session) -> String? { s.meta?["seat"]?["chatId"]?.string }
}

extension ConclaveClient {
    /// Chats you were invited to: the name and who added you, nothing else. Old hubs answer 404.
    public func chatInvites() async throws -> [ChatInviteCard] { try await get(["api", "chats", "invites"]) }
    /// Chats you are in that someone else owns.
    public func sharedChats() async throws -> [ChatInviteCard] { try await get(["api", "chats", "shared"]) }
    public func acceptChatInvite(_ chatId: String) async throws { try await sendUnit("POST", ["api", "chats", "invites", chatId, "accept"]) }
    public func declineChatInvite(_ chatId: String) async throws { try await sendUnit("POST", ["api", "chats", "invites", chatId, "decline"]) }
    public func contacts() async throws -> [Contact] { try await get(["api", "contacts"]) }
    public func chatParticipants(_ chatId: String) async throws -> [ChatParticipant] { try await get(["api", "sessions", chatId, "participants"]) }
    public func inviteChatParticipant(_ chatId: String, party: String, access: String, history: String) async throws {
        try await sendUnit("POST", ["api", "sessions", chatId, "participants"], ["party": party, "access": access, "history": history])
    }
    /// `access` or `history`, whichever changes.
    public func updateChatParticipant(_ chatId: String, _ accountId: String, access: String? = nil, history: String? = nil) async throws {
        var patch: [String: String] = [:]
        if let access { patch["access"] = access }
        if let history { patch["history"] = history }
        try await sendUnit("PATCH", ["api", "sessions", chatId, "participants", accountId], patch)
    }
    public func removeChatParticipant(_ chatId: String, _ accountId: String) async throws { try await sendUnit("DELETE", ["api", "sessions", chatId, "participants", accountId]) }
    /// A participant leaves; their messages stay with their name.
    public func leaveChat(_ chatId: String) async throws { try await sendUnit("POST", ["api", "sessions", chatId, "leave"]) }
}
