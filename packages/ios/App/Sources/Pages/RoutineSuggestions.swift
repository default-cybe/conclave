import ConclaveKit
import SwiftUI

/// Suggested routines (web routines/Suggested.tsx): ready-made routines for the owner's machines,
/// grouped by what they look after, each with when, agent and device, what it leaves behind, and Add
/// (the Add sheet) or "added". Members get no list: suggestions install agents on the hub.
struct SuggestedRoutines: View {
    let hub: HubModel
    /// The live list: a routine deleted elsewhere frees its row at once.
    let routines: [Routine]
    let add: (RoutineSuggestion, RoutineSuggestions) -> Void
    let openRoutine: (Routine) -> Void
    @State private var data: RoutineSuggestions?
    @State private var more = false

    var body: some View {
        // a VStack, not a Group: an empty Group has no view to run .task on, so nothing ever loaded
        VStack(alignment: .leading, spacing: 0) {
            if let data, !data.suggestions.isEmpty { list(data) }
        }
        .task { data = try? await hub.client.routineSuggestions() }
        .task(id: routines.count) { if data != nil { data = (try? await hub.client.routineSuggestions()) ?? data } }
    }

    private func list(_ data: RoutineSuggestions) -> some View {
        let recommended = data.suggestions.filter(\.recommended)
        let shown = more ? data.suggestions : recommended
        let others = data.suggestions.count - recommended.count
        return VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Suggested").font(.sans(15, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                Text("Ready-made routines for your machines. Add shows what each one may run before anything is saved.")
                    .font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(Suggest.grouped(shown), id: \.title) { g in
                CardSection(title: g.title) {
                    ForEach(g.items) { s in row(s, data) }
                }
            }
            if !more && others > 0 {
                Button("Show \(others) more") { more = true }.buttonStyle(CVButton(look: .quiet))
                    .accessibilityIdentifier("suggested-more")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("routines-suggested")
    }

    private func row(_ s: RoutineSuggestion, _ data: RoutineSuggestions) -> some View {
        let made = routines.first { $0.suggestion == s.id }
        let replacement = s.replacedBy.flatMap { id in data.suggestions.first { $0.id == id }?.name }
        return HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(s.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                Text(Suggest.meta(s, hub.devices, hubRepos: data.hubRepos)).font(.sans(12)).foregroundStyle(Tone.fg3)
                Text(Suggest.what(s.description)).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                if !s.outputs.isEmpty { Text("Leaves: \(s.outputs)").font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2) }
                if let need = Suggest.missing(s) { Text(need).font(.sans(12.5)).foregroundStyle(Tone.warn) }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                if let made {
                    Button("added") { openRoutine(made) }.buttonStyle(CVButton(look: .quiet))
                } else {
                    Button("Add") { add(s, data) }.buttonStyle(CVButton(look: .outline))
                        .disabled(!s.waitingOn.isEmpty)
                        .accessibilityLabel("Add \(s.name)")
                        .accessibilityIdentifier("suggest-add-\(s.id)")
                }
                if !s.waitingOn.isEmpty && made == nil { Text("Needs a hub update").font(.sans(11.5)).foregroundStyle(Tone.fg3) }
                if let replacement { Text("Replaced by \(replacement)").font(.sans(11.5)).foregroundStyle(Tone.fg3) }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The Add sheet (web AddSuggestion.tsx): exactly what the routine will be. Device or devices, the
/// folder when it asks for one, the schedule as the hub reads it, who hears about runs, on or off,
/// the calls it may make without asking (each can be dropped), its precheck and prompt, then Add.
struct AddSuggestionSheet: View {
    let hub: HubModel
    let s: RoutineSuggestion
    let data: RoutineSuggestions
    let added: ([Routine]) -> Void
    let openRoutine: (Routine) -> Void
    @State private var devices: [String] = []
    @State private var cwd = ""
    @State private var schedule = ""
    @State private var prompt = ""
    @State private var notify = "on_attention"
    @State private var enabled = true
    @State private var allow: [String] = []
    @State private var preview: SchedulePreview?
    @State private var browsing = false
    @State private var busy = false
    @State private var error: String?
    @State private var done: AddSuggestionResult?
    @Environment(\.dismiss) private var dismiss

    private var offered: [Device] {
        Suggest.offered(s, hub.devices, hubRepos: data.hubRepos)
            .sorted { ($0.id == "local" ? 0 : $0.online ? 1 : 2, $0.name) < ($1.id == "local" ? 0 : $1.online ? 1 : 2, $1.name) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .firstTextBaseline) {
                    Text(s.name).font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button(done == nil ? "Cancel" : "Close") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                Text(Suggest.what(s.description)).font(.sans(13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                if let done { doneBox(done) } else { form }
            }
            .padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .onAppear(perform: fill)
        .task(id: schedule) {
            try? await Task.sleep(for: .milliseconds(250))
            let expr = schedule.trimmingCharacters(in: .whitespaces)
            guard !Task.isCancelled, !expr.isEmpty else { return }
            preview = try? await hub.client.previewSchedule(expr)
        }
        .sheet(isPresented: $browsing) {
            FolderBrowser(client: hub.client, device: devices.first ?? "local", start: cwd.isEmpty ? nil : cwd) { cwd = $0 }
        }
        .accessibilityIdentifier("add-suggestion")
    }

    @ViewBuilder private var form: some View {
        deviceCard
        if let ask = s.askCwd { folderCard(ask) }
        scheduleCard
        allowCard
        promptCard
        footer
    }

    private var deviceCard: some View {
        let each = s.deviceRole == "each"
        return CardSection(title: each ? "Devices" : "Device", note: each ? "One routine per device." : nil) {
            ForEach(offered) { d in
                let on = devices.contains(d.id)
                Button {
                    if each { devices = on ? devices.filter { $0 != d.id } : devices + [d.id] } else { devices = [d.id] }
                } label: {
                    HStack(spacing: 12) {
                        Text(FolderWords.placeName(d)).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                        if !d.online { Text("offline").font(.sans(12)).foregroundStyle(Tone.fg3) }
                        Spacer(minLength: 8)
                        if on { Image(systemName: "checkmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(Tone.signal) }
                    }
                    .padding(.horizontal, 14).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0))
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func folderCard(_ hint: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Folder").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            HStack(spacing: 8) {
                TextField(hint, text: $cwd).font(.mono(13)).foregroundStyle(Tone.fg)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 12).frame(height: 38)
                    .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
                Button("Browse…", systemImage: "folder") { browsing = true }.buttonStyle(CVButton(look: .outline))
                    .disabled(devices.isEmpty)
            }
        }
    }

    private var scheduleCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("When").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            TextField("Schedule", text: $schedule).font(.mono(13)).foregroundStyle(Tone.fg)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(.horizontal, 12).frame(height: 38)
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
            if let e = preview?.error {
                Text(e).font(.sans(12.5)).foregroundStyle(Tone.fault)
            } else {
                Text(Suggest.when(schedule) + nextWords).font(.sans(12.5)).foregroundStyle(Tone.fg3)
            }
            HStack {
                Text("Tell me").font(.sans(13.5)).foregroundStyle(Tone.fg2)
                Spacer()
                Segmented(options: [("on_attention", "When it needs me"), ("always", "Always"), ("never", "Never")], selection: $notify)
            }
            Toggle("Turn it on now", isOn: $enabled).font(.sans(13.5)).foregroundStyle(Tone.fg2).tint(Tone.signal)
        }
    }

    private var nextWords: String {
        guard let next = preview?.next.first else { return "" }
        return ". Next: " + Date(timeIntervalSince1970: Double(next) / 1000).formatted(date: .abbreviated, time: .shortened)
    }

    @ViewBuilder private var allowCard: some View {
        if !allow.isEmpty || !s.deny.isEmpty || s.precheck != nil {
            CardSection(title: "Runs without asking", note: "Anything else asks first, or is refused on a scheduled run.") {
                ForEach(allow, id: \.self) { rule in
                    HStack(spacing: 10) {
                        Text(rule).font(.mono(12.5)).foregroundStyle(Tone.fg).lineLimit(2)
                        Spacer(minLength: 8)
                        Button { allow.removeAll { $0 == rule } } label: { Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)) }
                            .buttonStyle(CVButton(look: .quiet)).accessibilityLabel("Drop \(rule)")
                    }
                    .padding(.horizontal, 14).frame(minHeight: 40)
                }
                if !s.deny.isEmpty { CardRow("Never runs", s.deny.joined(separator: ", "), mono: true) }
                if let p = s.precheck { CardRow("Checks first", p, mono: true) }
            }
        }
    }

    private var promptCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("What it does").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            TextField("Prompt", text: $prompt, axis: .vertical).font(.sans(13.5)).foregroundStyle(Tone.fg).lineLimit(4...14)
                .padding(12).panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
            if !s.outputs.isEmpty { Text("Leaves: \(s.outputs)").font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
            if !s.risk.isEmpty { Text(s.risk).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
            if let need = Suggest.missing(s) { Text(need).font(.sans(12.5)).foregroundStyle(Tone.warn) }
        }
    }

    private var footer: some View {
        let block = Suggest.blockers(s, devices: devices, cwd: cwd, scheduleBad: preview?.error != nil)
        let agentMissing = s.agent.map { data.agents[$0] == false } ?? false
        let status = error ?? block ?? (agentMissing ? "Adds the \(s.agent ?? "") agent, then the routine." : nil)
        return VStack(alignment: .leading, spacing: 8) {
            if let status { Text(status).font(.sans(12.5)).foregroundStyle(error == nil ? Tone.fg3 : Tone.fault) }
            Button(busy ? "Adding…" : "Add") { Task { await addNow() } }
                .buttonStyle(CVButton(look: .solid, height: 40, full: true))
                .disabled(busy || block != nil)
                .accessibilityIdentifier("suggest-confirm")
        }
    }

    private func doneBox(_ r: AddSuggestionResult) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            let n = r.routines.count
            Text(n == 1 ? "Added." : "Added \(n) routines, one per device.").font(.sans(14, .medium)).foregroundStyle(Tone.ok)
            if let a = r.agentCreated { Text("Made the \(a) agent too.").font(.sans(13)).foregroundStyle(Tone.fg2) }
            ForEach(r.routines) { routine in
                Button("Open \(routine.name)") { dismiss(); openRoutine(routine) }.buttonStyle(CVButton(look: .outline))
            }
        }
    }

