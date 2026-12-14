import Foundation

/// The line above the composer while a subagent or a workflow works in the session (web
/// RunningTasks.tsx, liveTasks.ts), and the plan strip (web TodoStrip.tsx).
public enum RunningTasks {
    /// One task in the list: a live subagent or a live workflow run.
    public enum Item: Sendable, Hashable, Identifiable {
        case subagent(Session)
        case workflow(WorkflowRun)

        public var id: String {
            switch self {
            case .subagent(let s): s.id
            case .workflow(let r): r.id
            }
        }

        /// A question or an approval waits on you.
        public var waiting: Bool {
            if case .subagent(let s) = self { return s.status == .waitingApproval || s.status == .waitingInput }
            return false
        }
    }

    /// Live subagents first, newest first, then live runs.
    public static func items(children: [Session], runs: [WorkflowRun]) -> [Item] {
        let busy: Set<SessionStatus> = [.running, .waitingApproval, .waitingInput]
        let kids = children.filter { busy.contains($0.status) && ($0.meta?["background"]?["state"]?.string ?? "running") == "running" }
            .sorted { $0.createdAt > $1.createdAt }
        let live = runs.filter { WorkflowWords.isLive($0.status) && $0.status != .waitingReset }
        return kids.map(Item.subagent) + live.map(Item.workflow)
    }

    /// "2 running tasks", and ", waiting on you" when one waits.
    public static func line(_ items: [Item]) -> String {
        let n = items.count
        let base = "\(n) running \(n == 1 ? "task" : "tasks")"
        return items.contains(where: \.waiting) ? base + ", waiting on you" : base
    }

    /// "Subagent explore: Find the auth code".
    public static func title(_ s: Session) -> String {
        (s.agent.isEmpty ? "Subagent" : "Subagent \(s.agent)") + (s.title.isEmpty ? "" : ": \(s.title)")
    }

    /// "Phase 2 of 5, Search. 3 of 6 agents running".
    public static func whereRun(_ r: WorkflowRun) -> String {
        var parts: [String] = []
        if r.phaseIndex >= 0, !r.phases.isEmpty {
            parts.append("Phase \(r.phaseIndex + 1) of \(r.phases.count)" + (r.phaseTitle.map { ", \($0)" } ?? "") + ".")
        }
        if r.counts.agents > 0 { parts.append("\(r.counts.running) of \(r.counts.agents) agents running") }
        return parts.isEmpty ? "Starting" : parts.joined(separator: " ")
    }

    /// A run's status after Pause or Resume here: the answer (`now`) holds only while the refreshed
    /// run still says what it said when tapped (`was`); any other server status wins (another device).
    public static func status(server: WorkflowRunStatus, local: (was: WorkflowRunStatus, now: WorkflowRunStatus)?) -> WorkflowRunStatus {
        guard let local, server == local.was else { return server }
        return local.now
    }

    /// Each refreshed run: once the server says anything but what it said at the tap, the tap's answer
    /// is spent, so a later change from another device (even back to the old status) shows.
    public static func reconcile(_ local: (was: WorkflowRunStatus, now: WorkflowRunStatus)?, server: WorkflowRunStatus) -> (was: WorkflowRunStatus, now: WorkflowRunStatus)? {
        guard let local, server == local.was else { return nil }
        return local
    }

    /// The plan strip: "3 of 5" and the step in progress, or nil when there is no plan or it is done.
    public static func plan(_ todos: [Todo]) -> (count: String, now: String, active: Bool)? {
        let done = todos.filter { $0.status == .completed }.count
        guard !todos.isEmpty, done < todos.count else { return nil }
        let active = todos.first { $0.status == .inProgress }
        return ("\(done) of \(todos.count)", active.map { $0.activeForm ?? $0.content } ?? "Next step queued", active != nil)
    }

    /// The pet in the line: waiting when a task waits on you, else the pose for what most tasks do
    /// (web RunningTasks: petState(busiestKind(...)); a workflow counts as "workflow").
    public static func pet(_ items: [Item]) -> Pets.Pose {
        if items.contains(where: \.waiting) { return .waiting }
        return Pets.pose(Pets.busiest(items.map { item -> String? in
            if case .subagent(let s) = item { return s.agent }
            return "workflow"
        }))
    }
}

/// The pet's poses and which agent kind does which job (web motion/agentGlyphs.ts, Android motion/Glyphs.kt).
public enum Pets {
    public enum Pose: String, Sendable, CaseIterable { case idle, thinking, researching, building, testing, reviewing, waiting, parked, done, failed }

    static let kinds = ["explore", "researcher", "builder", "tester", "reviewer", "debugger", "designer", "verifier", "general-purpose", "workflow", "delegate"]
    static let alias: [String: String] = [
        "web-searcher": "researcher", "research": "researcher", "searcher": "researcher", "explorer": "explore",
        "fact-checker": "verifier", "verify": "verifier", "test": "tester", "review": "reviewer", "code-reviewer": "reviewer",
        "build": "builder", "coder": "builder", "debug": "debugger", "design": "designer", "synthesizer": "general-purpose",
    ]

    /// The glyph kind of an agent type ("Explore", "web-searcher"); unknown types are general-purpose.
    public static func kind(_ agentType: String?) -> String {
        let t = (agentType ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        return kinds.contains(t) ? t : alias[t] ?? "general-purpose"
    }

    /// The kind most of the agents are; ties go to the first seen.
    public static func busiest(_ agentTypes: [String?]) -> String? {
        var n: [String: Int] = [:]
        var best: String?
        for t in agentTypes {
            let k = kind(t)
            n[k, default: 0] += 1
            if best == nil || n[k]! > n[best!]! { best = k }
        }
        return best
    }

    /// The pose for the work a kind does.
    public static func pose(_ kind: String?) -> Pose {
        switch kind {
        case "explore", "researcher": .researching
        case "builder", "designer", "debugger", "workflow": .building
        case "tester", "verifier": .testing
        case "reviewer": .reviewing
        default: .thinking
        }
    }
}
