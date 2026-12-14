import Foundation

// Shared projects between friends (core client/shared-projects.ts, web features/friends/SharedProject*.tsx,
// lib/sharedProjects.ts). Each hub keeps its own copy; code goes through GitHub only. States stay strings.

public struct SharedMember: Sendable, Hashable, Decodable {
    public var fingerprint = ""
    public var name = ""
    /// owner or member
    public var role = "member"
    /// invited, active, declined, left or removed
    public var state = "active"
    public var you = false
    public var friendId: String?
    public var github: String?

    public init(fingerprint: String, name: String, role: String = "member", state: String = "active", you: Bool = false, friendId: String? = nil) {
        self.fingerprint = fingerprint
        self.name = name
        self.role = role
        self.state = state
        self.you = you
        self.friendId = friendId
    }

    private enum K: String, CodingKey { case fingerprint, name, role, state, you, friendId, github }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        fingerprint = try c.or(.fingerprint, "")
        name = try c.or(.name, "")
        role = try c.or(.role, "member")
        state = try c.or(.state, "active")
        you = try c.or(.you, false)
        friendId = try? c.opt(.friendId)
        github = try? c.opt(.github)
    }
}

/// A chat or session shared through the project: receivedId is the share on this hub, sessionId the
/// session on its author's hub.
public struct SharedChatRef: Sendable, Hashable, Decodable {
    public var shareId = ""
    public var kind = "chat"
    public var messages = 0
    public var receivedId: String?
    public var sessionId: String?

    private enum K: String, CodingKey { case shareId, kind, summary, receivedId, sessionId }
    private struct Summary: Decodable { var messages: Int? }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        shareId = try c.or(.shareId, "")
        kind = try c.or(.kind, "chat")
        let summary: Summary? = try? c.opt(.summary)
        messages = summary?.messages ?? 0
        receivedId = try? c.opt(.receivedId)
        sessionId = try? c.opt(.sessionId)
    }
}

public struct SharedItem: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// note, memory or chat
    public var kind = "note"
    public var authorName = ""
    /// Written on this hub: only then can it be edited or deleted here.
    public var mine = false
    public var version = 1
    public var title: String?
    public var text = ""
    public var chat: SharedChatRef?
    public var deleted = false
    public var updatedAt: Int64 = 0
    public var unread = false

    public init(id: String, kind: String = "note", authorName: String = "", mine: Bool = false, version: Int = 1, title: String? = nil, text: String = "", deleted: Bool = false, updatedAt: Int64 = 0) {
        self.id = id
        self.kind = kind
        self.authorName = authorName
        self.mine = mine
        self.version = version
        self.title = title
        self.text = text
        self.deleted = deleted
        self.updatedAt = updatedAt
    }

    private enum K: String, CodingKey { case id, kind, authorName, mine, version, title, text, chat, deleted, updatedAt, unread }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.or(.kind, "note")
        authorName = try c.or(.authorName, "")
        mine = try c.or(.mine, false)
        version = try c.or(.version, 1)
        title = try? c.opt(.title)
        text = try c.or(.text, "")
        chat = try? c.opt(.chat)
        deleted = try c.or(.deleted, false)
        updatedAt = try c.or(.updatedAt, 0)
        unread = try c.or(.unread, false)
    }
}

