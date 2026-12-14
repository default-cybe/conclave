import Foundation

// The composer's context ring (web conversation/ComposerParts ContextRing, chat/ContextPanel Context):
// GET /api/sessions/:id/context, what fills the window now, counted like a request. Field for field
// core/src/client ContextUsageDto; every field has a default, so an older hub that leaves one out
// still decodes.

public struct ContextUsage: Sendable, Hashable, Decodable {
    public struct Parts: Sendable, Hashable, Decodable {
        public var system = 0
        public var tools = 0
        public var messages = 0
        public var toolOutput = 0

        public init() {}
        private enum K: String, CodingKey { case system, tools, messages, toolOutput }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            system = ContextUsage.int(c, .system)
            tools = ContextUsage.int(c, .tools)
            messages = ContextUsage.int(c, .messages)
            toolOutput = ContextUsage.int(c, .toolOutput)
        }
    }

    public var model = ""
    public var window = 0
    /// Share of the window where auto compaction runs.
    public var compactAt = 0.0
    /// compactAt in tokens.
    public var compactTokens = 0
    public var parts = Parts()
    /// False when the device is offline and its instruction files could not be read.
    public var systemKnown = true
    public var total = 0
    /// What the provider counted for the last reply, when it said.
    public var measured: Int?
    public var toolCount = 0
    public var mcpTools = 0
    /// MCP tools behind ToolSearch.
    public var deferredTools = 0
    public var messageCount = 0
    /// True when a summary replaced older messages.
    public var summarized = false
    /// Tokens of the messages a summary replaced.
    public var olderTokens = 0

    private enum K: String, CodingKey {
        case model, window, compactAt, compactTokens, parts, systemKnown, total, measured, toolCount, mcpTools, deferredTools, messageCount, summarized, olderTokens
    }

    /// A token count: the hub sends a JSON number, which may carry a fraction or be past Int32.
    static func int<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ k: Key) -> Int {
        if let i = try? c.decodeIfPresent(Int.self, forKey: k) { return i }
        if let d = try? c.decodeIfPresent(Double.self, forKey: k), d.isFinite { return Int(d.rounded()) }
        return 0
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        model = (try? c.or(.model, "")) ?? ""
        window = Self.int(c, .window)
        compactAt = (try? c.or(.compactAt, 0.0)) ?? 0
        compactTokens = Self.int(c, .compactTokens)
        parts = (try? c.or(.parts, Parts())) ?? Parts()
        systemKnown = (try? c.or(.systemKnown, true)) ?? true
        total = Self.int(c, .total)
        measured = c.contains(.measured) && (try? c.decodeNil(forKey: .measured)) != true ? Self.int(c, .measured) : nil
        toolCount = Self.int(c, .toolCount)
        mcpTools = Self.int(c, .mcpTools)
        deferredTools = Self.int(c, .deferredTools)
        messageCount = Self.int(c, .messageCount)
        summarized = (try? c.or(.summarized, false)) ?? false
        olderTokens = Self.int(c, .olderTokens)
    }

    public init(window: Int, total: Int, measured: Int? = nil) {
        self.window = window
        self.total = total
        self.measured = measured
    }

    /// What the ring shows: the provider's count when it gave one, else the estimate.
    public var used: Int { measured ?? total }
    /// 0 to 1 of the window.
    public var share: Double { window > 0 ? min(1, Double(used) / Double(window)) : 0 }
}

public enum ContextWords {
    /// 12_345 is "12K", 1_200_000 is "1.2M" (web compact()).
    public static func compact(_ n: Int) -> String {
        if n >= 1_000_000 {
            let v = Double(n) / 1_000_000
            return (v >= 10 ? String(Int(v.rounded())) : String(format: "%.1f", v).replacingOccurrences(of: ".0", with: "")) + "M"
        }
        if n >= 1000 { return "\(Int((Double(n) / 1000).rounded()))K" }
        return "\(n)"
    }

    /// When the ring reads the window again: a new session, a turn starting or ending, or a message more.
    /// Not updatedAt: a running session's moves on every list refresh, and each change cancelled the
    /// read in flight, so the ring drew empty and its panel would not stay open.
    public static func reloadKey(_ s: Session) -> String {
        "\(s.id) \(s.status == .running ? "running" : "still") \(s.stats.messages)"
    }

    /// "41, 12 from MCP, 3 behind ToolSearch" (web ContextPanel's tools line).
    public static func tools(_ u: ContextUsage) -> String {
        var s = "\(u.toolCount)"
        if u.mcpTools > 0 { s += ", \(u.mcpTools) from MCP" }
        if u.deferredTools > 0 { s += ", \(u.deferredTools) behind ToolSearch" }
        return s
    }

    /// "120 messages", plus "and a summary of 80K older" when one replaced older messages.
    public static func messages(_ u: ContextUsage) -> String {
        let n = "\(u.messageCount) message" + (u.messageCount == 1 ? "" : "s")
        guard u.summarized else { return n }
        return n + (u.olderTokens > 0 ? ", and a summary of \(compact(u.olderTokens)) older" : ", and a summary")
    }

    /// "345K of 1M, 35%", or "Nothing used yet".
    public static func line(_ u: ContextUsage) -> String {
        guard u.used > 0 else { return "Nothing used yet" }
        guard u.window > 0 else { return compact(u.used) }
        return "\(compact(u.used)) of \(compact(u.window)), \(Int((u.share * 100).rounded()))%"
    }
}

extension ConclaveClient {
    public func contextUsage(_ sessionId: String) async throws -> ContextUsage { try await get(["api", "sessions", sessionId, "context"]) }
}
