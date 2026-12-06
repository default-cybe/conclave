import Foundation

/// First-run setup (web features/onboarding steps.ts, lib/onboarding.ts): four steps, then Chat.
/// The hub config carries the state so every client agrees: ui.onboarded or setup.completedAt.
public enum Setup {
    public struct Step: Sendable, Hashable {
        public let id: String
        public let name: String
        /// The line under the name on the Welcome strip.
        public let line: String
        public let lede: String
        public let skippable: Bool
    }

    public static let steps: [Step] = [
        Step(id: "welcome", name: "Welcome", line: "Set up or connect", lede: "", skippable: false),
        Step(id: "hub", name: "Hub", line: "Name and access", lede: "The hub stores your keys, chats and memory. Your other devices connect to it.", skippable: false),
        Step(id: "model", name: "Connect a model", line: "One plan or one key", lede: "Sign in with a plan you already pay for, such as Claude, ChatGPT or Gemini, or paste one API key. Conclave tests it and uses it as the default model.", skippable: true),
        Step(id: "yours", name: "Make it yours", line: "Memory and modes", lede: "Choose whether Conclave remembers you, and which extra modes you want. Settings changes both later.", skippable: false),
    ]

    /// True, false, or nil while the config is not loaded. Either marker counts as done.
    public static func done(_ config: JSONValue?) -> Bool? {
        guard let config else { return nil }
        return ConfigPath.value(config, "ui.onboarded")?.bool == true || ConfigPath.value(config, "setup.completedAt") != nil
    }

    /// Only an owner is sent to setup: a member has nothing of the hub's to set (web setupRedirect).
    public static func shows(owner: Bool, config: JSONValue?) -> Bool { owner && done(config) == false }

    /// "Skip setup": the apps stop asking.
    public static let skipPatch: JSONValue = .object(["ui": .object(["onboarded": .bool(true)])])

    /// The last step: both markers.
    public static func finishPatch(now: Date = Date()) -> JSONValue {
        .object(["ui": .object(["onboarded": .bool(true)]), "setup": .object(["completedAt": .number((now.timeIntervalSince1970 * 1000).rounded())])])
    }

    /// Where to resume (web readProgress): the step saved in setup.progress.step, else Welcome.
    /// Ids saved by the old thirteen step setup that are not one of these steps resume at the last one.
    public static func resumeStep(_ config: JSONValue?) -> Int {
        guard let id = config.flatMap({ ConfigPath.value($0, "setup.progress.step")?.string }), !id.isEmpty else { return 0 }
        return steps.firstIndex { $0.id == id } ?? steps.count - 1
    }

    /// Save that a step was finished or skipped and where to resume (web recordStep), so another client
    /// or a relaunch opens at the same step.
    public static func progressPatch(_ config: JSONValue?, step id: String, skipped: Bool, resumeAt: String, now: Date = Date()) -> JSONValue {
        var done = (config.flatMap { ConfigPath.value($0, "ui.onboardingSteps")?.array } ?? []).compactMap(\.string)
        var skips = (config.flatMap { ConfigPath.value($0, "setup.progress.skipped")?.array } ?? []).compactMap(\.string)
        if !skipped {
            if !done.contains(id) { done.append(id) }
            skips.removeAll { $0 == id }
        } else if !done.contains(id), !skips.contains(id) {
            skips.append(id)
        }
        let progress: JSONObject = ["step": .string(resumeAt), "skipped": .array(skips.map(JSONValue.string)), "updatedAt": .number((now.timeIntervalSince1970 * 1000).rounded())]
        return .object(["ui": .object(["onboardingSteps": .array(done.map(JSONValue.string))]), "setup": .object(["progress": .object(progress)])])
    }

    // MARK: Set up later (web onboarding/SetupLater.tsx, progress.ts laterDone)

