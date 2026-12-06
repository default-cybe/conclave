import Foundation

// Hooks > Recipes and Built in (web hooks/Recipes.tsx, RecipeSheet.tsx, recipe-words.ts, BuiltIn.tsx) and
// Discover's "Install on the hub" (web discover/HubSetup.tsx, hub-setup.ts). Optional fields so an older hub decodes.

public struct RecipeInstall: Sendable, Hashable, Decodable {
    /// user, project, claude-code, codex or gemini
    public var scope: String
    public var cwd: String?
    public var device: String?
    public var env: [String: String]?
    public init(scope: String, cwd: String? = nil, device: String? = nil, env: [String: String]? = nil) {
        self.scope = scope
        self.cwd = cwd
        self.device = device
        self.env = env
    }
}

public struct RecipeHandler: Sendable, Hashable, Decodable {
    public var event: String
    public var matcher: String?
    public var `if`: String?
    public var type: String
    public var command: String?
    public var prompt: String?
    public var timeout: Double?
    public var async: Bool?
    /// hub or device
    public var runOn: String?
    public init(event: String, matcher: String? = nil, type: String = "command", command: String? = "{script}", timeout: Double? = nil, runOn: String? = "hub") {
        self.event = event
        self.matcher = matcher
        self.type = type
        self.command = command
        self.timeout = timeout
        self.runOn = runOn
    }
}

public struct RecipeEnvVar: Sendable, Hashable, Decodable {
    public var name: String
    public var `default`: String
    public var description: String
}

public struct RecipeReady: Sendable, Hashable, Decodable {
    public var ok: Bool
    public var missing: [String]
}

/// GET /api/hooks/recipes (a row) and GET /api/hooks/recipes/:id (script, tests and scriptPath too).
public struct HookRecipe: Sendable, Hashable, Decodable, Identifiable {
    public struct Test: Sendable, Hashable, Decodable {
        public var name: String
        public var event: String
        public var matcherValue: String?
        public var input: JSONObject?
    }
    public var id: String
    public var title: String
    public var summary: String
    public var category: String
    public var recommended: Bool
    public var handlers: [RecipeHandler]
    public var needs: [String]
    public var env: [RecipeEnvVar]?
    public var targets: [String]
    public var budget: String
    public var safety: String
    public var source: String?
    public var testCount: Int?
    public var installed: [RecipeInstall]
    public var ready: RecipeReady?
    public var script: String?
    public var tests: [Test]?
    public var scriptPath: String?
}

public struct RecipeTestResult: Sendable, Hashable, Decodable {
    public var name: String
    public var ok: Bool
    public var why: String?
}

public struct RecipeInstallResult: Sendable, Hashable, Decodable {
    public var tests: [RecipeTestResult]
    public var file: String?
    public var note: String?
}

public struct BuiltinHook: Sendable, Hashable, Decodable, Identifiable {
    public struct Run: Sendable, Hashable, Decodable {
        public var at: Int64
        public var result: String
        public var durationMs: Double?
        public var contextChars: Int?
        public var stdout: String?
    }
    public var id: String
    public var event: String
    public var label: String
    public var description: String
    public var enabled: Bool
    public var canDisable: Bool
    public var budgetChars: Int?
    public var lastRun: Run?
    public var tokensPerSession: Int?
    public var setting: String?
    public var onFor: String?
}

public enum RecipeWords {
    public struct Goal: Sendable, Hashable { public var value: String; public var label: String; public var cats: [String]; public var gloss: String }
    public static let goals: [Goal] = [
        .init(value: "all", label: "All", cats: [], gloss: ""),
        .init(value: "safety", label: "Safety", cats: ["safety", "homelab"], gloss: "Stop work from being thrown away: git, Proxmox, MCP writes."),
        .init(value: "security", label: "Security", cats: ["security"], gloss: "Keep secrets out of tool calls and catch injected instructions."),
        .init(value: "token-savers", label: "Token savers", cats: ["token-savers"], gloss: "Shrink what the model reads: test output, MCP JSON, subagent prompts."),
        .init(value: "memory", label: "Memory", cats: ["memory"], gloss: "Keep what matters across compaction and sessions, in Conclave and other CLIs."),
        .init(value: "verification", label: "Verification", cats: ["verification"], gloss: "Make the agent show evidence before it says done."),
        .init(value: "minimal-code", label: "Minimal code", cats: ["minimal-code"], gloss: "Push back on new dependencies and oversized diffs."),
        .init(value: "other", label: "Other", cats: ["quality", "ctf", "self-improvement"], gloss: "Formatting, CTF notes and traces for recursive-improve."),
    ]
    /// The starter set; web recipe-words.ts STARTER.
    public static let starter = ["git-work-saver", "secrets-firewall", "proxmox-guard", "mcp-write-gate", "injection-tripwire", "test-output-trim", "new-dependency-gate", "stop-verify"]

