import ConclaveKit
import SwiftUI

/// The board (web TasksPage, Android TasksScreen): Inbox, To do, Doing, Review and Done. On iPad
/// the columns sit side by side as on the web; on a phone the non-empty ones stack as cards. A
/// task's status menu moves it; tapping it opens its details (TaskDetailSheet). Filters above the
/// board: project or label, agent, status (phone) and words.
struct TasksView: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var tasks: [BoardTask]?
    @State private var error: String?
    /// An action the hub refused.
    @State private var failed: String?
    @State private var adding = false
    @State private var newTitle = ""
    @State private var picked: BoardTask?
    @State private var area: String?
    @State private var agent: String?
    @State private var status: TaskStatus?
    @State private var query = ""
    /// The column a dragged task hovers over (web TasksPage `over`).
    @State private var over: TaskStatus?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var filtered: Bool { area != nil || agent != nil || status != nil || !query.isEmpty }

    var body: some View {
        let m = Metrics(sizeClass)
        Page(title: "Tasks", sub: tasks.map(BoardWords.summary)) {
            Button("New task") {
                newTitle = ""
                adding = true
            }
            .buttonStyle(CVButton(look: .solid))
            .accessibilityIdentifier("new-task")
        } content: {
            if let failed { Text(failed).font(.sans(13)).foregroundStyle(Tone.fault) }
            if let tasks {
                if tasks.isEmpty {
                    EmptyLine(text: "No tasks. Add one, then start it with an agent.")
                } else {
                    filters(tasks, phone: m.compact)
                    let shown = BoardWords.filter(tasks, area: area, agent: agent, status: m.compact ? status : nil, query: query)
                    if filtered, shown.isEmpty {
                        HStack(spacing: 6) {
                            Text("No task matches these filters.").font(.sans(13)).foregroundStyle(Tone.fg2)
                            Button("Clear filters") { clearFilters() }
                                .font(.sans(13)).foregroundStyle(Tone.signal).accessibilityIdentifier("tasks-clear")
                        }
                    } else if m.compact {
                        phoneList(shown)
                    } else {
                        board(shown)
                    }
                }
            } else if let error {
                ErrorBox(message: error) { Task { await load() } }
            } else {
                LoadingLine()
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .alert("New task", isPresented: $adding) {
            TextField("Title", text: $newTitle)
            Button("Cancel", role: .cancel) {}
            Button("Add") { Task { await create() } }
        }
        .sheet(item: $picked) { t in
            // follow the task's latest state while its sheet is open
            TaskDetailSheet(hub: hub, task: tasks?.first(where: { $0.id == t.id }) ?? t,
                            changed: { upsert($0) },
                            openSession: { id in picked = nil; open(id); Task { await load() } },
                            delete: { Task { await delete(t) } })
        }
    }

    private func clearFilters() {
        area = nil
        agent = nil
        status = nil
        query = ""
    }

    /// web TasksPage: Project or label, Agent and words; a phone also filters by status.
    private func filters(_ tasks: [BoardTask], phone: Bool) -> some View {
        let areas = BoardWords.areas(tasks).prefix(9).map { $0.value }
        let agents = Array(Set(tasks.compactMap(\.agent))).sorted()
        let statuses = TaskStatus.allCases.map { ($0.label, $0.rawValue) }
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                if phone {
                    filterMenu("Status", status?.label, options: statuses, id: "tasks-status") { status = $0.flatMap(TaskStatus.init(rawValue:)) }
                }
                filterMenu("Project or label", area, options: areas.map { ($0, $0) }, id: "tasks-area") { area = $0 }
                filterMenu("Agent", agent.map(AgentPicks.label), options: agents.map { (AgentPicks.label($0), $0) }, id: "tasks-agent") { agent = $0 }
                TextField("Filter", text: $query).font(.sans(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 10).frame(width: 150, height: 30)
                    .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
                    .accessibilityIdentifier("tasks-filter")
                if filtered {
                    Button("Clear filters") { clearFilters() }.buttonStyle(CVButton(look: .quiet, height: 30))
                }
            }
        }
    }

    /// "Agent: All" with a menu of choices; nil is any.
    private func filterMenu(_ name: String, _ value: String?, options: [(String, String)], id: String, set: @escaping (String?) -> Void) -> some View {
        Menu {
            Button("All") { set(nil) }
            ForEach(options, id: \.1) { o in Button(o.0) { set(o.1) } }
        } label: {
            HStack(spacing: 4) {
                Text(name + ":").foregroundStyle(Tone.fg3)
                Text(value ?? "All").foregroundStyle(value == nil ? Tone.fg2 : Tone.signal)
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg3)
            }
            .font(.sans(13)).padding(.horizontal, 10).frame(height: 30)
            .background(Tone.hover, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .accessibilityIdentifier(id)
    }

    /// iPad: the web's columns side by side, scrolling sideways past the page's width.
    private func board(_ tasks: [BoardTask]) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return VStack(alignment: .leading, spacing: 12) {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 14) {
                ForEach(BoardWords.columns(tasks), id: \.status) { col in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 6) {
                            Text(col.status.label).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
                                .accessibilityAddTraits(.isHeader)
                            Text("\(col.tasks.count)").font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg4)
                        }
                        .padding(.leading, 2)
                        if col.tasks.isEmpty {
                            Text(BoardWords.empty(col.status)).font(.sans(12.5)).foregroundStyle(Tone.fg4)
                                .padding(.vertical, 8).padding(.leading, 2)
                        }
                        ForEach(col.tasks) { t in
                            card(t, now: now)
                                .padding(.horizontal, 12).padding(.vertical, 10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
                                .draggable(t.id)
                        }
                    }
                    // an empty column still takes a drop
                    .frame(width: 210, alignment: .topLeading)
                    .frame(minHeight: 160, alignment: .top)
                    .background(over == col.status ? Tone.hover : .clear, in: RoundedRectangle(cornerRadius: Radius.r2, style: .continuous))
                    .contentShape(Rectangle())
                    // web TasksPage drop: a task dragged onto another column moves there
                    .dropDestination(for: String.self) { ids, _ in
                        guard let id = ids.first, let t = tasks.first(where: { $0.id == id }) else { return false }
                        Task { await setStatus(t, col.status) }
                        return true
                    } isTargeted: { on in
                        if on { over = col.status } else if over == col.status { over = nil }
                    }
                    // keeps each card's own task-<id> instead of the column's id
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("column-\(col.status.rawValue)")
                }
            }
        }
        // the board runs past the page's 760 pt column to the window's edge, as the web's board does
        .scrollClipDisabled()
        Text(BoardWords.keysHint).font(.sans(12)).foregroundStyle(Tone.fg3)
            .accessibilityIdentifier("tasks-keys")
        }
    }

    /// Phone: the non-empty columns in order, each a card of rows.
    private func phoneList(_ tasks: [BoardTask]) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return VStack(alignment: .leading, spacing: 20) {
            ForEach(BoardWords.columns(tasks).filter { !$0.tasks.isEmpty }, id: \.status) { col in
                CardSection(title: "\(col.status.label), \(col.tasks.count)") {
                    ForEach(col.tasks) { t in
                        card(t, now: now).padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            }
        }
    }

    /// A task: the title, its line, and the status menu. Tap opens the sheet; a long press starts or deletes.
    private func card(_ t: BoardTask, now: Int64) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Button { picked = t } label: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(t.title.isEmpty ? "Untitled" : t.title).font(.sans(14, .medium))
                        .foregroundStyle(t.status == .done ? Tone.fg2 : Tone.fg)
                        .lineLimit(2).multilineTextAlignment(.leading)
                    let meta = BoardWords.meta(t, now: now)
                    if !meta.isEmpty { Text(meta).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // a hardware keyboard: [ and ] move the focused task a column (web TasksPage onKey)
            .onKeyPress(characters: CharacterSet(charactersIn: "[]")) { k in
                guard let to = BoardWords.step(t.status, k.characters == "]" ? 1 : -1) else { return .ignored }
                Task { await setStatus(t, to) }
                return .handled
            }
            .accessibilityIdentifier("task-\(t.id)")
            Menu {
                ForEach(TaskStatus.allCases) { s in
                    Button(s.label) { Task { await setStatus(t, s) } }.disabled(s == t.status)
                }
            } label: {
                Text(t.status.label).font(.sans(12, .medium)).foregroundStyle(t.status == .doing ? Tone.signal : Tone.fg3)
                    .padding(.horizontal, 7).frame(height: 22)
                    .background(Tone.hover, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .accessibilityLabel("Status of \(t.title), \(t.status.label)")
        }
        .contextMenu {
            Button("Start", systemImage: "play") { Task { await start(t) } }
            Button("Delete", systemImage: "trash", role: .destructive) { Task { await delete(t) } }
        }
    }

    private func load() async {
        do {
            tasks = try await hub.client.tasks()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = error.localizedDescription
        }
    }

    private func upsert(_ t: BoardTask) {
        if let i = tasks?.firstIndex(where: { $0.id == t.id }) { tasks?[i] = t } else { tasks = (tasks ?? []) + [t] }
    }

    private func create() async {
        let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        await act { upsert(try await hub.client.createTask(TaskInput(title: title, status: .inbox))) }
    }

    private func setStatus(_ t: BoardTask, _ s: TaskStatus) async {
        guard s != (tasks?.first(where: { $0.id == t.id })?.status ?? t.status) else { return }
        await act { upsert(try await hub.client.updateTask(t.id, TaskInput(status: s))) }
    }

    private func start(_ t: BoardTask) async {
        await act {
            let s = try await hub.client.startTask(t.id)
            picked = nil
            open(s.id)
            // the hub moves a started task along; read the board again
            await load()
        }
    }

    private func delete(_ t: BoardTask) async {
        await act {
            try await hub.client.deleteTask(t.id)
            tasks?.removeAll { $0.id == t.id }
            if picked?.id == t.id { picked = nil }
        }
    }

    /// Runs an action and shows the hub's words when it refuses.
    private func act(_ f: () async throws -> Void) async {
        do {
            try await f()
            failed = nil
        } catch {
            failed = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