/// GET /api/shared-projects (no items) and /api/shared-projects/:id (with them, newest first).
public struct SharedProject: Sendable, Hashable, Decodable, Identifiable {
    public struct Owner: Sendable, Hashable, Decodable {
        public var name = ""
        public var you = false
        private enum K: String, CodingKey { case name, you }
        public init(name: String, you: Bool) { self.name = name; self.you = you }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            name = try c.or(.name, "")
            you = try c.or(.you, false)
        }
    }

    public var id: String
    public var name = ""
    public var description: String?
    /// owner/name on GitHub
    public var repo: String?
    /// This hub's role: owner or member.
    public var role = "member"
    /// invited, active, declined, left, removed or ended
    public var state = "active"
    public var owner = Owner(name: "", you: false)
    public var members: [SharedMember] = []
    public var unread = 0
    /// One line for lists and the Inbox.
    public var line = ""
    public var localProjectId: String?
    public var shareNewSessions = false
    public var updatedAt: Int64 = 0
    public var items: [SharedItem] = []

    public init(id: String, name: String, role: String = "member", state: String = "active", owner: Owner = Owner(name: "", you: false), members: [SharedMember] = [], unread: Int = 0, updatedAt: Int64 = 0) {
        self.id = id
        self.name = name
        self.role = role
        self.state = state
        self.owner = owner
        self.members = members
        self.unread = unread
        self.updatedAt = updatedAt
    }

    private enum K: String, CodingKey { case id, name, description, repo, role, state, owner, members, unread, line, localProjectId, shareNewSessions, updatedAt, items }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, "")
        description = try? c.opt(.description)
        repo = try? c.opt(.repo)
        role = try c.or(.role, "member")
        state = try c.or(.state, "active")
        owner = (try? c.or(.owner, Owner(name: "", you: false))) ?? Owner(name: "", you: false)
        members = (try? c.or(.members, [SharedMember]())) ?? []
        unread = try c.or(.unread, 0)
        line = try c.or(.line, "")
        localProjectId = try? c.opt(.localProjectId)
        shareNewSessions = try c.or(.shareNewSessions, false)
        updatedAt = try c.or(.updatedAt, 0)
        items = (try? c.or(.items, [SharedItem]())) ?? []
    }
}

/// A note, memory or chat written here; redacted: secrets taken out before it left the hub.
public struct SharedWriteResult: Sendable, Decodable {
    public var redacted = 0
    private enum K: String, CodingKey { case redacted }
    public init(from decoder: Decoder) throws { redacted = try decoder.container(keyedBy: K.self).or(.redacted, 0) }
}

public struct SharedItemVersion: Sendable, Hashable, Decodable {
    public var version = 1
    public var text = ""
    public var deleted = false
    public var updatedAt: Int64 = 0
    private enum K: String, CodingKey { case version, text, deleted, updatedAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        version = try c.or(.version, 1)
        text = try c.or(.text, "")
        deleted = try c.or(.deleted, false)
        updatedAt = try c.or(.updatedAt, 0)
    }
}

/// A memory of the project on this hub that could be shared.
public struct SharedMemoryCandidate: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var content = ""
    public var kind = ""
    public var shared = false
    private enum K: String, CodingKey { case id, content, kind, shared }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        content = try c.or(.content, "")
        kind = try c.or(.kind, "")
        shared = try c.or(.shared, false)
    }
}

public struct SharedPull: Sendable, Hashable, Decodable {
    public var number = 0
    public var title = ""
    public var url = ""
    public var author = ""
    public var branch = ""
    public var draft = false
    private enum K: String, CodingKey { case number, title, url, author, branch, draft }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        number = try c.or(.number, 0)
        title = try c.or(.title, "")
        url = try c.or(.url, "")
        author = try c.or(.author, "")
        branch = try c.or(.branch, "")
        draft = try c.or(.draft, false)
    }
}

/// GET /api/shared-projects/:id/code: the repository and each member's open pull requests.
public struct SharedProjectCode: Sendable, Hashable, Decodable {
    public struct Member: Sendable, Hashable, Decodable {
        public var fingerprint = ""
        public var name = ""
        public var you = false
        public var github: String?
        public var pulls: [SharedPull] = []
        private enum K: String, CodingKey { case fingerprint, name, you, github, pulls }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            fingerprint = try c.or(.fingerprint, "")
            name = try c.or(.name, "")
            you = try c.or(.you, false)
            github = try? c.opt(.github)
            pulls = (try? c.or(.pulls, [SharedPull]())) ?? []
        }
    }
    public var connected = false
    public var reason: String?
    public var defaultBranch: String?
    public var members: [Member] = []
    public var others: [SharedPull] = []
    public var branches: [String] = []
    private enum K: String, CodingKey { case connected, reason, defaultBranch, members, others, branches }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        connected = try c.or(.connected, false)
        reason = try? c.opt(.reason)
        defaultBranch = try? c.opt(.defaultBranch)
        members = (try? c.or(.members, [Member]())) ?? []
        others = (try? c.or(.others, [SharedPull]())) ?? []
        branches = (try? c.or(.branches, [String]())) ?? []
    }
}