    public static func category(_ c: String) -> String {
        c == "token-savers" ? "token saver" : c == "minimal-code" ? "minimal code" : c
    }

    public static func inGoal(_ r: HookRecipe, _ goal: String) -> Bool {
        goal == "all" || (goals.first { $0.value == goal }?.cats.contains(r.category) ?? false)
    }

    /// Recommended first, then by goal order.
    public static func shown(_ list: [HookRecipe], goal: String) -> [HookRecipe] {
        let rank = { (r: HookRecipe) in goals.firstIndex { $0.cats.contains(r.category) } ?? goals.count }
        return list.filter { inGoal($0, goal) }.enumerated().sorted { a, b in
            (a.element.recommended ? 0 : 1, rank(a.element), a.offset) < (b.element.recommended ? 0 : 1, rank(b.element), b.offset)
        }.map(\.element)
    }

    public static func cli(_ c: String) -> String {
        ["claude-code": "Claude Code", "codex": "Codex", "gemini": "Gemini CLI", "conclave": "Conclave"][c] ?? c
    }

    /// "this hub", "project ~/code/x", "Claude Code on studio".
    public static func installed(_ i: RecipeInstall, device: (String) -> String = { $0 }) -> String {
        if i.scope == "user" { return "this hub" }
        if i.scope == "project" {
            let p = (i.cwd ?? "").replacingOccurrences(of: #"^/(home/[^/]+|root)"#, with: "~", options: .regularExpression)
            return "project " + p
        }
        return "\(cli(i.scope)) on \(device(i.device ?? "local"))"
    }

    /// "PreToolUse Bash"; a matcher over 40 chars is cut.
    public static func handler(_ h: RecipeHandler) -> String {
        let m = h.matcher.map { $0.count > 40 ? String($0.prefix(37)) + "…" : $0 }
        return [h.event, m].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// The row's first words: one handler's line, or "PreToolUse and Stop".
    public static func events(_ hs: [RecipeHandler]) -> String {
        var seen: [String] = []
        for h in hs where !seen.contains(h.event) { seen.append(h.event) }
        if seen.count == 1, hs.count == 1 { return handler(hs[0]) }
        return seen.joined(separator: " and ")
    }

    public static func meta(_ r: HookRecipe, device: (String) -> String = { $0 }) -> String {
        let n = r.testCount ?? r.tests?.count ?? 0
        var parts = [events(r.handlers), category(r.category)]
        if r.recommended { parts.append("recommended") }
        parts.append(n == 1 ? "1 test" : "\(n) tests")
        if !r.installed.isEmpty { parts.append("added to " + r.installed.map { installed($0, device: device) }.joined(separator: " and ")) }
        return parts.joined(separator: ", ")
    }

    /// The settings file a recipe goes into.
    public static func file(where w: String, cli c: String, cwd: String?, device: String) -> String {
        switch w {
        case "user": return "~/.conclave/config.json"
        case "project": return "\(cwd ?? "<project>")/.conclave/settings.json"
        default:
            let f = ["claude-code": "~/.claude/settings.json", "codex": "~/.codex/hooks.json", "gemini": "~/.gemini/settings.json"][c] ?? c
            return "\(f) on \(device)"
        }
    }

    /// Tunables may hold only these characters (web RecipeSheet badEnv).
    public static func envOK(_ v: String) -> Bool { v.range(of: #"^[\w ./:,@%+=-]*$"#, options: .regularExpression) != nil }

    private static func shq(_ v: String) -> String { "'" + v.replacingOccurrences(of: "'", with: "'\\''") + "'" }

    /// The exact hooks JSON the recipe adds (web RecipeSheet config), with changed tunables as NAME='v' prefixes.
    public static func config(_ r: HookRecipe, changed: [String: String], where w: String, cli c: String, scriptPath: String) -> String {
        let prefix = changed.keys.sorted().map { "\($0)=\(shq(changed[$0]!)) " }.joined()
        var out: [String: [JSONValue]] = [:]
        for h in r.handlers {
            var hd: JSONObject = h.type == "prompt"
                ? ["type": .string("prompt"), "prompt": .string(h.prompt ?? "")]
                : ["type": .string("command"), "command": .string(prefix + (h.command ?? "{script}").replacingOccurrences(of: "{script}", with: scriptPath))]
            if let t = h.timeout { hd["timeout"] = .number(t) }
            if let i = h.`if` { hd["if"] = .string(i) }
            if h.async == true { hd["async"] = .bool(true) }
            if w != "cli" { hd["recipe"] = .string(r.id) }
            // Codex has no lookaround in its regex crate; the hub drops those groups
            let m = h.matcher.map { w == "cli" && c == "codex" ? $0.replacingOccurrences(of: #"\(\?<?[=!][^()]*\)"#, with: "", options: .regularExpression) : $0 }
            var g: JSONObject = ["hooks": .array([.object(hd)])]
            if let m, !m.isEmpty { g["matcher"] = .string(m) }
            out[h.event, default: []].append(.object(g))
        }
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        let v = JSONValue.object(["hooks": .object(out.mapValues(JSONValue.array))])
        return (try? enc.encode(v)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
    }

    /// "Added 8 recipes. Every test passed." or "Added 7 of 8. X: 1 of 3 tests failed."
    public static func starterLine(ok: Int, of total: Int, failed: Int, notes: [String]) -> String {
        if failed == 0 && notes.isEmpty { return "Added \(ok == 1 ? "1 recipe" : "\(ok) recipes"). Every test passed." }
        return "Added \(ok) of \(total). " + notes.joined(separator: ". ") + "."
    }

    private static let resultWords = ["allow": "allowed", "deny": "denied", "ask": "asked you", "block": "blocked", "rewrite": "changed input",
                                      "replace": "replaced output", "context": "added context", "stop": "stopped the turn", "noop": "no change",
                                      "error": "error", "timeout": "timed out", "async": "ran in background", "skipped": "skipped"]
    public static func result(_ r: String) -> String { resultWords[r] ?? r }
}

// MARK: - Discover: Install on the hub

public struct HubSetupOffer: Sendable, Hashable, Decodable {
    public struct Command: Sendable, Hashable, Decodable { public var say: String; public var run: String }
    public struct ByHand: Sendable, Hashable, Decodable { public var bin: String; public var why: String; public var run: String?; public var root: Bool? }
    /// {step, variant}, {bin} or {missing: true}
    public var target: JSONObject?
    public var user: String?
    public var home: String?
    public var commands: [Command]
    public var byHand: [ByHand]?
    public var checks: [String]?
    public var why: String?
    public var refusal: String?
    public var done: Bool?

    public var runnable: Bool { !commands.isEmpty && refusal == nil }
}

public struct CatalogSetupResult: Sendable, Hashable, Decodable {
    public struct Need: Sendable, Hashable, Decodable { public var bin: String; public var `where`: String? }
    public struct Ready: Sendable, Hashable, Decodable { public var ok: Bool?; public var missing: [Need]?; public var hubSetup: HubSetupOffer? }
    public var ok: Bool
    public var exitCode: Int?
    public var timedOut: Bool?
    public var ran: [String]
    public var tail: String?
    public var ready: Ready?
    public var note: String?
}

/// What a card, a step or the Needs block shows (web hub-setup.ts HubFix).
public enum HubFix: Sendable, Hashable {
    case run(HubSetupOffer)
    case manual(line: String, command: String?)
    case done(String)

    public static let label = "Install on the hub"
    public var isRun: Bool { if case .run = self { return true }; return false }

    private static func firstManual(_ b: [HubSetupOffer.ByHand]) -> String? {
        b.first { $0.root == true && $0.run != nil }?.run ?? b.first { $0.run != nil }?.run
    }

    private static func list(_ xs: [String]) -> String {
        xs.count < 2 ? (xs.first ?? "") : xs.dropLast().joined(separator: ", ") + " and " + xs.last!
    }

    /// The item's missing hub needs: the button, or why not with the command to copy. Nil once added.
    public static func card(installed: Bool, missingOnHub: Bool, offer: HubSetupOffer?) -> HubFix? {
        guard !installed, missingOnHub, let o = offer else { return nil }
        if o.runnable { return .run(o) }
        return .manual(line: o.why ?? "Install it on the hub by hand.", command: firstManual(o.byHand ?? []))
    }

    public static func step(run: String?, on: String?, offer: HubSetupOffer?, hub: String, device: String = "the device") -> HubFix? {
        guard let run, !run.isEmpty else { return nil }
        if on == "device" { return .manual(line: "This runs on \(device), not on \(hub). Run it there.", command: nil) }
        guard let o = offer else { return nil }
        if o.runnable {
            if o.done == true { let c = o.checks ?? []; return .done("Done: \(list(c)) \(c.count > 1 ? "are" : "is") on \(hub).") }
            return .run(o)
        }
        let cmd = firstManual(o.byHand ?? [])
        return .manual(line: o.why ?? "Run it by hand.", command: cmd == run ? nil : cmd)
    }

    /// The body for POST /api/catalog/items/:id/setup: the target and the exact commands shown.
    public static func request(_ o: HubSetupOffer) -> JSONObject {
        var b: JSONObject = ["commands": .array(o.commands.map { .string($0.run) })]
        let t = o.target ?? [:]
        if let s = t["step"] { b["step"] = s; b["variant"] = t["variant"] ?? .number(0) } else if let bin = t["bin"] { b["bin"] = bin }
        return b
    }

    public static func confirm(_ o: HubSetupOffer, hub: String) -> String {
        let n = o.commands.count
        return "\(n == 1 ? "This runs" : "These \(n) run") on \(hub) as \(o.user ?? "the hub's user"), in \(o.home ?? "its home")\(n > 1 ? ", one after another, and stop at the first that fails" : ""). Nothing runs with sudo."
    }

    public static func result(_ r: CatalogSetupResult, hub: String) -> (ok: Bool, text: String) {
        let note = r.note.map { " " + $0 } ?? ""
        if !r.ok {
            let what = r.ran.count > 1 ? r.ran.last.map { " at " + $0.split(separator: " ").prefix(3).joined(separator: " ") } ?? "" : ""
            return (false, r.timedOut == true ? "Stopped after 10 minutes\(what)." : "Failed\(what) with exit code \(r.exitCode.map(String.init) ?? "none").")
        }
        let still = (r.ready?.missing ?? []).filter { $0.`where` == "hub" }.map(\.bin)
        if !still.isEmpty { return (false, "It ran, but \(list(still)) \(still.count > 1 ? "are" : "is") still missing on \(hub).\(note)") }
        return (true, "Installed. Ready to add.\(note)")
    }
}

extension ConclaveClient {
    public func hookRecipes(cwd: String? = nil) async throws -> [HookRecipe] { try await get(["api", "hooks", "recipes"], query: [("cwd", cwd)]) }
    public func hookRecipe(_ id: String) async throws -> HookRecipe { try await get(["api", "hooks", "recipes", id]) }
    public func testHookRecipe(_ id: String) async throws -> [RecipeTestResult] { try await call("POST", ["api", "hooks", "recipes", id, "test"]) }
    /// where: user or project (cwd), or cli with target {cli, device}.
    public func installHookRecipe(_ id: String, project cwd: String?, env: [String: String], target: (cli: String, device: String)?, force: Bool) async throws -> RecipeInstallResult {
        var b: JSONObject = ["scope": .string(cwd == nil ? "user" : "project"), "env": .object(env.mapValues(JSONValue.string))]
        if let cwd { b["cwd"] = .string(cwd) }
        if let t = target { b["target"] = .object(["cli": .string(t.cli), "device": .string(t.device)]) }
        if force { b["force"] = .bool(true) }
        return try await send("POST", ["api", "hooks", "recipes", id, "install"], JSONValue.object(b))
    }
    public func removeHookRecipe(_ id: String, from i: RecipeInstall) async throws {
        let q: [(String, String?)] = i.scope == "user" || i.scope == "project" ? [("scope", i.scope), ("cwd", i.cwd)] : [("cli", i.scope), ("device", i.device)]
        _ = try await request("DELETE", ["api", "hooks", "recipes", id], query: q)
    }
    public func builtinHooks() async throws -> [BuiltinHook] { try await get(["api", "hooks", "builtin"]) }
    public func setBuiltinHook(_ id: String, enabled: Bool? = nil, budgetChars: Int? = nil) async throws -> BuiltinHook {
        var b: JSONObject = [:]
        if let enabled { b["enabled"] = .bool(enabled) }
        if let budgetChars { b["budgetChars"] = .number(Double(budgetChars)) }
        return try await send("PATCH", ["api", "hooks", "builtin", id], JSONValue.object(b))
    }
    public func catalogSetup(_ id: String, _ body: JSONObject) async throws -> CatalogSetupResult {
        try await send("POST", ["api", "catalog", "items", id, "setup"], JSONValue.object(body))
    }
}
