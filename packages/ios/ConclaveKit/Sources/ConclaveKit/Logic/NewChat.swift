import Foundation

/// The New session sheet, the start box and the greeting (web chat/NewChatSheet.tsx,
/// conversation/incognito.tsx, conversation/Greeting.tsx, units.ts greeting).
public enum NewChat {
    public static let incognitoLine = "Not kept: no history, search or summaries, deleted when closed. Messages still go to the model provider."
    public static let codeIncognitoLine = "Only the conversation is not kept: file changes and commands on the device are real and stay."
    /// web pickers.tsx DEFAULT_JURY, DEFAULT_DEBATE, DEFAULT_LOOP
    public static let defaultJurors = ["anthropic/claude-sonnet-5-5", "openai/gpt-5.5", "zai/glm-5", "google/gemini-3-pro"]

    /// "Good evening, Kai." by the local hour; no name, no comma.
    public static func greeting(_ name: String?, hour: Int) -> String {
        let part = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening"
        let n = name?.trimmingCharacters(in: .whitespaces) ?? ""
        return "Good \(part)" + (n.isEmpty ? "." : ", \(n).")
    }

    /// web greetingName: a member's own name; for the owner the hub's ui.name, else their own.
    public static func name(_ me: Me?, uiName: String?) -> String? {
        if me?.isMember == true { return me?.personName }
        if let ui = uiName { let t = ui.trimmingCharacters(in: .whitespaces); return t.isEmpty ? nil : t }
        return me?.personName
    }

    /// The line under the greeting: "2 need you", nothing when nothing waits.
    public static func needWords(_ n: Int) -> String? { n <= 0 ? nil : n == 1 ? "1 needs you" : "\(n) need you" }

    /// What the sheet or the box starts.
    public struct Form: Sendable, Hashable {
        public var mode: SessionMode = .agent
        public var agent = "assistant"
        public var model: String?
        public var device = "local"
        public var cwd: String?
        public var permission: PermissionMode = .default
        public var prompt = ""
        public var jurors = NewChat.defaultJurors
        /// Nil: the session's model judges.
        public var judge: String?
        public var debateA = "openai/gpt-5.5"
        public var debateB = "anthropic/claude-opus-5-5"
        public var rounds = 2
        public var untilCommand = "bun test"
        public var maxIterations = 8
        public var incognito = false
        public var memory: SessionModes.Memory = .save

        public init() {}

        /// Jury and Debate pick their models; the others an agent and a model.
        public var picksAgent: Bool { mode != .jury && mode != .debate }
        /// web: no permissions for Chat, Jury and Debate (nothing they run asks).
        public var picksPermission: Bool { picksAgent && mode != .chat }

        /// Incognito on starts memory at "Use only"; off goes back to "Use and save".
        public mutating func toggleIncognito() {
            incognito.toggle()
            memory = incognito ? .use : .save
        }

        public var modeConfig: JSONObject? {
            let names = { (xs: [String]) in JSONValue.array(xs.map { .string($0) }) }
            switch mode {
            case .jury:
                var j: JSONObject = ["jurors": names(jurors), "strategy": .string("synthesize"), "anonymize": .bool(true), "jurorTools": .string("none")]
                if let judge { j["judge"] = .string(judge) }
                return ["jury": .object(j)]
            case .debate:
                var d: JSONObject = ["a": .string(debateA), "b": .string(debateB), "rounds": .number(Double(rounds))]
                if let judge { d["judge"] = .string(judge) }
                return ["debate": .object(d)]
            case .loop:
                let cmd = untilCommand.trimmingCharacters(in: .whitespaces)
                var l: JSONObject = ["maxIterations": .number(Double(maxIterations))]
                if !cmd.isEmpty { l["untilCommand"] = .string(cmd) }
                return ["loop": .object(l)]
            default:
                return nil
            }
        }

        /// POST /api/sessions. The memory setting goes only when it is not the default.
        public var input: CreateSessionInput {
            let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
            var i = CreateSessionInput(
                agent: picksAgent ? agent : nil, model: model, mode: mode,
                permissionMode: picksPermission ? permission : nil, cwd: cwd, device: device,
                prompt: text.isEmpty ? nil : text,
                chat: memory == .save ? nil : SessionModes.memoryPatch(memory), incognito: incognito ? true : nil
            )
            i.modeConfig = modeConfig
            return i
        }
    }
}
