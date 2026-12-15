import Foundation

/// Port of packages/android/client logic/SessionModes.kt (the parts the iOS app shows).
public enum SessionModes {
    /// Why the model picker's "Use this model for all subagents" switch is off (web ComposerParts.tsx
    /// SameModelRow): a `member` whose model the hub marked `unavailable` (engine.ts listModels) gets
    /// the hub's refusal (engine.ts updateSession). Nil: it can be switched. Already `on`, it can always go off.
    public static func sameModelRefusal(member: Bool, unavailable: String?, on: Bool, name: String) -> String? {
        member && unavailable != nil && !on ? "Same model for all work needs a model your account may use; \(name) is not one." : nil
    }

    // MARK: The composer's Options chip (web ComposerParts.tsx OptionsChip, chat/modes.ts, pickers.tsx)

    /// Working style: label and line; `more` sits under "More styles".
    public static let styles: [(mode: SessionMode, label: String, line: String, more: Bool)] = [
        (.agent, "Agent", "Tools on, works until done", false),
        (.chat, "Chat", "No tools, just talk", false),
        (.plan, "Plan", "Read only, proposes a plan", false),
        (.jury, "Jury", "Several models answer, a judge decides", true),
        (.debate, "Debate", "Two models argue, a judge concludes", true),
        (.loop, "Loop", "Repeats until a check passes", true),
    ]
    public static let ultraLine = "Plans and runs workflows for real tasks. Uses many more tokens."
    public static let securityLine = "Loads the security agent and its sec-* roles, and checks every network call against scope.yaml. Off brings back the agent you had."
    public static let sameModelLine = "Delegate, Task and workflow agents, at any depth, run on this conversation's model unless you name another. If its plan is out or refuses, the usual fallback order applies."

    public static let permissions: [(mode: PermissionMode, label: String, line: String)] = [
        (.default, "Ask before edits", "Reading runs freely. Edits and commands ask you first."),
        (.acceptEdits, "Accept edits", "Edits apply without asking. Commands still ask."),
        (.plan, "Plan only", "Read only. A session plans, and you approve before anything changes."),
        (.bypass, "Bypass", "Nothing asks. Only for throwaway containers you can rebuild."),
    ]

    public enum Memory: String, CaseIterable, Sendable { case save, use, off }
    public static let memories: [(memory: Memory, label: String, line: String)] = [
        (.save, "Use and save", "Recall what it knows and save what you tell it"),
        (.use, "Use only", "Recall what it knows, save nothing"),
        (.off, "Off", "No recall, nothing saved"),
    ]

    /// web memoryModeOf: from the chat switches.
    public static func memory(_ c: ChatSettings?) -> Memory { c?.memory == false ? .off : c?.memorySave == false ? .use : .save }
    /// web memoryPatch: "Use and save" sends memorySave true, which the hub clears.
    public static func memoryPatch(_ m: Memory) -> ChatSettingsPatch { ChatSettingsPatch(memory: m != .off, memorySave: m != .use) }

    /// web modePatch: a style change, with that style's defaults where the session has none yet.
    public static func modePatch(_ mode: SessionMode, _ cfg: JSONObject?) -> SessionPatch {
        var c = cfg ?? [:]
        let s = { (xs: [String]) in JSONValue.array(xs.map { .string($0) }) }
        if mode == .jury, c["jury"] == nil {
            c["jury"] = .object(["jurors": s(["anthropic/claude-sonnet-5-5", "openai/gpt-5.5", "zai/glm-5", "google/gemini-3-pro"]), "strategy": .string("synthesize"), "anonymize": .bool(true), "jurorTools": .string("none")])
        }
        if mode == .debate, c["debate"] == nil { c["debate"] = .object(["a": .string("openai/gpt-5.5"), "b": .string("anthropic/claude-opus-5-5"), "rounds": .number(2)]) }
        if mode == .loop, c["loop"] == nil { c["loop"] = .object(["untilCommand": .string("bun test"), "maxIterations": .number(8)]) }
        return SessionPatch(mode: mode, modeConfig: c)
    }

