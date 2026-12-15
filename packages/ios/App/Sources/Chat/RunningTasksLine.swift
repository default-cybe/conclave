import ConclaveKit
import SwiftUI

/// The plan above the composer (web TodoStrip): "3 of 5  Pinning HS256", opening to the numbered steps.
/// Nothing when there is no plan or every step is done.
struct TodoStrip: View {
    let todos: [Todo]
    @State private var open = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        if let plan = RunningTasks.plan(todos) {
            VStack(alignment: .leading, spacing: 0) {
                Button { withAnimation(.easeOut(duration: 0.2)) { open.toggle() } } label: {
                    HStack(spacing: 12) {
                        Text(plan.count).monospacedDigit().foregroundStyle(Tone.fg3)
                        Text(plan.now).foregroundStyle(plan.active ? Tone.fg : Tone.fg3).lineLimit(1)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
                            .rotationEffect(.degrees(open ? 90 : 0))
                    }
                    .font(.sans(compact ? 14 : 12.5))
                    .frame(minHeight: compact ? 40 : 32)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(open ? "Open" : "Closed")
                .accessibilityIdentifier("todo-strip")
                if open { steps(compact).transition(.opacity) }
            }
        }
    }

    private func steps(_ compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(todos.enumerated()), id: \.offset) { i, t in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("\(i + 1)").font(.mono(11)).foregroundStyle(Tone.fg3).frame(width: 20, alignment: .leading)
                    Text(t.status == .inProgress ? (t.activeForm ?? t.content) : t.content)
                        .foregroundStyle(t.status == .completed ? Tone.fg3 : Tone.fg)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(t.status == .completed ? "done" : t.status == .inProgress ? "now" : "")
                        .font(.sans(12)).foregroundStyle(t.status == .inProgress ? Tone.signal : Tone.fg3)
                }
                .font(.sans(compact ? 14 : 13))
                .padding(.vertical, 6)
                .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
            }
        }
        .padding(.bottom, 6)
    }
}

/// "2 running tasks" above the composer while a subagent or a workflow works in the session (web
/// RunningTasks), with the pet doing what most of them do. A tap opens the list: a popover on iPad, a
/// sheet on a phone. A workflow there opens to its phases, with Pause or Resume and Open run.
struct RunningTasksLine: View {
    let items: [RunningTasks.Item]
    let hub: HubModel
    var open: ((String) -> Void)?
    @State private var shown = false
    @State private var run: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        if !items.isEmpty {
            let waiting = items.contains(where: \.waiting)
            Button { shown = true } label: {
                HStack(spacing: 6) {
                    // the pet does what most of the jobs do (web RunningTasks, CHAT-AND-MOTION 1.11)
                    Pet(pose: PetPose.forTasks(items), size: 24).padding(.vertical, -4)
                    // the count in fg-2, ", waiting on you" in amber (web RunningTasks)
                    let base = RunningTasks.line(items)
                    (Text(waiting ? String(base.dropLast(", waiting on you".count)) : base).foregroundStyle(Tone.fg2)
                        + Text(waiting ? ", waiting on you" : "").foregroundStyle(Tone.warn))
                        .monospacedDigit()
                    Image(systemName: "chevron.up").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
                    Spacer(minLength: 0)
                }
                .font(.sans(compact ? 14 : 12.5))
                .frame(minHeight: compact ? 40 : 28)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("running-tasks")
            .popover(isPresented: $shown, arrowEdge: .bottom) {
                list.frame(minWidth: compact ? nil : 420, minHeight: compact ? nil : 200)
                    .presentationDetents([.medium, .large])
                    .presentationCompactAdaptation(.sheet)
            }
            .sheet(item: Binding(get: { run.map(RunRef.init) }, set: { run = $0?.id })) { r in
                NavigationStack {
                    WorkflowRunView(hub: hub, runId: r.id, open: { id in run = nil; open?(id) }, back: { run = nil })
                }
            }
            .onChange(of: items.isEmpty) { _, none in if none { shown = false } }
        }
    }

