import Foundation

// Session actions: fork, rewind, and moving a session to another device or agent
// (packages/server/src/routes.ts fork, rewind, PATCH; routes-projects.ts move; Android ConclaveClient.kt).
extension ConclaveClient {
    /// A new session with this one's messages, up to and including `fromSeq` when given (all of them otherwise).
    public func forkSession(_ id: String, fromSeq: Int64? = nil) async throws -> Session {
        let body: JSONObject = fromSeq.map { ["fromSeq": .number(Double($0))] } ?? [:]
        return try await send("POST", ["api", "sessions", id, "fork"], JSONValue.object(body))
    }

    /// The hub keeps messages up to `seq` and drops the rest; `restoreFiles` undoes file changes made after it.
    public func rewind(_ id: String, seq: Int64, restoreFiles: Bool = false) async throws -> Session {
        try await send("POST", ["api", "sessions", id, "rewind"], JSONValue.object(["seq": .number(Double(seq)), "restoreFiles": .bool(restoreFiles)]))
    }

    /// Run the session on another device, in `cwd` or the folder the hub finds there. Not resolved: `line` says why.
    public func moveSession(_ id: String, device: String, cwd: String? = nil) async throws -> MoveResult {
        var body: JSONObject = ["device": .string(device)]
        if let cwd { body["cwd"] = .string(cwd) }
        return try await send("POST", ["api", "sessions", id, "move"], JSONValue.object(body))
    }

    /// GET /api/agents: the agents this account sees (routes.ts agentsFor).
    public func agents() async throws -> [AgentDef] { try await get(["api", "agents"]) }

    /// PUT /api/agents/:name with AgentEdit.body: saves the file (a member's own one) and answers with it.
    public func saveAgent(_ name: String, _ body: JSONObject) async throws -> AgentDef {
        try await send("PUT", ["api", "agents", name], JSONValue.object(body))
    }

    /// DELETE /api/agents/:name: a user or member file; a copy over a built-in brings the shipped one back.
    public func deleteAgent(_ name: String) async throws { try await sendUnit("DELETE", ["api", "agents", name]) }

    /// GET /api/agents/:name/default (owner only; 404 for an agent that does not ship).
    public func agentDefault(_ name: String) async throws -> AgentDefaultInfo { try await get(["api", "agents", name, "default"]) }

    /// The agent editor's lists: GET /api/tools, /api/skills and /api/mcp.
    public func tools() async throws -> [ToolInfo] { try await get(["api", "tools"]) }
    public func skills() async throws -> [NamedItem] { try await get(["api", "skills"]) }
    public func mcpServers() async throws -> [NamedItem] { try await get(["api", "mcp"]) }

    /// Agent, device and folder: PATCH fields SessionPatch leaves out. A new device on an agent session goes
    /// through the move's folder search and answers 409 when none was found (routes-projects.ts patchSession).
    public func updateSession(_ id: String, _ patch: SessionPlacePatch) async throws -> Session {
        try await send("PATCH", ["api", "sessions", id], JSONValue.object(patch.json))
    }
}

public struct SessionPlacePatch: Sendable, Hashable {
    public var agent: String?
    public var device: String?
    public var cwd: String?
    /// Move to Code (Android continueAsSession): the chat becomes an agent session.
    public var kind: SessionKind?
    public var permissionMode: PermissionMode?
    public var title: String?

    public init(agent: String? = nil, device: String? = nil, cwd: String? = nil, kind: SessionKind? = nil, permissionMode: PermissionMode? = nil, title: String? = nil) {
        self.agent = agent
        self.device = device
        self.cwd = cwd
        self.kind = kind
        self.permissionMode = permissionMode
        self.title = title
    }

    var json: JSONObject {
        var o: JSONObject = [:]
        if let agent { o["agent"] = .string(agent) }
        if let device { o["device"] = .string(device) }
        if let cwd { o["cwd"] = .string(cwd) }
        if let kind { o["kind"] = .string(kind.rawValue) }
        if let permissionMode { o["permissionMode"] = .string(permissionMode.rawValue) }
        if let title { o["title"] = .string(title) }
        return o
    }
}

/// POST /api/sessions/:id/move (core client/projects.ts MoveResult), the fields an app shows.
public struct MoveResult: Sendable, Hashable, Decodable {
    public var resolved = false
    /// "Moved to macbook at ~/Developer/portfolio (Syncthing)." or why it did not move.
    public var line = ""
    public var session: Session?
    /// offline, not-found or mismatch when not resolved.
    public var reason: String?
    /// Not resolved: the closest folders, a remote to clone, and where Choose folder starts.
    public var candidates: [FolderCandidate] = []
    public var cloneUrl: String?
    public var browseFrom: String?

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        resolved = try c.or(.resolved, false)
        line = try c.or(.line, "")
        session = try c.opt(.session)
        reason = try c.opt(.reason)
        candidates = (try? c.opt(.candidates)) ?? []
        cloneUrl = try? c.opt(.cloneUrl)
        browseFrom = try? c.opt(.browseFrom)
    }

    private enum CodingKeys: String, CodingKey { case resolved, line, session, reason, candidates, cloneUrl, browseFrom }
}
