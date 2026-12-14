import Foundation

// Settings > Connected apps (core client ConnectedAppDto; web settings/apps.tsx).

/// GET /api/oauth/apps: a chatbot that signed in to /mcp with OAuth.
public struct ConnectedApp: Sendable, Hashable, Decodable, Identifiable {
    public struct Scope: Sendable, Hashable, Decodable {
        /// memory:read, memory:write or chats:read
        public var id: String
    }

    public var id: String
    public var name = ""
    /// Where it sends you back, such as claude.ai.
    public var host = ""
    public var identity: String?
    public var scopes: [Scope] = []
    public var createdAt: Int64 = 0
    public var lastUsedAt: Int64?
}

public enum AppWords {
    public static let memoryContextLine = "At the start of every chat, call Conclave's memory_context."

    private static let short = ["memory:read": "read memory", "memory:write": "save and forget memories", "chats:read": "search chats"]

    /// "claude.ai" or "claude.ai, from anthropic.com".
    public static func domain(_ a: ConnectedApp) -> String {
        if let i = a.identity, !i.isEmpty, i != a.host { return "\(a.host), from \(i)" }
        return a.host
    }

    /// "Can read memory, search chats. Used 2h ago, added 3 Nov."
    public static func line(_ a: ConnectedApp, now: Int64) -> String {
        let can = a.scopes.map { short[$0.id] ?? $0.id }.joined(separator: ", ")
        let used = a.lastUsedAt.map { "Used \(ago($0, now: now))" } ?? "Not used yet"
        let added = Date(timeIntervalSince1970: Double(a.createdAt) / 1000).formatted(.dateTime.day().month(.abbreviated))
        return "Can \(can). \(used), added \(added)."
    }

    /// "just now", "5m ago", "3h ago", "2d ago".
    public static func ago(_ ts: Int64, now: Int64) -> String {
        let d = max(0, now - ts)
        if d < 45_000 { return "just now" }
        if d < 3_600_000 { return "\(max(1, Int((Double(d) / 60_000).rounded())))m ago" }
        if d < 86_400_000 { return "\(Int((Double(d) / 3_600_000).rounded()))h ago" }
        return "\(Int((Double(d) / 86_400_000).rounded()))d ago"
    }
}

extension ConclaveClient {
    public func connectedApps() async throws -> [ConnectedApp] { try await get(["api", "oauth", "apps"]) }
    public func revokeConnectedApp(_ id: String) async throws { try await sendUnit("DELETE", ["api", "oauth", "apps", id]) }
}
