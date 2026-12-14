import Foundation

/// A need of a suggested routine (core scheduler/suggestions.ts SuggestionNeed).
public struct SuggestionNeed: Sendable, Hashable, Decodable {
    /// agent, mcp, bin, secret, note or skill
    public var kind = ""
    public var id = ""
    public var label = ""
    /// Discover item that provides it.
    public var catalog: String?
    public var optional = false

    private enum CodingKeys: String, CodingKey { case kind, id, label, catalog, optional }
    public init(kind: String, id: String, label: String, catalog: String? = nil, optional: Bool = false) {
        self.kind = kind
        self.id = id
        self.label = label
        self.catalog = catalog
        self.optional = optional
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.or(.kind, "")
        id = try c.or(.id, "")
        label = try c.or(.label, "")
        catalog = try c.opt(.catalog)
        optional = try c.or(.optional, false)
    }
}

/// One suggested routine (GET /api/routines/suggestions, core RoutineSuggestionDto).
public struct RoutineSuggestion: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var name = ""
    public var description = ""
    public var schedule = ""
    public var agent: String?
    public var prompt = ""
    public var cwd: String?
    /// memory, homelab, security, dev, uni or meta
    public var category = "meta"
    public var replacedBy: String?
    public var recommended = false
    public var enabledByDefault = true
    /// hub, proxmox, workstation, laptop or each
    public var deviceRole = "hub"
    public var eachOf: [String]?
    public var hubNeedsRepos = false
    /// Set when the owner must pick the folder; the text is the hint.
    public var askCwd: String?
    public var allow: [String] = []
    public var deny: [String] = []
    public var precheck: String?
    /// always, on_error, on_attention or never
    public var notify: String?
    public var outputs = ""
    public var risk = ""
    public var requires: [SuggestionNeed] = []
    public var added: [String] = []
    public var missing: [SuggestionNeed] = []
    public var waitingOn: [String] = []

    private enum CodingKeys: String, CodingKey {
        case id, name, description, schedule, agent, prompt, cwd, category, replacedBy, recommended, enabledByDefault, deviceRole, eachOf,
             hubNeedsRepos, askCwd, allow, deny, precheck, notify, outputs, risk, requires, added, missing, waitingOn
    }
    public init(id: String, name: String, category: String = "meta", deviceRole: String = "hub", recommended: Bool = true) {
        self.id = id
        self.name = name
        self.category = category
        self.deviceRole = deviceRole
        self.recommended = recommended
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.or(.name, "")
        description = try c.or(.description, "")
        schedule = try c.or(.schedule, "")
        agent = try c.opt(.agent)
        prompt = try c.or(.prompt, "")
        cwd = try c.opt(.cwd)
        category = try c.or(.category, "meta")
        replacedBy = try c.opt(.replacedBy)
        recommended = try c.or(.recommended, false)
        enabledByDefault = try c.or(.enabledByDefault, true)
        deviceRole = try c.or(.deviceRole, "hub")
        eachOf = try c.opt(.eachOf)
        hubNeedsRepos = try c.or(.hubNeedsRepos, false)
        askCwd = try c.opt(.askCwd)
        allow = try c.or(.allow, [])
        deny = try c.or(.deny, [])
        precheck = try c.opt(.precheck)
        notify = try c.opt(.notify)
        outputs = try c.or(.outputs, "")
        risk = try c.or(.risk, "")
        requires = try c.or(.requires, [])
        added = try c.or(.added, [])
        missing = try c.or(.missing, [])
        waitingOn = try c.or(.waitingOn, [])
    }
}

/// GET /api/routines/suggestions.
public struct RoutineSuggestions: Sendable, Hashable, Decodable {
    public var suggestions: [RoutineSuggestion] = []
    /// Suggested agents and whether one with that name exists.
    public var agents: [String: Bool] = [:]
    public var hubHome: String?
    public var hubRepos = false

    private enum CodingKeys: String, CodingKey { case suggestions, agents, hubHome, hubRepos }
    private struct Exists: Decodable { var exists = false }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        suggestions = try c.or(.suggestions, [])
        agents = (try c.or(.agents, [String: Exists]())).mapValues(\.exists)
        hubHome = try c.opt(.hubHome)
        hubRepos = try c.or(.hubRepos, false)
    }
}

/// POST /api/routines/suggestions/:id/add (core AddSuggestionRequest).
public struct AddSuggestionInput: Sendable, Hashable, Encodable {
    public struct Overrides: Sendable, Hashable, Encodable {
        public var schedule: String?
        public var prompt: String?
        public var notify: String?
        public var timezone: String?
        /// May only drop rules.
        public var allow: [String]?
        public init() {}
    }
    public var devices: [String]
    public var cwd: String?
    public var enabled: Bool
    public var overrides: Overrides
    public init(devices: [String], cwd: String?, enabled: Bool, overrides: Overrides) {
        self.devices = devices
        self.cwd = cwd
        self.enabled = enabled
        self.overrides = overrides
    }
}

public struct AddSuggestionResult: Sendable, Hashable, Decodable {
    public var routines: [Routine] = []
    public var agentCreated: String?

    private enum CodingKeys: String, CodingKey { case routines, agentCreated }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        routines = try c.or(.routines, [])
        agentCreated = try c.opt(.agentCreated)
    }
}

/// GET /api/routines/templates: a routine input plus id and description. Kept whole, so Use sends
/// every field the template sets (mode, notify, allow, template id), with the editor's changes on top.
public struct RoutineTemplate: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var raw: JSONObject

    public var name: String { raw["name"]?.string ?? id }
    public var description: String { raw["description"]?.string ?? "" }
    public var schedule: String { raw["schedule"]?.string ?? "" }
    public var agent: String? { raw["agent"]?.string }
    public var prompt: String { raw["prompt"]?.string ?? "" }

    public init(id: String, raw: JSONObject) {
        self.id = id
        self.raw = raw
    }
    public init(from decoder: Decoder) throws {
        let o = try JSONObject(from: decoder)
        guard let id = o["id"]?.string else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "template without id"))
        }
        self.id = id
        raw = o
    }

    /// The body for POST /api/routines: the template's fields without id and description, the edits on top.
    public func input(_ edits: JSONObject) -> JSONObject {
        var o = raw
        o["id"] = nil
        o["description"] = nil
        for (k, v) in edits { o[k] = v }
        return o
    }
}
