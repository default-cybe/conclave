import Foundation

// Security mode lanes (core security/lanes.ts, web chat/Security.tsx) and the live-grant chip
// (web chat/GrantChip.tsx, core security/scope.ts ScopeGrant). The first message sets
// session.meta.lane; the composer's lane chip lists the matched lanes first, each with its routing line.

public enum Lanes {
    public struct Def: Sendable, Hashable {
        public let value: String
        public let label: String
        public let short: String
        public let roles: [String]
    }

    public static let all: [Def] = [
        Def(value: "ctf", label: "CTF", short: "CTF", roles: ["sec-recon", "sec-exploiter", "sec-validator", "sec-reporter"]),
        Def(value: "variant", label: "variant (violation hunt)", short: "variant", roles: ["sec-hunter", "sec-validator", "sec-refuter", "sec-reporter"]),
        Def(value: "exploit", label: "exploit dev", short: "exploit", roles: ["sec-fuzzer", "sec-exploiter", "sec-validator", "sec-reporter"]),
        Def(value: "re", label: "RE (REA)", short: "RE", roles: ["sec-recon", "sec-hunter", "sec-validator", "sec-reporter"]),
        Def(value: "source", label: "white-box source", short: "source", roles: ["sec-hunter", "sec-validator", "sec-refuter", "sec-reporter"]),
        Def(value: "web", label: "web black-box (Caido)", short: "web", roles: ["sec-recon", "sec-hunter", "sec-tester", "sec-validator", "sec-refuter", "sec-reporter"]),
    ]

    public static func def(_ v: String) -> Def? { all.first { $0.value == v } }

    /// session.meta.lane: the lane in use and what the first message matched; unknown lanes dropped.
    public static func of(_ meta: JSONObject?) -> (lane: String, detected: [String])? {
        guard let l = meta?["lane"], let lane = l["lane"]?.string, def(lane) != nil else { return nil }
        let detected = (l["detected"]?.array ?? []).compactMap(\.string).filter { def($0) != nil }
        return (lane, detected)
    }

    /// Matched lanes first, then the rest in rank order.
    public static func order(detected: [String]) -> [String] {
        detected + all.map(\.value).filter { !detected.contains($0) }
    }

    /// The chip's words: "source", or "source · also web" when the message matched more.
    public static func chipText(lane: String, detected: [String]) -> String {
        let also = detected.filter { $0 != lane }.compactMap { def($0)?.short }
        return (def(lane)?.short ?? lane) + (also.isEmpty ? "" : " · also " + also.joined(separator: ", "))
    }

    /// "hunter Opus 5.5 · validator GLM-5.3": each role's model from Settings > Security > Roles,
    /// else the role agent's, else the session's; "all roles: X" under Same model for all work.
    public static func routing(_ lane: String, sameModel: Bool, sessionModel: String, roles: [String: String], agents: [String: String]) -> String {
        if sameModel { return "all roles: " + ModelRefs.displayName(sessionModel) }
        return (def(lane)?.roles ?? []).map { r in
            let m = roles[r].flatMap { $0.isEmpty ? nil : $0 } ?? agents[r] ?? sessionModel
            return String(r.dropFirst(r.hasPrefix("sec-") ? 4 : 0)) + " " + ModelRefs.displayName(m)
        }.joined(separator: " · ")
    }
}

/// A scope grant of a Security hunt, without its pinned scope (GET /api/sessions/:id/grants).
public struct ScopeGrant: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var hosts: [String] = []
    public var requestBudget = 0
    public var used: Int?
    public var rateRps: Double = 0
    public var issuedAt: Int64 = 0
    public var expiresAt: Int64 = 0
    public var revokedAt: Int64?

    private enum K: String, CodingKey { case id, hosts, requestBudget, used, rateRps, issuedAt, expiresAt, revokedAt }

    public init(id: String, hosts: [String], requestBudget: Int, used: Int? = nil, expiresAt: Int64, revokedAt: Int64? = nil) {
        self.id = id
        self.hosts = hosts
        self.requestBudget = requestBudget
        self.used = used
        self.expiresAt = expiresAt
        self.revokedAt = revokedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        hosts = try c.or(.hosts, [])
        requestBudget = try c.or(.requestBudget, 0)
        used = try c.opt(.used)
        rateRps = try c.or(.rateRps, 0)
        issuedAt = try c.or(.issuedAt, 0)
        expiresAt = try c.or(.expiresAt, 0)
        revokedAt = try c.opt(.revokedAt)
    }

    /// Not revoked, not expired, budget left (web grantLiveNow).
    public func live(now: Int64) -> Bool { revokedAt == nil && now < expiresAt && (used ?? 0) < requestBudget }

    /// "api.example.com 37/500".
    public var chipText: String { "\(hosts.first ?? "") \(used ?? 0)/\(requestBudget)" }
}

extension ConclaveClient {
    public func grants(_ sessionId: String) async throws -> [ScopeGrant] { try await get(["api", "sessions", sessionId, "grants"]) }
    public func revokeGrant(_ sessionId: String, _ grantId: String) async throws { try await sendUnit("POST", ["api", "sessions", sessionId, "grants", grantId, "revoke"]) }
}
