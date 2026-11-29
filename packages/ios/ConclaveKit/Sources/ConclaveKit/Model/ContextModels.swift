import Foundation

// The composer's context ring (web conversation/ComposerParts ContextRing, chat/ContextPanel Context):
// GET /api/sessions/:id/context, what fills the window now, counted like a request.

public struct ContextUsage: Sendable, Hashable, Decodable {
    public struct Parts: Sendable, Hashable, Decodable {
        public var system = 0
        public var tools = 0
        public var messages = 0
        public var toolOutput = 0
    }

    public var model = ""
    public var window = 0
    /// Share of the window where auto compaction runs.
    public var compactAt = 0.0
    public var parts = Parts()
    public var total = 0
    /// What the provider counted for the last reply, when it said.
    public var measured: Int?
    public var summarized = false

    private enum K: String, CodingKey { case model, window, compactAt, parts, total, measured, summarized }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        model = (try? c.or(.model, "")) ?? ""
        window = (try? c.or(.window, 0)) ?? 0
        compactAt = (try? c.or(.compactAt, 0.0)) ?? 0
        parts = (try? c.or(.parts, Parts())) ?? Parts()
        total = (try? c.or(.total, 0)) ?? 0
        measured = try? c.opt(.measured)
        summarized = (try? c.or(.summarized, false)) ?? false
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
