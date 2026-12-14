import Foundation

// Settings > Web search (core tools/search-providers.ts WebSearchSettingsDto; web settings/websearch.tsx).

/// GET /api/websearch.
public struct WebSearchSettings: Sendable, Hashable, Decodable {
    public struct Key: Sendable, Hashable, Decodable {
        public var label: String?
        public var last4 = ""
        /// working, credit, cooloff or rejected
        public var status = "working"
        public var until: Int64?
    }

    public struct Step: Sendable, Hashable, Decodable {
        public var text = ""
        public var url: String?
    }

    public struct Provider: Sendable, Hashable, Decodable, Identifiable {
        public var id: String
        public var name = ""
        public var free = ""
        /// key, url or none
        public var needs = "key"
        public var steps: [Step] = []
        public var keySet = false
        public var keyFrom: String?
        public var keys: [Key] = []
    }

    /// auto or a provider id
    public var chosen = "auto"
    public var active = ""
    public var url: String?
    public var urlFrom: String?
    public var providers: [Provider] = []
    /// A member's page only.
    public var hubAllowed: Bool?
}

public struct WebSearchTestResult: Sendable, Hashable, Decodable {
    public var ok = false
    public var message = ""
}

public enum WebSearchWords {
    /// "Brave Search, chosen here." or "Tavily, the first engine with a key."
    public static func activeLine(_ s: WebSearchSettings) -> String {
        let name = s.providers.first { $0.id == s.active }?.name ?? s.active
        return s.chosen == "auto" ? "\(name), the first engine with a key." : "\(name), chosen here."
    }

    /// "Key 2, work, …a1b2: out of credit."
    public static func keyLine(_ k: WebSearchSettings.Key, _ i: Int) -> String {
        let name = ["Key \(i + 1)", k.label].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let tail = k.last4.isEmpty ? "" : ", …\(k.last4)"
        let state: String
        switch k.status {
        case "credit": state = "out of credit"
        case "cooloff": state = "cooling off after too many requests"
        case "rejected": state = "rejected, replace it"
        default: state = "working"
        }
        return "\(name)\(tail): \(state)."
    }

    /// The old indexes in their new places after moving `i` by `by`.
    public static func moved(count: Int, _ i: Int, by: Int) -> [Int] {
        var order = Array(0..<count)
        let j = i + by
        guard order.indices.contains(i), order.indices.contains(j) else { return order }
        order.swapAt(i, j)
        return order
    }
}

extension ConclaveClient {
    public func webSearchSettings() async throws -> WebSearchSettings { try await get(["api", "websearch"]) }
    public func setWebSearchSettings(_ patch: JSONObject) async throws -> WebSearchSettings { try await send("PATCH", ["api", "websearch"], JSONValue.object(patch)) }
    /// Add a key (add: true), replace or remove (key nil) the one at index.
    public func setWebSearchKey(_ body: JSONObject) async throws -> WebSearchSettings { try await send("PUT", ["api", "websearch", "key"], JSONValue.object(body)) }
    public func patchWebSearchKeys(_ body: JSONObject) async throws -> WebSearchSettings { try await send("PATCH", ["api", "websearch", "keys"], JSONValue.object(body)) }
    public func testWebSearch(_ provider: String, index: Int) async throws -> WebSearchTestResult {
        try await send("POST", ["api", "websearch", "test"], JSONValue.object(["provider": .string(provider), "index": .number(Double(index))]))
    }
}
