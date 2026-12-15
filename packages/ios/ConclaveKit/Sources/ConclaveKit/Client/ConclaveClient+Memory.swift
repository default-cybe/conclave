import Foundation

// Memory and usage (packages/server routes.ts; Android ConclaveClient.kt memory and usage).
extension ConclaveClient {
    /// The person's memories, newest first; `kind` narrows to one kind.
    public func memories(kind: MemoryKind? = nil, limit: Int? = 200) async throws -> [MemoryEntry] {
        try await get(["api", "memory"], query: [("kind", kind?.rawValue), ("limit", limit.map(String.init))])
    }

    /// Search hits, best first. The hub answers [] for a blank query.
    public func searchMemory(_ query: String, limit: Int = 50) async throws -> [MemoryEntry] {
        try await get(["api", "memory", "search"], query: [("q", query), ("limit", String(limit))])
    }

    public func saveMemory(_ input: MemoryInput) async throws -> MemoryEntry {
        try await send("POST", ["api", "memory"], input)
    }

    public func updateMemory(_ id: String, _ patch: MemoryInput) async throws -> MemoryEntry {
        try await send("PATCH", ["api", "memory", id], patch)
    }

    public func deleteMemory(_ id: String) async throws { try await sendUnit("DELETE", ["api", "memory", id]) }

    /// Usage between `from` and `to` (ms); `tzOffset` in minutes, the sign of JavaScript's getTimezoneOffset.
    public func usage(from: Int64? = nil, to: Int64? = nil, tzOffset: Int? = nil) async throws -> UsageSummary {
        try await get(["api", "usage"], query: [("from", from.map { String($0) }), ("to", to.map { String($0) }), ("tzOffset", tzOffset.map(String.init))])
    }

    /// The newest calls, newest first (the hub caps `limit` at 1000).
    public func usageRecent(limit: Int = 1000) async throws -> [UsageRecord] {
        try await get(["api", "usage", "recent"], query: [("limit", String(limit))])
    }

    /// GET /api/usage/chats: the range's top-level chats by tokens, subagents rolled in.
    public func usageByChat(from: Int64, to: Int64) async throws -> UsageByChat {
        try await get(["api", "usage", "chats"], query: [("from", String(from)), ("to", String(to))])
    }

    /// The stored plan and key limits.
    public func limits() async throws -> [LimitState] { try await get(["api", "limits"]) }

    /// The hub reads every plan's usage again (up to 8 s; admin only, a member gets 403).
    public func refreshLimits() async throws -> [LimitState] { try await call("POST", ["api", "limits", "refresh"]) }

    /// GET /api/memory/digest: the daily digest routine (core/memory/digest.ts).
    public func memoryDigest() async throws -> MemoryDigest { try await get(["api", "memory", "digest"]) }

    /// PUT /api/memory/digest: on installs the routine, off disables it and keeps the notes.
    public func setMemoryDigest(enabled: Bool? = nil, time: String? = nil) async throws -> MemoryDigest {
        var b: [String: JSONValue] = [:]
        if let enabled { b["enabled"] = .bool(enabled) }
        if let time { b["time"] = .string(time) }
        return try await send("PUT", ["api", "memory", "digest"], JSONValue.object(b))
    }
}

/// GET /api/memory/digest (core client DigestSettingsDto).
public struct MemoryDigest: Sendable, Hashable, Decodable {
    public var enabled = false
    /// HH:MM local.
    public var time = "02:30"
    /// A memory connection takes the daily note.
    public var writes = false
    public var lastNote: String?
    private enum K: String, CodingKey { case enabled, time, writes, lastNote }
    private struct Note: Decodable { var date: String }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        enabled = try c.or(.enabled, false)
        time = try c.or(.time, "02:30")
        writes = try c.or(.writes, false)
        lastNote = (try? c.decodeIfPresent(Note.self, forKey: .lastNote))?.date
    }
}
