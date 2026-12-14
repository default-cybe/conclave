import Foundation

// Extensions > Sources (GET /api/extensions/sources) and Discover (core catalog: GET /api/catalog,
// /api/catalog/search, POST /api/catalog/preview and /api/catalog/install). Lenient decoders.

/// One place extensions are read from, in precedence order (later wins).
public struct ExtensionSource: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var label = ""
    public var on = true
    /// The compat key that turns it on; nil when it is always on or depends on several keys.
    public var toggle: String?
    /// Several keys, any one turns it on.
    public var toggles: [String] = []
    public var paths: [String] = []
    public var agents = 0
    public var skills = 0
    public var commands = 0

    private struct Counts: Decodable { var agents: Int?; var skills: Int?; var commands: Int? }
    private enum K: String, CodingKey { case id, label, on, toggle, paths, counts }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        label = (try? c.or(.label, id)) ?? id
        on = (try? c.or(.on, true)) ?? true
        toggle = try? c.opt(.toggle)
        toggles = (try? c.or(.toggle, [String]())) ?? []
        paths = (try? c.or(.paths, [String]())) ?? []
        let n: Counts? = try? c.opt(.counts)
        agents = n?.agents ?? 0
        skills = n?.skills ?? 0
        commands = n?.commands ?? 0
    }

    /// "3 skills, 1 command", or "Nothing yet".
    public var countWords: String {
        let parts = [(agents, "agent"), (skills, "skill"), (commands, "command")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)\($0.0 == 1 ? "" : "s")" }
        return parts.isEmpty ? "Nothing yet" : parts.joined(separator: ", ")
    }
}

/// A catalog entry (core catalog CatalogItemDto).
public struct DiscoverItem: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    /// mcp, skill, plugin, subagent, command, hook or routine
    public var kind = "skill"
    public var name = ""
    public var repo: String?
    public var stars: Int?
    public var description = ""
    public var installed = false
    public var updateAvailable = false
    /// installed.id: the install record that Update and Roll back act on.
    public var installedId: String?
    public var ready = true
    /// Missing needs, as "uvx (on the hub)".
    public var missing: [String] = []

    private struct Need: Decodable { var bin: String?; var where_: String?
        enum CodingKeys: String, CodingKey { case bin, where_ = "where" } }
    private struct Ready: Decodable { var ok: Bool?; var missing: [Need]? }
    private enum K: String, CodingKey { case id, kind, name, repo, stars, description, installed, updateAvailable, ready }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        kind = (try? c.or(.kind, "skill")) ?? "skill"
        name = (try? c.or(.name, id)) ?? id
        repo = try? c.opt(.repo)
        stars = try? c.opt(.stars)
        description = (try? c.or(.description, "")) ?? ""
        let inst: JSONValue? = try? c.opt(.installed)
        installed = inst != nil && inst != .null && inst != .bool(false)
        installedId = inst?["id"]?.string
        updateAvailable = (try? c.or(.updateAvailable, false)) ?? false
        let r: Ready? = try? c.opt(.ready)
        ready = r?.ok ?? true
        missing = (r?.missing ?? []).compactMap { n in n.bin.map { "\($0)" + (n.where_ == "hub" ? " on the hub" : "") } }
    }
}

public struct DiscoverPage: Sendable, Hashable, Decodable {
    public var items: [DiscoverItem] = []
    public var next: String?
    public var note: String?
    public var more = false
    private enum K: String, CodingKey { case items, next, note, more }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        items = (try? c.or(.items, [DiscoverItem]())) ?? []
        next = try? c.opt(.next)
        note = try? c.opt(.note)
        more = (try? c.or(.more, false)) ?? false
    }
}