/// POST /api/friends/add: sent, or why not with an invite to mail.
public struct AddFriendResult: Sendable, Decodable {
    public var sent = false
    public var friend: Friend?
    public var reason: String?
    public var inviteLink: String?
    public var mailto: String?
    private enum K: String, CodingKey { case sent, friend, reason, invite, mailto }
    private struct Invite: Decodable { var link: String? }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        sent = try c.or(.sent, false)
        friend = try? c.opt(.friend)
        reason = try? c.opt(.reason)
        let invite: Invite? = try? c.opt(.invite)
        inviteLink = invite?.link
        mailto = try? c.opt(.mailto)
    }
}

/// GET and PUT /api/friends/settings.
public struct FriendSettings: Sendable, Hashable, Decodable {
    public var requestsByAddress = true
    public var address: String?
    private enum K: String, CodingKey { case requestsByAddress, address }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        requestsByAddress = try c.or(.requestsByAddress, true)
        address = try? c.opt(.address)
    }
}

/// The words and orders the shared project screens use (web lib/sharedProjects.ts).
public enum SharedProjectWords {
    public static func invite(_ p: SharedProject) -> Bool { p.state == "invited" }
    /// Read only here: left, taken out, ended or declined.
    public static func closed(_ p: SharedProject) -> Bool { p.state != "active" && p.state != "invited" }

    /// The state word and its tone (warn or dim) for a list row.
    public static func word(_ p: SharedProject) -> (String, String) {
        switch p.state {
        case "invited": return ("Invited", "warn")
        case "active": return p.unread > 0 ? ("\(p.unread) new", "warn") : (p.role == "owner" ? "Yours" : "Member", "dim")
        case "declined": return ("Declined", "dim")
        case "left": return ("Left", "dim")
        case "removed": return ("Taken out", "dim")
        default: return ("Ended", "dim")
        }
    }

    /// Invites first, then those with something new, then the newest; closed ones last.
    public static func ordered(_ list: [SharedProject]) -> [SharedProject] {
        func rank(_ p: SharedProject) -> Int { invite(p) ? 0 : p.state == "active" ? (p.unread > 0 ? 1 : 2) : 3 }
        return list.sorted { a, b in rank(a) != rank(b) ? rank(a) < rank(b) : a.updatedAt > b.updatedAt }
    }

