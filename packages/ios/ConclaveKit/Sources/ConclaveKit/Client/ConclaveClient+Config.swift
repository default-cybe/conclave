import Foundation

// The hub's own settings (routes.ts GET and PATCH /api/config). PATCH merges and range-checks the
// app-edited values (core config/schema.ts CONFIG_NUMBERS and choices) and refuses one out of range.
extension ConclaveClient {
    /// The merged config (a member gets the parts they use).
    public func hubConfig() async throws -> JSONValue {
        let r: JSONValue = try await get(["api", "config"])
        return r["config"] ?? r
    }

    public func patchConfig(_ patch: JSONValue) async throws {
        try await sendUnit("PATCH", ["api", "config"], patch)
    }

    /// GET /api/update (owner only): the running hub, the newest release and `available`.
    public func hubUpdate() async throws -> JSONValue { try await get(["api", "update"]) }

    /// POST /api/update/apply (owner only): install `version` now; the hub restarts on its own.
    public func applyHubUpdate(_ version: String) async throws -> JSONValue {
        try await send("POST", ["api", "update", "apply"], JSONValue.object(["version": .string(version)]))
    }

    /// GET /api/auth/password: whether a hub password is set (a backup to pairing codes).
    public func passwordStatus() async throws -> PasswordStatus { try await get(["api", "auth", "password"]) }

    /// PUT /api/auth/password: 12 characters or more. The owner's (with the hub token) or a member's own.
    public func setHubPassword(_ password: String) async throws -> PasswordStatus {
        try await send("PUT", ["api", "auth", "password"], JSONValue.object(["password": .string(password)]))
    }

    /// DELETE /api/auth/password (owner only): password sign-in off.
    public func clearHubPassword() async throws -> PasswordStatus { try await call("DELETE", ["api", "auth", "password"]) }
}

public struct PasswordStatus: Sendable, Hashable, Decodable {
    public var set = false
    public var setAt: Int64?

    private enum K: String, CodingKey { case set, setAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        set = try c.or(.set, false)
        setAt = try? c.opt(.setAt)
    }
}

/// models.hidden (web defaults.tsx hiddenList): one model ref or glob per line, blanks and repeats dropped.
public enum HiddenModels {
    public static func list(_ text: String) -> [String] {
        var seen = Set<String>()
        return text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && seen.insert($0).inserted }
    }
}

/// The newest release when the hub can update to it (GET /api/update's `available` and `latest.version`).
public enum HubUpdateWords {
    public static func available(_ u: JSONValue?) -> String? {
        guard u?["available"]?.bool == true, let v = u?["latest"]?["version"]?.string, !v.isEmpty else { return nil }
        return v
    }
}

public enum ConfigPath {
    /// The value at "limits.stuck.minutes" in a config.
    public static func value(_ config: JSONValue?, _ path: String) -> JSONValue? {
        path.split(separator: ".").reduce(config) { v, k in v?[String(k)] }
    }

    /// {"limits": {"stuck": {"minutes": value}}} for "limits.stuck.minutes": PATCH /api/config merges it.
    public static func patch(_ path: String, _ value: JSONValue) -> JSONValue {
        path.split(separator: ".").reversed().reduce(value) { acc, k in .object([String(k): acc]) }
    }

    /// A number box's text as the hub takes it: empty is 0 (no limit), else a finite number >= 0;
    /// whole unless `fraction`. Nil when it is not one.
    public static func number(_ text: String, fraction: Bool = false) -> Double? {
        let t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "")
        if t.isEmpty { return 0 }
        guard let n = Double(t), n.isFinite, n >= 0, fraction || n == n.rounded() else { return nil }
        return n
    }
}
