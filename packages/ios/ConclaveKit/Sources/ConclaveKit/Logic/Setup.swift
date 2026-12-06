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

    /// Connect a model's line: "One account signed in, 2 providers ready", or what is missing.
    public static func modelLine(accounts: Int, providers: Int) -> String {
        var parts: [String] = []
        if accounts > 0 { parts.append("\(accounts == 1 ? "One account" : "\(accounts) accounts") signed in") }
        if providers > 0 { parts.append("\(providers == 1 ? "One provider" : "\(providers) providers") ready") }
        return parts.isEmpty ? "No model connected yet." : parts.joined(separator: ", ") + "."
    }
}