    /// owner/name from a GitHub address or remote; nil when it is not GitHub.
    public static func repo(_ text: String) -> String? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        for p in ["git@github.com:", "https://www.github.com/", "http://www.github.com/", "https://github.com/", "http://github.com/", "www.github.com/", "github.com/"] where s.lowercased().hasPrefix(p) {
            s = String(s.dropFirst(p.count))
            break
        }
        if s.lowercased().hasSuffix(".git") { s = String(s.dropLast(4)) }
        while s.hasSuffix("/") { s.removeLast() }
        let parts = s.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }
        let owner = parts[0], name = parts[1]
        let ownerOK = (1...39).contains(owner.count) && owner.first != "-" && owner.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
        let nameOK = (1...100).contains(name.count) && name != "." && name != ".." && name.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "._-".contains($0)) }
        return ownerOK && nameOK ? s : nil
    }

    /// "Alice, Bob and Carol".
    public static func names(_ list: [String]) -> String {
        guard list.count > 1 else { return list.first ?? "" }
        return list.dropLast().joined(separator: ", ") + " and " + list[list.count - 1]
    }

    /// Who is in it besides you.
    public static func membersLine(_ p: SharedProject) -> String {
        let others = p.members.filter { !$0.you && $0.state == "active" }.map(\.name)
        let waiting = p.members.filter { !$0.you && $0.state == "invited" }.count
        let w = waiting == 0 ? "" : "\(waiting) \(waiting == 1 ? "invite" : "invites") waiting"
        if others.isEmpty { return w.isEmpty ? "Just you so far" : w }
        return "With \(names(others))" + (w.isEmpty ? "" : ", \(w)")
    }

    /// "You own it. With Bob." or "Alice owns it. Carol is in it too."
    public static func ownerLine(_ p: SharedProject) -> String {
        if p.role == "owner" { return "You own it. \(membersLine(p))." }
        let others = p.members.filter { !$0.you && $0.role != "owner" && $0.state == "active" }.map(\.name)
        return "\(p.owner.name) owns it." + (others.isEmpty ? "" : " \(names(others)) \(others.count == 1 ? "is" : "are") in it too.")
    }

    /// The items of one kind, newest first, without deleted ones.
    public static func items(_ p: SharedProject, _ kind: String) -> [SharedItem] {
        p.items.filter { $0.kind == kind && !$0.deleted }.sorted { $0.updatedAt > $1.updatedAt }
    }

    /// "You, version 2" or "From Bob's hub, version 2".
    public static func byLine(_ i: SharedItem) -> String {
        let v = i.version > 1 ? ", version \(i.version)" : ""
        return i.mine ? "You" + v : "From \(i.authorName)'s hub" + v
    }

    /// A member's line: "Member, invited, @bob, through the owner".
    public static func memberLine(_ m: SharedMember) -> String {
        let state = ["invited": "invited", "declined": "declined", "left": "left", "removed": "taken out"][m.state]
        return [m.role == "owner" ? "Owner" : "Member", state, m.github.map { "@" + $0 }, !m.you && m.friendId == nil ? "through the owner" : nil]
            .compactMap { $0 }.joined(separator: ", ")
    }

    public static func secrets(_ n: Int) -> String? {
        n == 0 ? nil : n == 1 ? "A secret was taken out before it left your hub." : "\(n) secrets were taken out before they left your hub."
    }
}

extension ConclaveClient {
    public func sharedProjects() async throws -> [SharedProject] { try await get(["api", "shared-projects"]) }
    public func sharedProject(_ id: String) async throws -> SharedProject { try await get(["api", "shared-projects", id]) }

    /// Make a project shared and invite friends; they accept or decline in their Inbox.
    public func createSharedProject(name: String, repo: String?, localProjectId: String?, members: [String], notes: String?, shareNewSessions: Bool) async throws -> SharedProject {
        var b: [String: JSONValue] = ["name": .string(name)]
        if let repo { b["repo"] = .string(repo) }
        if let localProjectId { b["localProjectId"] = .string(localProjectId) }
        if !members.isEmpty { b["members"] = .array(members.map(JSONValue.string)) }
        if let notes { b["notes"] = .string(notes) }
        if shareNewSessions { b["shareNewSessions"] = .bool(true) }
        return try await send("POST", ["api", "shared-projects"], JSONValue.object(b))
    }

    /// PATCH: name, description and repo are the owner's; `.null` clears repo or localProjectId.
    public func updateSharedProject(_ id: String, _ patch: [String: JSONValue]) async throws -> SharedProject {
        try await send("PATCH", ["api", "shared-projects", id], JSONValue.object(patch))
    }

    public func acceptSharedProject(_ id: String) async throws -> SharedProject { try await call("POST", ["api", "shared-projects", id, "accept"]) }
    public func declineSharedProject(_ id: String) async throws -> SharedProject { try await call("POST", ["api", "shared-projects", id, "decline"]) }

