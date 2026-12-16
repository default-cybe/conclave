import ConclaveKit
import SwiftUI

/// Scheduled prompts (Android routines/RoutinesScreen.kt, web features/routines): each routine with its
/// schedule, switch, next and last run; a tap opens it with Run now, Edit, Delete and its history.
/// New makes one in the editor: name, prompt, agent and the schedule, checked by the hub's preview.
struct RoutinesView: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var routines: [Routine]?
    @State private var error: String?
    @State private var shown: Routine?
    @State private var editing: RoutineEdit?
    /// The routines that watch a site's listings, with what they keep (web Routines watch rows).
    @State private var watches: [WatchSummary] = []
    @State private var watching: WatchSummary?
    @State private var templates = false
    @State private var adding: SuggestionPick?

    var body: some View {
        Page(title: "Routines", sub: routines.map { $0.count == 1 ? "1 routine" : "\($0.count) routines" }) {
            HStack(spacing: 8) {
                Button("Templates") { templates = true }
                    .buttonStyle(CVButton(look: .outline))
                    .accessibilityIdentifier("routine-templates-open")
                Button("New routine") { editing = RoutineEdit(routine: nil) }
                    .buttonStyle(CVButton(look: .solid))
                    .accessibilityIdentifier("routine-new")
            }
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let routines {
                if routines.isEmpty {
                    EmptyLine(text: "No routines. Scheduled prompts (morning brief, nightly checks) appear here.")
                } else {
                    RoutineDayAxis(hub: hub, routines: routines)
                    if !watches.isEmpty { watchSection(routines) }
                    CardSection(title: "Scheduled") {
                        ForEach(routines.sorted { $0.name.lowercased() < $1.name.lowercased() }) { r in
                            Button { shown = r } label: { RoutineRow(routine: r) { on in Task { await set(r, enabled: on) } } }
                                .buttonStyle(QuietPress(radius: 0))
                        }
                    }
                }
            } else if error == nil {
                LoadingLine(text: "Reading your routines")
            }
            // suggestions install agents and MCP servers on the hub: the owner's
            if let routines, hub.me?.isMember != true {
                SuggestedRoutines(hub: hub, routines: routines, add: { adding = SuggestionPick(s: $0, data: $1) }, openRoutine: { shown = $0 })
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .task { await hub.loadAgents() }
        .sheet(item: $shown) { r in
            RoutineSheet(hub: hub, routine: r, open: { id in shown = nil; open(id) }, edit: { shown = nil; editing = RoutineEdit(routine: r) }, deleted: {
                routines?.removeAll { $0.id == r.id }
                shown = nil
            })
        }
        .sheet(item: $watching) { w in WatchView(client: hub.client, routineId: w.routineId, name: routines?.first { $0.id == w.routineId }?.name ?? "Watch") }
        .sheet(item: $editing) { e in
            RoutineEditor(hub: hub, routine: e.routine, template: e.template) { saved in
                routines = [saved] + (routines ?? []).filter { $0.id != saved.id }
            }
        }
        .sheet(isPresented: $templates) {
            RoutineTemplatesSheet(hub: hub) { t in editing = RoutineEdit(routine: nil, template: t) }
        }
        .sheet(item: $adding) { p in
            AddSuggestionSheet(hub: hub, s: p.s, data: p.data, added: { made in
                routines = made + (routines ?? []).filter { r in !made.contains { $0.id == r.id } }
            }, openRoutine: { r in adding = nil; shown = r })
        }
    }

    private func watchSection(_ routines: [Routine]) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return CardSection(title: "Watches") {
            ForEach(watches) { w in
                Button { watching = w } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(routines.first { $0.id == w.routineId }?.name ?? "Watch").font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                            Text(WatchWords.line(w.count, w.last, now: now)).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
                        }
                        Spacer(minLength: 8)
                        if w.newCount > 0 { Text("\(w.newCount) new").font(.sans(12, .medium)).foregroundStyle(Tone.ok) }
                        Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Tone.fg4)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("watch-\(w.routineId)")
            }
        }
    }

    private func load() async {
        // an older hub has no watches: the list stays empty
        watches = (try? await hub.client.watches()) ?? []
        do {
            routines = try await hub.client.routines()
            error = nil
        } catch {
            if (error as? URLError)?.code == .cancelled { return }
            self.error = error.localizedDescription
        }
    }

    private func set(_ r: Routine, enabled: Bool) async {
        do {
            let next = try await hub.client.updateRoutine(r.id, RoutineInput(enabled: enabled))
            routines = routines?.map { $0.id == next.id ? next : $0 }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Today on a 24 hour axis (web DayAxis): ticks every three hours, labels at 00 06 12 18 24, today's
/// runs filled, the next ones hollow, the now line in signal.
private struct RoutineDayAxis: View {
    let hub: HubModel
    let routines: [Routine]
    /// each routine's runs (web loadRuns), so today's failed and running runs show too
    @State private var runs: [String: [RoutineRun]] = [:]
    @State private var read: [String: RoutineDay.RunsRead] = [:]

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { ctx in
            let now = Int64(ctx.date.timeIntervalSince1970 * 1000)
            let marks = RoutineDay.marks(routines, runs: runs, now: now)
            VStack(alignment: .leading, spacing: 6) {
                Text("Today").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3).accessibilityAddTraits(.isHeader)
                GeometryReader { geo in
                    let w = geo.size.width
                    ZStack(alignment: .leading) {
                        Rectangle().fill(Tone.rule).frame(height: 1)
                        ForEach(0..<9, id: \.self) { i in
                            Rectangle().fill(Tone.rule2).frame(width: 1, height: i % 2 == 0 ? 5 : 3).offset(x: w * Double(i) / 8 - 0.5, y: 1)
                        }
                        ForEach(marks) { m in
                            if m.kind == .tick {
                                Rectangle().fill(Tone.fg4).frame(width: 2, height: 2)
                                    .offset(x: w * RoutineDay.fraction(m.at, now: now) - 1, y: -5)
                            } else {
                                Circle().fill(Self.fill(m.kind))
                                    .overlay { if m.kind == .scheduled { Circle().stroke(Tone.fg3, lineWidth: 1) } }
                                    .frame(width: 6, height: 6)
                                    .offset(x: w * RoutineDay.fraction(m.at, now: now) - 3)
                            }
                        }
                        Rectangle().fill(Tone.signal).frame(width: 1, height: 16).offset(x: w * RoutineDay.fraction(now, now: now) - 0.5)
                    }
                    .frame(height: 16)
                }
                .frame(height: 16)
                HStack {
                    ForEach([0, 6, 12, 18, 24], id: \.self) { h in
                        Text(String(format: "%02d", h)).font(.mono(11)).foregroundStyle(Tone.fg3)
                        if h < 24 { Spacer() }
                    }
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Routines today: \(marks.filter { $0.kind != .tick }.count) runs")
            .accessibilityIdentifier("routines-today")
        }
        // read again when a routine changes, while a run runs, and once a scheduled time has passed
        .task(id: routines.map { $0.id + " " + RoutineDay.stamp($0) }) {
            while !Task.isCancelled {
                let now = Int64(Date().timeIntervalSince1970 * 1000)
                for id in RoutineDay.runsToLoad(routines, runs: runs, read: read, now: now) {
                    guard let list = try? await hub.client.routineRuns(id), let r = routines.first(where: { $0.id == id }) else { continue }
                    runs[id] = list
                    read[id] = RoutineDay.RunsRead(stamp: RoutineDay.stamp(r), at: now)
                }
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    private static func fill(_ k: RoutineDay.Kind) -> Color {
        switch k {
        case .done: Tone.fg2
        case .failed: Tone.fault
        case .running: Tone.signal
        case .scheduled, .tick: Tone.bg
        }
    }
}

struct RoutineEdit: Identifiable {
    let id = UUID()
    let routine: Routine?
    var template: RoutineTemplate? = nil
}

struct SuggestionPick: Identifiable {
    let s: RoutineSuggestion
    let data: RoutineSuggestions
    var id: String { s.id }
}

/// When a time reads as "in 3 hours" or "2 days ago".
enum When {
    static func words(_ ms: Int64) -> String {
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .full
        return f.localizedString(for: Date(timeIntervalSince1970: Double(ms) / 1000), relativeTo: Date())
    }
}

private struct RoutineRow: View {
    let routine: Routine
    let toggle: (Bool) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(routine.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                Text(routine.schedule + (routine.timezone.map { " (\($0))" } ?? "")).font(.mono(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                let meta = [routine.enabled ? routine.nextRunAt.map { "next \(When.words($0))" } : "off",
                            routine.lastRunAt.map { "last \(When.words($0))" },
                            routine.agent.isEmpty ? nil : AgentPicks.label(routine.agent)].compactMap { $0 }
                if !meta.isEmpty { Text(meta.joined(separator: ", ")).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1) }
                if !routine.prompt.isEmpty { Text(routine.prompt).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(2).padding(.top, 2) }
            }
            Spacer(minLength: 8)
            Toggle(routine.name, isOn: Binding(get: { routine.enabled }, set: toggle)).labelsHidden().tint(Tone.signal)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}

/// One routine: the whole prompt, Run now, Edit, Delete, and its last runs (each opens its session).
private struct RoutineSheet: View {
    let hub: HubModel
    let routine: Routine
    let open: (String) -> Void
    let edit: () -> Void
    let deleted: () -> Void
    @State private var runs: [RoutineRun]?
    @State private var error: String?
    @State private var confirmDelete = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text(routine.name).font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Close") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                Text(routine.schedule).font(.mono(12.5)).foregroundStyle(Tone.fg3)
                Text(routine.prompt).font(.sans(14)).foregroundStyle(Tone.fg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Button("Run now", systemImage: "play.fill") { Task { await run() } }.buttonStyle(CVButton(look: .solid))
                    Button("Edit", action: edit).buttonStyle(CVButton(look: .outline))
                    Spacer()
                    Button("Delete", role: .destructive) { confirmDelete = true }.buttonStyle(CVButton(look: .quiet)).foregroundStyle(Tone.fault)
                }
                if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                if let runs {
                    CardSection(title: "History", note: runs.isEmpty ? "No runs yet." : nil) {
                        ForEach(runs.prefix(20)) { r in
                            Button { if let s = r.sessionId { open(s) } } label: { RunRow(run: r) }
                                .buttonStyle(QuietPress(radius: 0))
                                .disabled(r.sessionId == nil)
                        }
                    }
                } else {
                    LoadingLine(text: "Reading the runs")
                }
            }
            .padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .task { runs = (try? await hub.client.routineRuns(routine.id)) ?? [] }
        .alert("Delete this routine?", isPresented: $confirmDelete) {
            Button("Delete", role: .destructive) { Task { await delete() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("\u{201C}\(routine.name)\u{201D} stops running. Its past sessions stay.") }
    }

    private func run() async {
        do {
            let r = try await hub.client.runRoutine(routine.id)
            runs = [r] + (runs ?? []).filter { $0.id != r.id }
            error = nil
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func delete() async {
        do {
            try await hub.client.deleteRoutine(routine.id)
            deleted()
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

private struct RunRow: View {
    let run: RoutineRun

    var body: some View {
        let (icon, tint): (String, Color) = switch run.status {
        case "ok": ("checkmark.circle", Tone.ok)
        case "error": ("exclamationmark.circle", Tone.fault)
        case "skipped": ("minus.circle", Tone.fg4)
        default: ("clock", Tone.signal)
        }
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon).font(.system(size: 15)).foregroundStyle(tint).frame(width: 20).accessibilityLabel(run.status)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(run.trigger.capitalized), \(When.words(run.startedAt))").font(.sans(13)).foregroundStyle(Tone.fg)
                if let t = run.error ?? run.summary { Text(t).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2) }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }
}

/// New or edit (web RoutineEditor): name, what to do, the agent, and the schedule as choices; the
/// hub's preview lists the next runs or says why it cannot read the line.
private struct RoutineEditor: View {
    let hub: HubModel
    let routine: Routine?
    var template: RoutineTemplate? = nil
    let saved: (Routine) -> Void
    @State private var name = ""
    /// Where its sessions run (web RoutineEditor's device and FolderPicker); empty folder: the device's home.
    @State private var device = "local"
    @State private var cwd = ""
    @State private var browsing = false
    @State private var prompt = ""
    @State private var agent = StartMode.assistantAgent
    @State private var kind = Schedules.Kind.daily
    @State private var time = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Date()) ?? Date()
    @State private var weekday = 1
    @State private var every = 30
    @State private var day = Date()
    @State private var custom = ""
    @State private var preview: SchedulePreview?
    /// Mode, Sessions, Time zone, Active, Model, Notify and the While you are away fields (web RoutineEditor).
    @State private var form = RoutineForm()
    @State private var saving = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    private var expr: String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: time)
        let y = Calendar.current.dateComponents([.year, .month, .day], from: day)
        let d = String(format: "%04d-%02d-%02d", y.year ?? 2026, y.month ?? 1, y.day ?? 1)
        return Schedules.expr(kind, hour: c.hour ?? 9, minute: c.minute ?? 0, weekday: weekday, every: every, date: d, custom: custom)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text(routine == nil ? "New routine" : "Edit routine").font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Cancel") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                field("Name") { TextField("Morning brief", text: $name).font(.sans(14)) }
                field("What to do") {
                    TextField("Summarize my calendar and unread mail", text: $prompt, axis: .vertical).font(.sans(14)).lineLimit(3...8)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Agent").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
                    ScrollView(.horizontal) {
                        Segmented(options: AgentPicks.switchable(hub.agents).map { ($0.name, AgentPicks.label($0.name)) }, selection: $agent)
                    }.scrollIndicators(.hidden)
                }
                whereFields
                VStack(alignment: .leading, spacing: 10) {
                    Text("Schedule").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
                    ScrollView(.horizontal) {
                        Segmented(options: Schedules.Kind.allCases.map { ($0, Schedules.label($0)) }, selection: $kind)
                    }.scrollIndicators(.hidden)
                    scheduleFields
                    Text(expr).font(.mono(12.5)).foregroundStyle(Tone.fg2)
                    if let e = preview?.error {
                        Text(e).font(.sans(12.5)).foregroundStyle(Tone.fault)
                    } else if let next = preview?.next, !next.isEmpty {
                        Text("Next: " + next.prefix(3).map { Date(timeIntervalSince1970: Double($0) / 1000).formatted(date: .abbreviated, time: .shortened) }.joined(separator: ", "))
                            .font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    }
                }
                advancedFields
                if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .buttonStyle(CVButton(look: .solid, height: 40, full: true))
                    .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty || prompt.trimmingCharacters(in: .whitespaces).isEmpty || preview?.error != nil || form.limitError() != nil)
                    .accessibilityIdentifier("routine-save")
            }
            .padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .onAppear(perform: fill)
        // the hub reads the line in the picked zone (300 ms after the last change)
        .task(id: expr + "\n" + form.timezone) {
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled, !expr.isEmpty else { return }
            preview = try? await hub.client.previewSchedule(expr, timezone: form.timezone)
        }
        .task { if hub.models.isEmpty { await hub.loadModels() } }
        .sheet(isPresented: $browsing) {
            FolderBrowser(client: hub.client, device: device, start: cwd.isEmpty ? nil : cwd) { cwd = $0 }
        }
    }

    private var whereFields: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Runs on").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            ScrollView(.horizontal) {
                Segmented(options: FolderWords.computers(hub.devices).map { ($0.id, FolderWords.placeName($0)) }, selection: $device, id: "routine-device")
            }.scrollIndicators(.hidden)
            HStack(spacing: 8) {
                TextField("Folder (the device's home when empty)", text: $cwd).font(.mono(13)).foregroundStyle(Tone.fg)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 12).frame(height: 38)
                    .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
                Button("Browse…", systemImage: "folder") { browsing = true }.buttonStyle(CVButton(look: .outline))
                    .accessibilityIdentifier("routine-browse")
            }
        }
    }

    /// The web editor's fields past name, prompt, agent, place and schedule, in its words.
    @ViewBuilder private var advancedFields: some View {
        choice("Mode", RoutineForm.modes.first { $0.value == form.mode }?.help, RoutineForm.modes.map { ($0.value, $0.label) }, $form.mode, id: "routine-mode")
        choice("Sessions", RoutineForm.sessionHelp(form.sessionPolicy), RoutineForm.sessions(watch: routine?.isWatch ?? false).map { ($0.value, $0.label) }, $form.sessionPolicy, id: "routine-sessions")
        labeled("Time zone", "Schedules follow this zone, so 07:30 stays 07:30 when you travel.") {
            Picker("Time zone", selection: $form.timezone) {
                Text("The hub's zone").tag("")
                ForEach(RoutineForm.zones, id: \.self) { z in Text(z == TimeZone.current.identifier ? "\(z) (this device)" : z).tag(z) }
                if !form.timezone.isEmpty, !RoutineForm.zones.contains(form.timezone) { Text(form.timezone).tag(form.timezone) }
            }
            .font(.sans(14))
        }
        labeled("Active", "Paused routines keep their history and do not run.") {
            Toggle(form.enabled ? "Active" : "Paused", isOn: $form.enabled).font(.sans(14)).tint(Tone.signal)
        }
        labeled("Model", form.model.isEmpty ? "Uses the default model." : "Overrides the agent's model.") {
            Menu {
                Button("Default model") { form.model = "" }
                ForEach(hub.models.filter { $0.enabled && $0.configured }, id: \.provider) { g in
                    Section(g.name.isEmpty ? g.provider : g.name) {
                        ForEach(g.models) { m in Button(m.name) { form.model = m.ref } }
                    }
                }
            } label: {
                Text(form.model.isEmpty ? "Default model" : hub.models.flatMap(\.models).first { $0.ref == form.model }?.name ?? ModelRefs.displayName(form.model))
                    .font(.sans(14)).foregroundStyle(form.model.isEmpty ? Tone.fg2 : Tone.fg)
            }
            .accessibilityIdentifier("routine-model")
        }
        choice("Notify", RoutineForm.notifyHelp(form.notify) + " Through the channels in Notifications.", RoutineForm.notifyOptions.map { ($0.value, $0.label) }, $form.notify, id: "routine-notify")
        Text("While you are away").font(.sans(15, .semibold)).foregroundStyle(Tone.fg).padding(.top, 6).accessibilityAddTraits(.isHeader)
        choice("Needs approval", RoutineForm.approvalHelp(form.onApproval), [("deny", "Refuse and go on"), ("wait", "Wait for me")], $form.onApproval, id: "routine-approval")
        labeled("Allowed without asking", "One rule per line, in Claude Code syntax: Bash(git log:*), mcp__basic-memory__edit_note. Only this routine's sessions get them.") {
            TextField("Bash(zpool status -x)", text: $form.allow, axis: .vertical).font(.mono(13)).lineLimit(2...10)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        }
        labeled("Never allowed", "Refused even when another rule allows them.") {
            TextField("Bash(zpool scrub:*)", text: $form.deny, axis: .vertical).font(.mono(13)).lineLimit(1...8)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        }
        labeled("Before it runs", "A command run on the device first, 30 seconds at most. When it prints nothing, or the same as last time, the run is skipped without calling the model. Run now skips it.") {
            TextField("git -C ~/code/conclave log -1 --format=%h", text: $form.precheck).font(.mono(13))
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        }
        labeled("Limits", "The run stops when it takes longer or costs more. Empty means no limit.") {
            HStack(spacing: 10) {
                TextField("No limit", text: $form.timeout).keyboardType(.decimalPad).font(.sans(14)).frame(width: 90)
                    .accessibilityLabel("Timeout in minutes")
                Text("min").font(.sans(13)).foregroundStyle(Tone.fg3)
                Text("$").font(.sans(13)).foregroundStyle(Tone.fg3).padding(.leading, 12)
                TextField("No limit", text: $form.cost).keyboardType(.decimalPad).font(.sans(14)).frame(width: 90)
                    .accessibilityLabel("Cost limit in dollars")
            }
        }
        if let e = form.limitError() { Text(e).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        if let r = routine {
            labeled("Webhook", "A POST to this address runs the routine now. The request body is added to the prompt.") {
                Text(RoutineForm.webhook(r, hub: hub.client.baseURL)).font(.mono(12)).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func choice(_ title: String, _ help: String?, _ options: [(String, String)], _ value: Binding<String>, id: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            ScrollView(.horizontal) { Segmented(options: options, selection: value, id: id) }.scrollIndicators(.hidden)
            if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func labeled(_ title: String, _ help: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            field(title, content)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private var scheduleFields: some View {
        switch kind {
        case .daily, .weekdays:
            DatePicker("At", selection: $time, displayedComponents: .hourAndMinute).font(.sans(14))
        case .weekly:
            Picker("Day", selection: $weekday) {
                ForEach(0..<7, id: \.self) { Text(Calendar.current.weekdaySymbols[$0]).tag($0) }
            }.font(.sans(14))
            DatePicker("At", selection: $time, displayedComponents: .hourAndMinute).font(.sans(14))
        case .every:
            Picker("Every", selection: $every) {
                ForEach([5, 15, 30, 60, 120, 240, 360, 720], id: \.self) { Text($0 < 60 ? "\($0) minutes" : $0 == 60 ? "hour" : "\($0 / 60) hours").tag($0) }
            }.font(.sans(14))
        case .once:
            DatePicker("On", selection: $day, in: Date()..., displayedComponents: .date).font(.sans(14))
            DatePicker("At", selection: $time, displayedComponents: .hourAndMinute).font(.sans(14))
        case .custom:
            field("Cron or @every") { TextField("*/30 * * * *", text: $custom).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled() }
        }
    }

    private func field(_ title: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            content().foregroundStyle(Tone.fg).padding(.horizontal, 12).padding(.vertical, 10)
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
        }
    }

    private func fill() {
        let schedule: String
        if let r = routine {
            name = r.name
            prompt = r.prompt
            if !r.agent.isEmpty { agent = r.agent }
            device = r.device ?? "local"
            cwd = r.cwd ?? ""
            schedule = r.schedule
            form = RoutineForm(r)
        } else if let t = template {
            name = t.name
            prompt = t.prompt
            if let a = t.agent, !a.isEmpty { agent = a }
            device = t.raw["device"]?.string ?? "local"
            cwd = t.raw["cwd"]?.string ?? ""
            schedule = t.schedule
            // the template's mode, notify and rules show in the fields
            var raw = t.raw
            raw["id"] = .string(t.id)
            if let data = try? JSONEncoder().encode(JSONValue.object(raw)), let r = try? JSONDecoder().decode(Routine.self, from: data) { form = RoutineForm(r) }
        } else {
            return
        }
        let p = Schedules.parse(schedule)
        kind = p.kind
        time = Calendar.current.date(bySettingHour: p.hour, minute: p.minute, second: 0, of: Date()) ?? time
        weekday = p.weekday
        every = p.every
        if let d = try? Date(p.date + "T12:00:00Z", strategy: .iso8601) { day = d }
        if p.kind == .custom { custom = schedule }
    }

    private func save() async {
        saving = true
        do {
            let r: Routine
            // "" clears a field on update; a cleared folder or model goes as null
            var edits = form.saveBody(name: name, schedule: expr, prompt: prompt, agent: agent, device: device, cwd: cwd, update: routine != nil)
            if let routine {
                r = try await hub.client.updateRoutine(routine.id, edits)
            } else if let template {
                // the template's own fields (template id and the rest) go along, the edits on top
                r = try await hub.client.createRoutine(template.input(edits))
            } else {
                for k in ["timezone", "model", "precheck", "timeoutMin", "maxCostUsd"] where edits[k] == .string("") { edits[k] = nil }
                r = try await hub.client.createRoutine(edits)
            }
            saved(r)
            dismiss()
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        saving = false
    }
}
