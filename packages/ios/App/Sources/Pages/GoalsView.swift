import ConclaveKit
import SwiftUI

/// Goals (web features/goals GoalsPage, GoalDetail): active goals by area, each with its next step, due
/// date, subgoals and open tasks; Done ones folded below. A goal opens its detail: what done looks like,
/// the progress log (add a note, delete one), subgoals and linked tasks, and Edit, Done or Reopen, Delete.
struct GoalsView: View {
    let hub: HubModel
    @State private var active: [Goal]?
    @State private var done: [Goal] = []
    @State private var error: String?
    @State private var opened: Goal?
    @State private var creating = false
    @State private var showDone = false

    var body: some View {
        Page(title: "Goals", sub: active.map { "\($0.count) active" }) {
            Button("New") { creating = true }.buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("goal-new")
        } content: {
            if let error { ErrorBox(message: "Could not load the goals. " + error) { Task { await load() } } }
            if let active {
                if active.isEmpty { EmptyLine(text: "No goals yet. Add one, or tell the assistant what you are working toward.") }
                ForEach(GoalWords.byArea(active), id: \.0) { area, goals in
                    CardSection(title: GoalWords.area(area)) { ForEach(goals) { row($0) } }
                }
                if !done.isEmpty {
                    Button(showDone ? "Hide done goals" : "Show \(done.count) done") { showDone.toggle() }
                        .buttonStyle(CVButton(look: .quiet, height: 32))
                    if showDone { CardSection(title: "Done") { ForEach(done) { row($0) } } }
                }
            } else if error == nil {
                LoadingLine(text: "Reading the goals")
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $opened, onDismiss: { Task { await load() } }) { g in GoalSheet(hub: hub, id: g.id) }
        .sheet(isPresented: $creating, onDismiss: { Task { await load() } }) { GoalForm(hub: hub, goal: nil) }
    }

    private func row(_ g: Goal) -> some View {
        Button { opened = g } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(g.title).font(.sans(14, .medium)).foregroundStyle(g.status == "done" ? Tone.fg3 : Tone.fg).strikethrough(g.status == "done", color: Tone.fg3)
                    let line: String = GoalWords.line(g)
                    if !line.isEmpty { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2) }
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Tone.fg4)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("goal-\(g.id)")
    }

    private func load() async {
        do {
            active = try await hub.client.goals(status: "active").filter { $0.parentId == nil }
            done = ((try? await hub.client.goals(status: "done")) ?? []).filter { $0.parentId == nil }
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        #if DEBUG
        // CI shots: `-openGoal <id>` opens that goal's detail
        if opened == nil, let id = UserDefaults.standard.string(forKey: "openGoal") { opened = active?.first { $0.id == id } }
        #endif
    }
}