    // MARK: Jury, Debate and Loop setup in the composer row (web pickers.tsx JurorsPicker, DebatersPicker, LoopPicker)

    /// A session's setup for its mode, its defaults filled in (modePatch's) where it has none yet.
    public static func setup(_ mode: SessionMode, _ cfg: JSONObject?) -> JSONObject {
        modePatch(mode, cfg).modeConfig?[mode.rawValue]?.object ?? [:]
    }

    /// The row's words: "4 jurors", "GPT-5.5 vs Claude Opus 5.5, 2 rounds", "Until bun test max 8".
    public static func setupWords(_ mode: SessionMode, _ cfg: JSONObject?) -> String? {
        let c = setup(mode, cfg)
        switch mode {
        case .jury:
            let n = c["jurors"]?.array?.count ?? 0
            return "\(n) \(n == 1 ? "juror" : "jurors")"
        case .debate:
            let r = Int(c["rounds"]?.number ?? 2)
            return "\(ModelRefs.displayName(c["a"]?.string)) vs \(ModelRefs.displayName(c["b"]?.string)), \(r) \(r == 1 ? "round" : "rounds")"
        case .loop:
            let until = c["untilCommand"]?.string ?? c["untilText"]?.string.map { "output has “\($0)”" } ?? "done"
            return "Until \(until) max \(Int(c["maxIterations"]?.number ?? 8))"
        default:
            return nil
        }
    }

    /// The PATCH that saves one mode's setup, keeping the others.
    public static func setupPatch(_ mode: SessionMode, _ value: JSONObject, _ cfg: JSONObject?) -> SessionPatch {
        var c = cfg ?? [:]
        c[mode.rawValue] = .object(value)
        return SessionPatch(modeConfig: c)
    }

    /// Ultra is for sessions in a working style, not chats.
    public static func takesUltra(_ s: Session) -> Bool { s.kind != .chat && s.mode != .chat }
    /// Bypass shows even in the Chat style, so it is never missed (web Composer.tsx permission).
    public static func showsPermissions(_ s: Session) -> Bool { s.mode != .chat || s.permissionMode == .bypass }

    /// web optionsChanges: what differs from the defaults, memory first so "No memory" is never left
    /// out, then Security, the style, Ultra, a custom agent, Same model and Cyber access. Permissions
    /// have their own chip on the row.
    public static func changes(_ s: Session, security: Bool, cyber: Bool) -> [String] {
        let memoryWord: [Memory: String] = [.use: "Memory, use only", .off: "No memory"]
        let custom = StartMode.of(s) == .code && !s.agent.isEmpty && s.agent != StartMode.codeAgent ? s.agent : nil
        let parts: [String?] = [
            s.incognito == true ? nil : memoryWord[memory(s.chat)],
            security && s.chat?.security == true ? "Security" : nil,
            s.mode == .agent ? nil : styles.first { $0.mode == s.mode }?.label,
            takesUltra(s) && s.ultra == true ? "Ultra" : nil,
            custom,
            s.chat?.sameModel == true ? "Same model" : nil,
            cyber && s.chat?.cyber != nil ? CyberAccess.label(s.chat?.cyber) : nil,
        ]
        return parts.compactMap { $0 }
    }

    /// web optionsWords: "Options" at the defaults, else the first change, every risky one, and how
    /// many more ("No memory, Security +1").
    public static func words(_ changes: [String]) -> String {
        guard !changes.isEmpty else { return "Options" }
        let risky: Set<String> = ["No memory", "Security", "Bypass"]
        let said = changes.enumerated().filter { $0.offset == 0 || risky.contains($0.element) }.map(\.element)
        let more = changes.count - said.count
        return said.joined(separator: ", ") + (more > 0 ? " +\(more)" : "")
    }
}