    private func fill() {
        guard schedule.isEmpty else { return }
        devices = Suggest.defaults(s, hub.devices, hubRepos: data.hubRepos)
        schedule = s.schedule
        prompt = s.prompt
        notify = s.notify == "always" ? "always" : s.notify == "never" ? "never" : "on_attention"
        enabled = s.enabledByDefault
        allow = s.allow
    }

    private func addNow() async {
        busy = true
        error = nil
        let input = Suggest.addInput(s, devices: devices, cwd: cwd, enabled: enabled, schedule: schedule, prompt: prompt,
                                     notify: notify, allow: allow, timezone: TimeZone.current.identifier)
        do {
            let r = try await hub.client.addRoutineSuggestion(s.id, input)
            done = r
            added(r.routines)
            if r.agentCreated != nil { await hub.loadAgents() }
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        busy = false
    }
}

/// Templates (web routines/Templates.tsx): the hub's starter routines; Use opens the editor filled in,
/// so the time, agent and prompt can change before saving.
struct RoutineTemplatesSheet: View {
    let hub: HubModel
    let use: (RoutineTemplate) -> Void
    @State private var templates: [RoutineTemplate]?
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Templates").font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button("Close") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                Text("Each one opens in the editor first, so you can change the time, agent and prompt before saving.")
                    .font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                if let error { ErrorBox(message: error) { Task { await load() } } }
                if let templates {
                    CardSection(title: "Starter routines") {
                        ForEach(templates) { t in row(t) }
                    }
                } else if error == nil {
                    LoadingLine(text: "Reading the templates")
                }
            }
            .padding(24).frame(maxWidth: 640).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .task { await load() }
        .accessibilityIdentifier("routine-templates")
    }

    private func row(_ t: RoutineTemplate) -> some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(t.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                Text(Suggest.when(t.schedule) + (t.agent.map { ", \($0)" } ?? "")).font(.sans(12)).foregroundStyle(Tone.fg3)
                Text(Suggest.what(t.description)).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Button("Use") { dismiss(); use(t) }.buttonStyle(CVButton(look: .outline))
                .accessibilityLabel("Use \(t.name)")
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
    }

    private func load() async {
        do {
            templates = try await hub.client.routineTemplates()
            error = nil
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
