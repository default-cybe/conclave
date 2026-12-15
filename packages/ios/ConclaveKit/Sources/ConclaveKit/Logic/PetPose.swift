import Foundation

/// The pet's pose (docs/design/CHAT-AND-MOTION.md 1.11), the pure half of web agentGlyphs.ts and
/// Android motion/Glyphs.kt: the job most of the running agents do picks the pose.
public enum PetPose: String, Sendable, CaseIterable {
    case idle, thinking, researching, building, testing, reviewing, waiting, parked, done, failed

    /// Agent types seen in the wild that are another kind's job (web agentGlyphs.ts ALIAS).
    private static let alias: [String: String] = [
        "web-searcher": "researcher", "research": "researcher", "searcher": "researcher", "explorer": "explore",
        "fact-checker": "verifier", "verify": "verifier", "test": "tester", "review": "reviewer",
        "code-reviewer": "reviewer", "build": "builder", "coder": "builder", "debug": "debugger",
        "design": "designer", "synthesizer": "general-purpose",
    ]
    private static let kinds: Set<String> = [
        "explore", "researcher", "builder", "tester", "reviewer", "debugger", "designer", "verifier",
        "general-purpose", "workflow", "delegate",
    ]

    /// The kind for an agent type ("Explore", "web-searcher", nil); unknown types are general-purpose.
    public static func kind(_ agentType: String?) -> String {
        let t = (agentType ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        return kinds.contains(t) ? t : alias[t] ?? "general-purpose"
    }

    /// The pose for a kind of work.
    public static func of(kind: String?) -> PetPose {
        switch kind {
        case "explore", "researcher": .researching
        case "builder", "designer", "debugger", "workflow": .building
        case "tester", "verifier": .testing
        case "reviewer": .reviewing
        default: .thinking
        }
    }

    /// The kind most of the agents are; ties go to the first seen.
    public static func busiestKind(_ agentTypes: [String?]) -> String? {
        var n: [String: Int] = [:]
        var best: String?
        for t in agentTypes {
            let k = kind(t)
            n[k, default: 0] += 1
            if best == nil || n[k]! > n[best!]! { best = k }
        }
        return best
    }

    /// The running-tasks line's pet: waiting when one waits on you, else the busiest job (web RunningTasks.tsx).
    public static func forTasks(_ items: [RunningTasks.Item]) -> PetPose {
        if items.contains(where: \.waiting) { return .waiting }
        let types: [String?] = items.map { item in
            if case .subagent(let s) = item { return s.agent }
            return "workflow"
        }
        return of(kind: busiestKind(types))
    }
}
