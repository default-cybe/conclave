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
/// RunningTasks). A tap opens the list: a popover on iPad, a sheet on a phone.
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
                    Text(RunningTasks.line(items))
                    Image(systemName: "chevron.up").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
                    Spacer(minLength: 0)
                }
                .font(.sans(compact ? 14 : 12.5))
                .foregroundStyle(waiting ? Tone.warn : Tone.fg2)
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
            // a run's phases, the busy one marked (web RunningTasks WorkflowTask, opened)
            if case .workflow(let r) = item, !r.phases.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(r.phases.enumerated()), id: \.offset) { i, p in
                        HStack(spacing: 8) {
                            Text("\(i + 1)").font(.mono(11)).foregroundStyle(Tone.fg3).frame(width: 18, alignment: .leading)
                            Text(p.title).foregroundStyle(i < r.phaseIndex ? Tone.fg3 : Tone.fg).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(i < r.phaseIndex ? "done" : i == r.phaseIndex ? "now" : "")
                                .foregroundStyle(i == r.phaseIndex ? Tone.signal : Tone.fg3)
                        }
                        .font(.sans(compact ? 13.5 : 12))
                    }
                }
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(Tone.rule).frame(width: 1) }
                .accessibilityIdentifier("task-phases")
            }
            // Pause or Resume and Stop inline, as the web RunningTasks rows
            HStack(spacing: 8) {
                switch item {
                case .subagent(let s):
                    if let open { Button("Open session") { shown = false; open(s.id) }.buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28)) }
                    if s.status != .waitingReset {
                        control(s.status == .paused ? "Resume" : "Pause", compact) { c in _ = try await (s.status == .paused ? c.resumeSession(s.id) : c.pauseSession(s.id)) }
                    }
                    control("Stop", compact) { c in try await c.abort(s.id) }
                case .workflow(let r):
                    Button("Open run") { shown = false; run = r.id }.buttonStyle(CVButton(look: .outline, height: compact ? 44 : 28))
                    if r.status == .running || r.status == .paused {
                        control(r.status == .paused ? "Resume" : "Pause", compact) { c in _ = try await (r.status == .paused ? c.resumeWorkflow(r.id) : c.pauseWorkflow(r.id)) }
                    }
                    control("Stop", compact) { c in _ = try await c.stopWorkflow(r.id) }
                }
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

/// Running time since `since` (ms), ticking each second.
struct Ticker: View {
    let since: Int64

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            Text(SessionLive.duration(Int64(ctx.date.timeIntervalSince1970 * 1000) - since)).monospacedDigit()
        }
    }
}
