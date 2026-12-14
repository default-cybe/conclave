import ConclaveKit
import SwiftUI
import UIKit

/// A task's details (web tasks/TaskDetail.tsx): the title edited in place, status, description,
/// project, agent, priority, due date, labels, its sessions, and Start with an agent, a model and a
/// computer, or Review with a model. Text saves when its field loses focus or the sheet closes;
/// choices save at once.
struct TaskDetailSheet: View {
    let hub: HubModel
    let task: BoardTask
    /// The hub's answer to an edit.
    let changed: (BoardTask) -> Void
    let openSession: (String) -> Void
    let delete: () -> Void
    @State private var title = ""
    @State private var desc = ""
    @State private var project = ""
    @State private var labels = ""
    @State private var agent = ""
    @State private var model: String?
    @State private var device: String?
    @State private var busy: String?
    @State private var failed: String?
    @State private var confirming = false
    @State private var copied = false
    @FocusState private var focus: Field?
    @Environment(\.dismiss) private var dismiss

    private enum Field { case title, desc, project, labels }

    private var linked: [Session] {
        hub.sessions.filter { $0.taskId == task.id }.sorted { $0.updatedAt > $1.updatedAt }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $title, axis: .vertical).font(.sans(18, .semibold)).focused($focus, equals: .title)
                        .submitLabel(.done).onSubmit { focus = nil }
                        .accessibilityIdentifier("task-title")
                    Picker("Status", selection: Binding(get: { task.status }, set: { s in commit(["status": .string(s.rawValue)]) })) {
                        ForEach(TaskStatus.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                } footer: { Text("Added " + Self.day(task.createdAt)) }
                Section("Description") {
                    TextField("Describe the outcome you want. The agent gets this as its first message.", text: $desc, axis: .vertical)
                        .lineLimit(4...16).focused($focus, equals: .desc)
                }
                details
                sessions
                startSection
                if let failed { Section { Text(failed).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Task").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Button(copied ? "Copied" : "Copy link", systemImage: "link") {
                            UIPasteboard.general.string = BoardWords.link(task, hub: hub.client.baseURL)
                            copied = true
                        }
                        Divider()
                        Button("Delete task", systemImage: "trash", role: .destructive) { confirming = true }
                    } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("Task actions")
                    .accessibilityIdentifier("task-actions")
                }
            }
            .confirmationDialog("Delete task \(task.title)?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { delete() }
            } message: { if !linked.isEmpty { Text("Its sessions stay.") } }
        }
        .task {
            await hub.loadAgents()
            await hub.loadModels()
            fill()
        }
        .onChange(of: task, initial: true) { fill() }
        .onChange(of: focus) { old, _ in if old != nil { save() } }
        .onDisappear { save() }
    }

    // MARK: Fields

    @ViewBuilder private var details: some View {
        Section {
            LabeledContent("Project") {
                TextField("None", text: $project).multilineTextAlignment(.trailing).focused($focus, equals: .project)
                    .textInputAutocapitalization(.never).submitLabel(.done).onSubmit { focus = nil }
            }
            Picker("Agent", selection: Binding(get: { task.agent ?? "" }, set: { a in commit(["agent": a.isEmpty ? .null : .string(a)]) })) {
                Text("None").tag("")
                ForEach(hub.agents) { Text(AgentPicks.label($0.name)).tag($0.name) }
            }
            Picker("Priority", selection: Binding(get: { task.priority }, set: { p in commit(["priority": .number(Double(p))]) })) {
                ForEach(Array(["None", "Low", "High", "Urgent"].enumerated()), id: \.offset) { Text($0.element).tag($0.offset) }
            }
            dueRow
            LabeledContent("Labels") {
                TextField("homelab, uni", text: $labels).multilineTextAlignment(.trailing).focused($focus, equals: .labels)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.done).onSubmit { focus = nil }
            }
        }
    }

    @ViewBuilder private var dueRow: some View {
        if let due = task.due {
            let words = BoardWords.due(due, done: task.status == .done, now: Self.now)
            DatePicker(selection: Binding(get: { Date(timeIntervalSince1970: Double(due) / 1000) }, set: { d in commit(["due": .number((d.timeIntervalSince1970 * 1000).rounded())]) })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Due")
                    if let words {
                        let c: Color = words.tone == .fault ? Tone.fault : words.tone == .warn ? Tone.warn : Tone.fg3
                        Text(words.text).font(.sans(12)).foregroundStyle(c)
                    }
                }
            }
            Button("Clear the due date", role: .destructive) { commit(["due": .null]) }
        } else {
            Button("Add a due date") { commit(["due": .number(Double(Self.tomorrowEvening))]) }
                .accessibilityIdentifier("task-adddue")
        }
    }

    @ViewBuilder private var sessions: some View {
        Section {
            if linked.isEmpty {
                Text("None yet. Start one below and it shows up here with its state.").font(.sans(13)).foregroundStyle(Tone.fg3)
            }
            ForEach(linked) { s in
                Button { openSession(s.id) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.title.isEmpty ? "Untitled" : s.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                            Text([s.agent, ModelRefs.displayName(s.model)].filter { !$0.isEmpty }.joined(separator: ", ")).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                        }
                        Spacer()
                        let st = TaskKinds.state(s)
                        Text(st.word).font(.sans(12)).foregroundStyle(Self.color(st.tone))
                    }
                }
            }
        } header: { Text(linked.isEmpty ? "Sessions" : "Sessions, \(linked.count)") }
    }

    // MARK: Start

    private var agentDef: AgentDef? { hub.agents.first { $0.name == agent } }

    @ViewBuilder private var startSection: some View {
        Section("Start a session") {
            Picker("Agent", selection: $agent) {
                ForEach(hub.agents) { Text(AgentPicks.label($0.name)).tag($0.name) }
            }
            Picker("Model", selection: Binding(get: { model ?? "" }, set: { model = $0.isEmpty ? nil : $0 })) {
                Text(agentDef?.model.map(ModelRefs.displayName).map { "Agent's, \($0)" } ?? "Agent's default").tag("")
                ForEach(hub.models.filter { !$0.models.isEmpty }, id: \.provider) { g in
                    ForEach(g.models) { m in Text(m.name.isEmpty ? ModelRefs.displayName(m.fullRef) : m.name).tag(m.fullRef) }
                }
            }
            Picker("On", selection: Binding(get: { device ?? agentDef?.device ?? "local" }, set: { device = $0 })) {
                ForEach(FolderWords.computers(hub.devices)) { Text(FolderWords.placeName($0)).tag($0.id) }
            }
            Button { Task { await start() } } label: { Text(busy == "start" ? "Starting" : "Start session").frame(maxWidth: .infinity) }
                .buttonStyle(CVButton(look: .solid)).disabled(busy != nil)
                .accessibilityIdentifier("task-start")
            Menu {
                ForEach(hub.models.filter { !$0.models.isEmpty }, id: \.provider) { g in
                    Section(g.name.isEmpty ? g.provider : g.name) {
                        ForEach(g.models) { m in Button(m.name.isEmpty ? ModelRefs.displayName(m.fullRef) : m.name) { Task { await review(m.fullRef) } } }
                    }
                }
            } label: { Text(busy == "review" ? "Starting review" : "Review with a model").frame(maxWidth: .infinity) }
                .buttonStyle(CVButton(look: .outline)).disabled(busy != nil)
                .accessibilityIdentifier("task-review")
        }
    }

    // MARK: Saving

    private func fill() {
        if focus != .title { title = task.title }
        if focus != .desc { desc = task.description }
        if focus != .project { project = task.project ?? "" }
        if focus != .labels { labels = task.labels.joined(separator: ", ") }
        if agent.isEmpty { agent = task.agent ?? hub.agents.first { $0.name == "coder" }?.name ?? hub.agents.first?.name ?? "" }
    }

    /// The typed text that differs from the task.
    private func save() {
        var p: JSONObject = [:]
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
        if !t.isEmpty, t != task.title { p["title"] = .string(t) } else if t.isEmpty { title = task.title }
        if desc != task.description { p["description"] = .string(desc) }
        let pr = project.trimmingCharacters(in: .whitespaces)
        if (pr.isEmpty ? nil : pr) != task.project { p["project"] = pr.isEmpty ? .null : .string(pr) }
        let ls = labels.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if ls != task.labels { p["labels"] = .array(ls.map(JSONValue.string)) }
        if !p.isEmpty { commit(p) }
    }

    private func commit(_ patch: JSONObject) {
        Task {
            do {
                changed(try await hub.client.patchTask(task.id, patch))
                failed = nil
            } catch {
                failed = "Not saved. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            }
        }
    }

    private func start() async {
        busy = "start"
        defer { busy = nil }
        do {
            let s = try await hub.client.startTask(task.id, StartTaskInput(agent: agent, model: model, device: device))
            openSession(s.id)
        } catch { failed = "Did not start. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func review(_ m: String) async {
        busy = "review"
        defer { busy = nil }
        var input = CreateSessionInput(agent: "reviewer", model: m, device: device ?? agentDef?.device, title: "Review: \(task.title)", prompt: BoardWords.reviewPrompt(task))
        input.taskId = task.id
        do { openSession(try await hub.client.createSession(input).id) } catch {
            failed = "Did not start the review. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private static func color(_ t: TaskKinds.Tone) -> Color {
        switch t {
        case .live: Tone.signal
        case .waits: Tone.warn
        case .failed: Tone.fault
        case .quiet: Tone.fg3
        }
    }

    private static var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    /// A new due date: tomorrow at 18:00.
    private static var tomorrowEvening: Int64 {
        let cal = Calendar.current
        let d = cal.date(bySettingHour: 18, minute: 0, second: 0, of: cal.date(byAdding: .day, value: 1, to: Date()) ?? Date()) ?? Date()
        return Int64(d.timeIntervalSince1970 * 1000)
    }

    private static func day(_ ms: Int64) -> String {
        Date(timeIntervalSince1970: Double(ms) / 1000).formatted(.dateTime.day().month(.abbreviated).year())
    }
}