/// One goal: what done looks like, the progress log with Add a note, subgoals, linked tasks, and Edit,
/// Done or Reopen, Delete.
private struct GoalSheet: View {
    let hub: HubModel
    let id: String
    @State private var d: GoalDetail?
    @State private var note = ""
    @State private var busy = false
    @State private var line: String?
    @State private var editing = false
    @State private var deleting = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                if let d {
                    Section {
                        if !d.goal.description.isEmpty { Text(d.goal.description).font(.sans(14)) }
                        if let n = d.goal.nextStep, !n.isEmpty { LabeledContent("Next step", value: n) }
                        if let due = GoalWords.due(d.goal.targetDate) { LabeledContent("Target", value: due) }
                        LabeledContent("Area", value: GoalWords.area(d.goal.area))
                        if let p = d.parent { LabeledContent("Part of", value: p.title) }
                    }
                    Section("Progress") {
                        HStack(spacing: 8) {
                            TextField("What happened", text: $note, axis: .vertical).lineLimit(1...4)
                            Button(busy ? "Adding" : "Add") { Task { await addNote() } }
                                .disabled(busy || note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                        if d.entries.isEmpty { Text("No progress yet.").foregroundStyle(Tone.fg3) }
                        ForEach(d.entries) { e in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(e.text).font(.sans(14)).fixedSize(horizontal: false, vertical: true)
                                Text(entryWords(e, d)).font(.sans(12)).foregroundStyle(Tone.fg3)
                            }
                            .swipeActions { Button("Delete", role: .destructive) { Task { await deleteEntry(e) } } }
                        }
                    }
                    if !d.subgoals.isEmpty {
                        Section("Subgoals") {
                            ForEach(d.subgoals) { s in
                                Label(s.title, systemImage: s.status == "done" ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(s.status == "done" ? Tone.fg3 : Tone.fg)
                            }
                        }
                    }
                    if !d.tasks.isEmpty {
                        Section("Tasks") { ForEach(d.tasks) { t in LabeledContent(t.title, value: t.status.rawValue) } }
                    }
                    Section {
                        Button(d.goal.status == "done" ? "Reopen" : "Mark done") { Task { await setStatus(d.goal.status == "done" ? "active" : "done") } }
                        Button("Delete goal", role: .destructive) { deleting = true }
                    } footer: { if let line { Text(line).foregroundStyle(Tone.fault) } }
                } else {
                    Section { Text(line ?? "Reading the goal").foregroundStyle(Tone.fg3) }
                }
            }
            .navigationTitle(d?.goal.title ?? "Goal").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .primaryAction) { Button("Edit") { editing = true }.disabled(d == nil) }
            }
            .task { await load() }
            .sheet(isPresented: $editing, onDismiss: { Task { await load() } }) { if let g = d?.goal { GoalForm(hub: hub, goal: g) } }
            .confirmationDialog("Delete this goal?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete goal", role: .destructive) { Task { await delete() } }
            } message: { Text("Its progress log and subgoals go too. Linked tasks stay on the board.") }
        }
    }

    private func entryWords(_ e: GoalEntry, _ d: GoalDetail) -> String {
        let who: String = e.source == "owner" ? "You" : e.source == "assistant" ? "The assistant" : "A routine"
        let sub: String = e.goalId != d.goal.id ? (d.subgoals.first { $0.id == e.goalId }.map { ", on \($0.title)" } ?? "") : ""
        return "\(e.date). \(who)\(sub)."
    }

    private func load() async {
        do { d = try await hub.client.goal(id) } catch {
            line = "Could not load it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func run(_ op: () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do { try await op(); line = nil } catch { line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func addNote() async {
        let t = note.trimmingCharacters(in: .whitespacesAndNewlines)
        await run { _ = try await hub.client.addGoalEntry(id, text: t); note = ""; await load() }
    }

    private func deleteEntry(_ e: GoalEntry) async { await run { try await hub.client.deleteGoalEntry(e.goalId, entryId: e.id); await load() } }
    private func setStatus(_ s: String) async { await run { _ = try await hub.client.updateGoal(id, ["status": .string(s)]); await load() } }
    private func delete() async { await run { try await hub.client.deleteGoal(id); dismiss() } }
}

/// New goal, or Edit: title, area, what done looks like, next step, target date.
private struct GoalForm: View {
    let hub: HubModel
    let goal: Goal?
    @State private var title = ""
    @State private var area = "other"
    @State private var detail = ""
    @State private var next = ""
    @State private var hasDate = false
    @State private var date = Date()
    @State private var err: String?
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Goal") {
                    TextField("In your own words", text: $title)
                    Picker("Area", selection: $area) { ForEach(GoalWords.areas, id: \.0) { Text($0.1).tag($0.0) } }
                }
                Section { TextField("What done looks like, and why it matters", text: $detail, axis: .vertical).lineLimit(3...8) } header: { Text("Done looks like") }
                Section("Next step") { TextField("The first or next step", text: $next) }
                Section {
                    Toggle("Target date", isOn: $hasDate)
                    if hasDate { DatePicker("Date", selection: $date, displayedComponents: .date) }
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(goal == nil ? "New goal" : "Edit goal").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Saving" : "Save") { Task { await save() } }.disabled(busy || title.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                guard let g = goal else { return }
                title = g.title
                area = g.area
                detail = g.description
                next = g.nextStep ?? ""
                if let t = g.targetDate, let d = Self.ymd.date(from: t) { hasDate = true; date = d }
            }
        }
    }

    private static let ymd: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private func save() async {
        busy = true
        defer { busy = false }
        let n = next.trimmingCharacters(in: .whitespaces)
        var body: JSONObject = ["title": .string(title.trimmingCharacters(in: .whitespaces)), "area": .string(area), "description": .string(detail)]
        if goal == nil {
            if !n.isEmpty { body["nextStep"] = .string(n) }
            if hasDate { body["targetDate"] = .string(Self.ymd.string(from: date)) }
        } else {
            body["nextStep"] = n.isEmpty ? .null : .string(n)
            body["targetDate"] = hasDate ? .string(Self.ymd.string(from: date)) : .null
        }
        do {
            if let g = goal { _ = try await hub.client.updateGoal(g.id, body) } else { _ = try await hub.client.createGoal(body) }
            dismiss()
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