    /// A member leaves; the owner ends it for everyone. forget drops a read only copy from this hub.
    public func leaveSharedProject(_ id: String, forget: Bool = false) async throws {
        _ = try await call("DELETE", ["api", "shared-projects", id], query: [("forget", forget ? "1" : nil)]) as JSONValue
    }

    public func inviteToSharedProject(_ id: String, friends: [String]) async throws -> SharedProject {
        try await send("POST", ["api", "shared-projects", id, "members"], JSONValue.object(["friends": .array(friends.map(JSONValue.string))]))
    }

    public func removeSharedMember(_ id: String, fingerprint: String) async throws -> SharedProject {
        try await call("DELETE", ["api", "shared-projects", id, "members", fingerprint])
    }

    public func addSharedNote(_ id: String, title: String?, text: String) async throws -> SharedWriteResult {
        var b: [String: JSONValue] = ["text": .string(text)]
        if let title, !title.isEmpty { b["title"] = .string(title) }
        return try await send("POST", ["api", "shared-projects", id, "notes"], JSONValue.object(b))
    }

    /// Only the author edits an item: a new version, the old one kept.
    public func editSharedItem(_ id: String, _ itemId: String, title: String, text: String) async throws -> SharedWriteResult {
        try await send("PATCH", ["api", "shared-projects", id, "items", itemId], JSONValue.object(["title": .string(title), "text": .string(text)]))
    }

    public func deleteSharedItem(_ id: String, _ itemId: String) async throws {
        _ = try await call("DELETE", ["api", "shared-projects", id, "items", itemId]) as JSONValue
    }

    public func sharedItemHistory(_ id: String, _ itemId: String) async throws -> [SharedItemVersion] {
        try await get(["api", "shared-projects", id, "items", itemId, "history"])
    }

    public func sharedMemoryCandidates(_ id: String) async throws -> [SharedMemoryCandidate] {
        try await get(["api", "shared-projects", id, "memory-candidates"])
    }

    public func shareProjectMemories(_ id: String, _ memoryIds: [String]) async throws -> [SharedWriteResult] {
        try await send("POST", ["api", "shared-projects", id, "memories"], JSONValue.object(["memoryIds": .array(memoryIds.map(JSONValue.string))]))
    }

    public func shareProjectChats(_ id: String, _ sessionIds: [String]) async throws {
        _ = try await send("POST", ["api", "shared-projects", id, "chats"], JSONValue.object(["sessionIds": .array(sessionIds.map(JSONValue.string))])) as JSONValue
    }

    public func sharedProjectCode(_ id: String) async throws -> SharedProjectCode { try await get(["api", "shared-projects", id, "code"]) }
    public func syncSharedProject(_ id: String) async throws { _ = try await call("POST", ["api", "shared-projects", id, "sync"]) as JSONValue }
    public func markSharedProjectRead(_ id: String) async throws { _ = try await call("POST", ["api", "shared-projects", id, "read"]) as JSONValue }

    /// POST /api/github/sessions: a session in a worktree of the repository, on the hub by default.
    public func createRepoSession(repo: String, title: String) async throws -> Session {
        try await send("POST", ["api", "github", "sessions"], JSONValue.object(["repo": .string(repo), "title": .string(title)]))
    }

    /// Ask a hub to be friends by its address; the email stays here.
    public func addFriendByAddress(address: String, email: String?, name: String?) async throws -> AddFriendResult {
        var b: [String: JSONValue] = ["address": .string(address)]
        if let email, !email.isEmpty { b["email"] = .string(email) }
        if let name, !name.isEmpty { b["name"] = .string(name) }
        return try await send("POST", ["api", "friends", "add"], JSONValue.object(b))
    }

    public func friendSettings() async throws -> FriendSettings { try await get(["api", "friends", "settings"]) }
    public func setFriendSettings(requestsByAddress: Bool) async throws -> FriendSettings {
        try await send("PUT", ["api", "friends", "settings"], JSONValue.object(["requestsByAddress": .bool(requestsByAddress)]))
    }
}