/// POST /api/catalog/preview: what installing would do, before it does it.
public struct DiscoverPreview: Sendable, Hashable, Decodable {
    /// on: hub or device; hub: what Install on the hub would run for this step, or why not.
    public struct Step: Sendable, Hashable, Decodable { public var say: String; public var run: String?; public var on: String?; public var hub: HubSetupOffer? }
    public struct Input: Sendable, Hashable, Decodable, Identifiable {
        public var name: String
        public var label = ""
        public var description = ""
        public var required = false
        public var secret = false
        public var id: String { name }
        private enum K: String, CodingKey { case name, label, description, required, secret }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: K.self)
            name = try c.decode(String.self, forKey: .name)
            label = (try? c.or(.label, name)) ?? name
            description = (try? c.or(.description, "")) ?? ""
            required = (try? c.or(.required, false)) ?? false
            secret = (try? c.or(.secret, false)) ?? false
        }
    }
    public struct Warning: Sendable, Hashable, Decodable { public var level: String; public var text: String }
    public struct Need: Sendable, Hashable, Decodable {
        public var bin: String
        public var found: Bool?
        public var why: String?
    }
    public struct File: Sendable, Hashable, Decodable { public var path: String; public var role: String? }
    public struct Handoff: Sendable, Hashable, Decodable { public var label: String; public var href: String }

    public var planId = ""
    public var steps: [Step] = []
    public var inputs: [Input] = []
    public var files: [File] = []
    public var warnings: [Warning] = []
    public var needs: [Need] = []
    public var equivalent: String?
    public var license: String?
    public var handoff: Handoff?
    /// item.ready: the Needs block's Install on the hub (web cardFix).
    public var hubFix: HubFix?

    private struct Item: Decodable { var installed: JSONValue?; var ready: CatalogSetupResult.Ready? }
    private enum K: String, CodingKey { case planId, steps, inputs, files, warnings, needs, equivalent, license, handoff, item }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        planId = (try? c.or(.planId, "")) ?? ""
        steps = (try? c.or(.steps, [Step]())) ?? []
        inputs = (try? c.or(.inputs, [Input]())) ?? []
        files = (try? c.or(.files, [File]())) ?? []
        warnings = (try? c.or(.warnings, [Warning]())) ?? []
        needs = (try? c.or(.needs, [Need]())) ?? []
        equivalent = try? c.opt(.equivalent)
        license = try? c.opt(.license)
        handoff = try? c.opt(.handoff)
        if let i: Item = try? c.opt(.item) {
            let added = i.installed != nil && i.installed != .null && i.installed != .bool(false)
            let onHub = (i.ready?.missing ?? []).contains { $0.`where` == "hub" }
            hubFix = HubFix.card(installed: added, missingOnHub: onHub, offer: i.ready?.hubSetup)
        }
    }

    /// Install is allowed once every required input has a value.
    public func ready(_ values: [String: String]) -> Bool {
        !planId.isEmpty && handoff == nil && inputs.allSatisfy { !$0.required || !(values[$0.name] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
    }
}

/// POST /api/catalog/installed/:id/update-preview (core catalog UpdatePreview): what an update changes.
public struct DiscoverUpdate: Sendable, Hashable, Decodable {
    public struct Change: Sendable, Hashable, Decodable {
        public var path: String
        /// added, removed or modified
        public var change: String
        public var executable = false
        public var diff: String?
    }
    public var planId = ""
    public var from = ""
    public var to = ""
    public var changes: [Change] = []
    /// Hooks, MCP servers or scripts changed: Update asks again ("Update anyway").
    public var needsReview = false
    public var warnings: [DiscoverPreview.Warning] = []

    private enum K: String, CodingKey { case planId, from, to, changes, needsReview, warnings }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        planId = (try? c.or(.planId, "")) ?? ""
        from = (try? c.or(.from, "")) ?? ""
        to = (try? c.or(.to, "")) ?? ""
        changes = (try? c.or(.changes, [Change]())) ?? []
        needsReview = (try? c.or(.needsReview, false)) ?? false
        warnings = (try? c.or(.warnings, [DiscoverPreview.Warning]())) ?? []
    }

    /// "Changes from 1a2b3c4 to 5d6e7f8"
    public var title: String { "Changes from \(DiscoverWords.shortSha(from)) to \(DiscoverWords.shortSha(to))" }

    /// "modified, runs code"
    public static func changeWord(_ c: Change) -> String { c.change + (c.executable ? ", runs code" : "") }
}

public struct DiscoverResult: Sendable, Hashable, Decodable {
    public var ok = false
    public var warnings: [String] = []
    private enum K: String, CodingKey { case ok, warnings }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        ok = (try? c.or(.ok, false)) ?? false
        warnings = (try? c.or(.warnings, [String]())) ?? []
    }
}

public enum DiscoverWords {
    public static let kinds: [(String, String)] = [("", "All"), ("mcp", "MCP servers"), ("skill", "Skills"), ("plugin", "Plugins"), ("subagent", "Agents"), ("command", "Commands"), ("hook", "Hooks")]

    /// The first 7 characters of a commit, as web words.ts shortSha.
    public static func shortSha(_ s: String?) -> String { String((s ?? "").prefix(7)) }

    public static func kindWord(_ k: String) -> String {
        if k == "mcp" { return "MCP server" }
        if k == "subagent" { return "agent" }
        return k
    }

    /// "MCP server, owner/repo, 1.2k stars"
    public static func line(_ i: DiscoverItem) -> String {
        var parts = [kindWord(i.kind)]
        if let r = i.repo { parts.append(r) }
        if let s = i.stars { parts.append(s >= 1000 ? String(format: "%.1fk stars", Double(s) / 1000) : "\(s) stars") }
        return parts.joined(separator: ", ")
    }
}

extension ConclaveClient {
    public func discover(kind: String?) async throws -> DiscoverPage {
        try await get(["api", "catalog"], query: [("kind", kind.flatMap { $0.isEmpty ? nil : $0 }), ("limit", "60")])
    }
    public func discoverSearch(_ q: String, kind: String?) async throws -> DiscoverPage {
        try await get(["api", "catalog", "search"], query: [("q", q), ("kind", kind.flatMap { $0.isEmpty ? nil : $0 })])
    }
    public func discoverPreview(_ id: String) async throws -> DiscoverPreview {
        try await send("POST", ["api", "catalog", "preview"], JSONValue.object(["id": .string(id)]))
    }
    public func discoverUpdatePreview(_ installedId: String) async throws -> DiscoverUpdate {
        try await send("POST", ["api", "catalog", "installed", installedId, "update-preview"], JSONValue.object([:]))
    }
    /// POST update with the preview's plan; answers the record with its new sha.
    public func discoverUpdate(_ installedId: String, planId: String) async throws {
        try await sendUnit("POST", ["api", "catalog", "installed", installedId, "update"], JSONValue.object(["planId": .string(planId)]))
    }
    /// POST rollback: back to the commit before the last update.
    public func discoverRollback(_ installedId: String) async throws {
        try await sendUnit("POST", ["api", "catalog", "installed", installedId, "rollback"], JSONValue.object([:]))
    }
    public func discoverInstall(planId: String, values: [String: String]) async throws -> DiscoverResult {
        try await send("POST", ["api", "catalog", "install"], JSONValue.object(["planId": .string(planId), "values": .object(values.mapValues(JSONValue.string))]))
    }
}
