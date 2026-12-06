import Foundation

/// GET /api/invite/<secret> (core client people.ts InviteInfo): whose account the link is for.
public struct InviteInfo: Sendable, Hashable, Decodable {
    /// The sign-in name.
    public var name = ""
    /// What the apps call them. Missing on an older hub.
    public var displayName: String?
    public var hub = ""
    public var expiresAt: Double = 0

    private enum K: String, CodingKey { case name, displayName, hub, expiresAt }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
        hub = try c.decodeIfPresent(String.self, forKey: .hub) ?? ""
        expiresAt = try c.decodeIfPresent(Double.self, forKey: .expiresAt) ?? 0
    }
}

/// An invite link from the owner (web connect/InvitePage.tsx, docs/design/ACCOUNTS.md 4):
/// https://<hub>/invite/<secret>. It works once and for 7 days.
public enum InviteLink {
    /// The web's MIN: a password of at least 12 characters.
    public static let minPassword = 12

    /// The hub's address and the secret, from a pasted or opened link. Nil when it is not one.
    public static func parse(_ raw: String) -> (base: String, secret: String)? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let c = URLComponents(string: s), let scheme = c.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = c.host, !host.isEmpty else { return nil }
        // encoded: a secret with %2F stays one segment
        let parts = c.percentEncodedPath.split(separator: "/").map(String.init)
        guard let i = parts.lastIndex(of: "invite"), i + 1 == parts.count - 1, !parts[i + 1].isEmpty else { return nil }
        // a hub served under a path prefix keeps it
        let prefix = parts[..<i].map { "/" + $0 }.joined()
        let port = c.port.map { ":\($0)" } ?? ""
        return ("\(scheme)://\(host)\(port)\(prefix)", parts[i + 1].removingPercentEncoding ?? parts[i + 1])
    }

    /// What is wrong with the two passwords, as the web words it; nil when Join can go.
    public static func problem(_ password: String, _ again: String) -> String? {
        if !password.isEmpty, password.count < minPassword { return "At least \(minPassword) characters." }
        if !again.isEmpty, again != password { return "The two do not match." }
        return nil
    }

    public static func ready(_ password: String, _ again: String) -> Bool { password.count >= minPassword && again == password }
}

extension ConclaveClient {
    /// GET /api/invite/<secret> (no auth): whose account it is. Fails once used or after 7 days.
    public func invite(secret: String) async throws -> InviteInfo {
        try await call("GET", ["api", "invite", secret], auth: false)
    }

    /// POST /api/invite/<secret> (no auth): set the password and sign in, as a pairing does.
    public func acceptInvite(secret: String, password: String, name: String, platform: String = "ios") async throws -> PairResponse {
        let body = JSONValue.object(["password": .string(password), "name": .string(name), "platform": .string(platform)])
        return try await call("POST", ["api", "invite", secret], body: try Wire.encoder().encode(body), auth: false)
    }
}