    private var list: some View {
        let compact = Metrics(sizeClass).compact
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(RunningTasks.line(items)).font(.sans(compact ? 17 : 14, .semibold)).foregroundStyle(Tone.fg)
                ForEach(items) { item in row(item, compact) }
            }
            .padding(compact ? 20 : 16)
        }
        .background(Tone.bg)
    }

    @ViewBuilder private func row(_ item: RunningTasks.Item, _ compact: Bool) -> some View {
        let started: Int64? = switch item {
        case .subagent(let s): s.createdAt
        case .workflow(let r): r.startedAt ?? r.createdAt
        }
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(title(item)).font(.sans(compact ? 15 : 13.5, .medium)).foregroundStyle(Tone.fg).lineLimit(2)
                Spacer(minLength: 8)
                if let started, started > 0 { Ticker(since: started).font(.sans(12)).foregroundStyle(Tone.signal) }
            }
            Text(note(item)).font(.sans(compact ? 14 : 12.5)).foregroundStyle(item.waiting ? Tone.warn : Tone.fg3)
            switch item {
            case .subagent(let s):
                // Pause or Resume and Stop inline, as the web RunningTasks rows
                HStack(spacing: 8) {
                    if let open { Button("Open session") { shown = false; open(s.id) }.buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28)) }
                    if s.status != .waitingReset {
                        control(s.status == .paused ? "Resume" : "Pause", compact) { c in _ = try await (s.status == .paused ? c.resumeSession(s.id) : c.pauseSession(s.id)) }
                    }
                    control("Stop", compact) { c in try await c.abort(s.id) }
                }
            case .workflow(let r):
                // its phases, Pause or Resume, Stop and Open run (web RunningTasks WorkflowTask, opened)
                RunPhases(run: r, client: hub.client, compact: compact) { shown = false; run = r.id }
            }
        }
    }

    private func control(_ label: String, _ compact: Bool, _ act: @escaping @Sendable (ConclaveClient) async throws -> Void) -> some View {
        let client = hub.client
        return Button(label) { Task { try? await act(client) } }
            .buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28))
            .accessibilityIdentifier("task-" + label.lowercased())
    }

    private func title(_ item: RunningTasks.Item) -> String {
        switch item {
        case .subagent(let s): RunningTasks.title(s)
        case .workflow(let r): r.name
        }
    }

    private func note(_ item: RunningTasks.Item) -> String {
        switch item {
        case .subagent(let s): item.waiting ? "Waiting on you" : s.status == .paused ? "Paused" : s.status == .waitingReset ? "Waiting for the limit"
            : (s.model.isEmpty ? "Working" : "Working, " + ModelRefs.displayName(s.model))
        case .workflow(let r): RunningTasks.whereRun(r)
        }
    }
}

private struct RunRef: Identifiable { let id: String }

/// A workflow in the task list, opened: its phases ("1 Plan", "3 of 8 done, 2 running"), the current one
/// in signal, then Pause or Resume, Stop and Open run (web WorkflowTask, WorkflowCard footer). The agents
/// load when it opens and again as the run moves.
private struct RunPhases: View {
    let run: WorkflowRun
    let client: ConclaveClient
    let compact: Bool
    let openRun: () -> Void
    @State private var open = false
    @State private var calls: [WorkflowCall] = []
    /// The status the run had when Pause or Resume was tapped here, and the answer.
    @State private var local: (was: WorkflowRunStatus, now: WorkflowRunStatus)?
    @State private var failed: String?

    var body: some View {
        let status = RunningTasks.status(server: run.status, local: local)
        VStack(alignment: .leading, spacing: 4) {
            Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(open ? "Hide phases" : "Phases")
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).rotationEffect(.degrees(open ? 90 : 0))
                }
                .font(.sans(compact ? 14 : 12.5)).foregroundStyle(Tone.fg3)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("task-phases")
            if open {
                let phases = WorkflowWords.cardPhases(run, calls)
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(phases.enumerated()), id: \.offset) { i, p in
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            (Text(i < run.phases.count ? "\(i + 1)  " : "").foregroundStyle(Tone.fg3)
                                + Text(p.title).foregroundStyle(p.state == .current ? Tone.signal : p.state == .done ? Tone.fg2 : Tone.fg3))
                                .font(.sans(compact ? 14 : 13, p.state == .current ? .medium : .regular)).lineLimit(1)
                            Spacer(minLength: 0)
                            Text(WorkflowWords.phaseWords(p)).font(.sans(compact ? 13 : 12)).monospacedDigit()
                                .foregroundStyle(p.failed > 0 ? Tone.fault : Tone.fg3)
                        }
                    }
                    if phases.isEmpty { Text("No phases yet.").font(.sans(compact ? 13 : 12)).foregroundStyle(Tone.fg3) }
                }
                .padding(.vertical, 2)
                .task(id: "\(run.id)|\(run.phaseIndex)|\(run.counts.running)|\(run.counts.done)") {
                    if let d = try? await client.workflowRun(run.id) { calls = d.calls }
                }
            }
            if let failed { Text(failed).font(.sans(12)).foregroundStyle(Tone.fault) }
            HStack(spacing: 8) {
                if status == .running || status == .paused {
                    Button(status == .paused ? "Resume" : "Pause") { Task { await pauseOrResume(status) } }
                        .buttonStyle(CVButton(look: .quiet, height: compact ? 44 : 28))
                        .accessibilityIdentifier(status == .paused ? "task-resume" : "task-pause")
                }
                Button("Stop") { Task { _ = try? await client.stopWorkflow(run.id) } }
                    .buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28))
                    .accessibilityIdentifier("task-stop")
                Button("Open run", action: openRun).buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28))
            }
        }
        // each refreshed run: the server's change (maybe from another device) wins over the tap's answer
        .onChange(of: run.status) { _, s in local = RunningTasks.reconcile(local, server: s) }
    }

    private func pauseOrResume(_ s: WorkflowRunStatus) async {
        do {
            let r = s == .paused ? try await client.resumeWorkflow(run.id) : try await client.pauseWorkflow(run.id)
            local = (run.status, r.status)
            failed = nil
        } catch {
            failed = error.localizedDescription
        }
    }
}

/// Running time since `since` (ms), ticking each second.
struct Ticker: View {
    let since: Int64

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            Text(SessionLive.duration(Int64(ctx.date.timeIntervalSince1970 * 1000) - since)).monospacedDigit()
        }
    }
}
