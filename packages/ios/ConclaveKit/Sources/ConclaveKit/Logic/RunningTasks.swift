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

    /// Live subagents first, newest first, then live runs. Paused and limit-waiting tasks stay listed
    /// until they end, so Resume and Stop stay in reach (web liveTasks.ts sessionLive, isLive).
    public static func items(children: [Session], runs: [WorkflowRun]) -> [Item] {
        let busy: Set<SessionStatus> = [.running, .waitingApproval, .waitingInput, .waitingReset, .paused]
        let kids = children.filter { busy.contains($0.status) && ($0.meta?["background"]?["state"]?.string ?? "running") == "running" }
            .sorted { $0.createdAt > $1.createdAt }
        let live = runs.filter { WorkflowWords.isLive($0.status) }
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
    public static func pet(_ items: [Item]) -> PetPose { PetPose.forTasks(items) }
}

/// The pet's poses under their earlier names; the rules live in PetPose (web motion/agentGlyphs.ts).
public enum Pets {
    public typealias Pose = PetPose

    /// The glyph kind of an agent type ("Explore", "web-searcher"); unknown types are general-purpose.
    public static func kind(_ agentType: String?) -> String { PetPose.kind(agentType) }

    /// The kind most of the agents are; ties go to the first seen.
    public static func busiest(_ agentTypes: [String?]) -> String? { PetPose.busiestKind(agentTypes) }

    /// The pose for the work a kind does.
    public static func pose(_ kind: String?) -> Pose { PetPose.of(kind: kind) }
}
