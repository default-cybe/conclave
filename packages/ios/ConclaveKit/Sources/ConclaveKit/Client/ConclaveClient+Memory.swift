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

    /// GET /api/memory/review: what the learning job found in one imported chat only (web features/import/Review.tsx).
    public func memoryReview() async throws -> [MemoryReviewItem] { try await get(["api", "memory", "review"]) }

    /// POST /api/memory/review: accepted ones go in memory, rejected ones are deleted.
    public func answerMemoryReview(accept: [String] = [], reject: [String] = []) async throws -> MemoryReviewAnswer {
        try await send("POST", ["api", "memory", "review"], JSONValue.object(["accept": .array(accept.map { .string($0) }), "reject": .array(reject.map { .string($0) })]))
    }
}

/// GET /api/memory/review (core client MemoryReviewItem).
public struct MemoryReviewItem: Sendable, Hashable, Decodable, Identifiable {
    public var memory: MemoryEntry
    /// The quote it came from.
    public var evidence: String?
    public var basis: String?
    public var source: String?
    public var device: String?
    public var observedAt: Int64?
    public var seenCount = 1
    public var sessionTitle: String?

    public var id: String { memory.id }

    private enum K: String, CodingKey { case memory, evidence, basis, source, device, observedAt, seenCount, sessionTitle }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        memory = try c.decode(MemoryEntry.self, forKey: .memory)
        evidence = try? c.opt(.evidence)
        basis = try? c.opt(.basis)
        source = try? c.opt(.source)
        device = try? c.opt(.device)
        observedAt = try? c.opt(.observedAt)
        seenCount = (try? c.or(.seenCount, 1)) ?? 1
        sessionTitle = try? c.opt(.sessionTitle)
    }
}

/// POST /api/memory/review answer.
public struct MemoryReviewAnswer: Sendable, Hashable, Decodable {
    public var accepted = 0
    public var rejected = 0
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