    /// The old setup pages that are not one of the four steps.
    public static let later: [Step] = [
        Step(id: "extensions", name: "Extension packs", line: "Recommended tools", lede: "", skippable: false),
        Step(id: "agents", name: "Coding agents", line: "Claude Code, Codex and others as engines", lede: "", skippable: false),
        Step(id: "defaults", name: "Defaults", line: "Models per agent", lede: "", skippable: false),
        Step(id: "import", name: "Past chats", line: "Claude Code, Codex and Gemini CLI", lede: "", skippable: false),
        Step(id: "devices", name: "Devices", line: "Computers and phones", lede: "", skippable: false),
        Step(id: "notifications", name: "Notifications", line: "What reaches you", lede: "", skippable: false),
        Step(id: "routines", name: "Routines", line: "Starter set", lede: "", skippable: false),
    ]

    /// What is set up, from live hub state.
    public struct LaterFacts: Sendable {
        public var logins = 0, imported = 0, devices = 0, channels = 0, routines = 0
        public var defaultUsable = true
        public init(logins: Int = 0, defaultUsable: Bool = true, imported: Int = 0, devices: Int = 0, channels: Int = 0, routines: Int = 0) {
            self.logins = logins; self.defaultUsable = defaultUsable; self.imported = imported
            self.devices = devices; self.channels = channels; self.routines = routines
        }
    }

    /// Ids only the thirteen step setup wrote (web FOLDED).
    static let folded: Set<String> = ["subscriptions", "providers", "modes", "memory", "done"]

    private static func strings(_ config: JSONValue?, _ path: String) -> [String] {
        (config.flatMap { ConfigPath.value($0, path)?.array } ?? []).compactMap(\.string)
    }

    /// A hub that finished the old setup: its owner already chose, so Home does not list Set up later.
    public static func finishedOldSetup(_ config: JSONValue?) -> Bool {
        guard let config, ConfigPath.value(config, "setup.completedAt") != nil else { return false }
        return (strings(config, "ui.onboardingSteps") + strings(config, "setup.progress.skipped")).contains { folded.contains($0) }
    }

    /// CLI logins chosen in setup (setup.progress.logins).
    public static func logins(_ config: JSONValue?) -> Int { strings(config, "setup.progress.logins").count }

    public static func laterDone(_ id: String, _ f: LaterFacts, config: JSONValue?) -> Bool {
        if strings(config, "ui.onboardingSteps").contains(id) { return true }
        switch id {
        case "agents": return f.logins > 0
        case "defaults": return f.defaultUsable
        case "import": return f.imported > 0
        case "devices": return f.devices > 1
        case "notifications": return f.channels > 0
        case "routines": return f.routines > 0
        default: return false
        }
    }

    /// Home's list: none before setup is done, once hidden, or on a hub that finished the old setup.
    public static func laterLeft(_ config: JSONValue?, _ f: LaterFacts) -> [Step] {
        guard done(config) == true, ConfigPath.value(config, "setup.laterHidden")?.bool != true, !finishedOldSetup(config) else { return [] }
        return later.filter { !laterDone($0.id, f, config: config) }
    }

    public static let hideLaterPatch: JSONValue = .object(["setup": .object(["laterHidden": .bool(true)])])

    /// The default model's provider is ready, or it runs as the same model on a ready route (web modelUsable).
    /// No model list yet: not shown as missing.
    public static func modelUsable(_ ref: String?, _ groups: [ModelGroup]) -> Bool {
        if groups.isEmpty { return true }
        let ready = { (r: String) -> Bool in
            guard let slash = r.firstIndex(of: "/") else { return false }
            let p = String(r[..<slash])
            return groups.contains { $0.provider == p && $0.configured && $0.enabled && $0.error == nil }
        }
        guard let ref, ref.contains("/") else { return false }
        if ready(ref) { return true }
        let same = groups.flatMap(\.models).first { $0.ref == ref }?.sameAs
        return same.map(ready) ?? false
    }

    /// Connect a model's line: "One account signed in, 2 providers ready", or what is missing.
    public static func modelLine(accounts: Int, providers: Int) -> String {
        var parts: [String] = []
        if accounts > 0 { parts.append("\(accounts == 1 ? "One account" : "\(accounts) accounts") signed in") }
        if providers > 0 { parts.append("\(providers == 1 ? "One provider" : "\(providers) providers") ready") }
        return parts.isEmpty ? "No model connected yet." : parts.joined(separator: ", ") + "."
    }
}
