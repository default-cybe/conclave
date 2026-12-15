import ConclaveKit
import SwiftUI

/// Extensions > Hooks (web Hooks.tsx, hooks/EventSection.tsx): every event with its groups. Hooks in your
/// config can be added, edited and removed here; project and plugin hooks are shown with where they come
/// from. Saving rewrites the whole scope, as the web does (saveHooks replaces it). With a project picked at
/// the top of Extensions, that project's .conclave/settings.json hooks can be edited too.
struct ExtensionsHooksTab: View {
    let hub: HubModel
    @Binding var line: String?
    var cwd: String? = nil
    /// Opens a session from Last runs.
    var openSession: (String) -> Void = { _ in }
    @State private var ov: HooksOverview?
    @State private var form: HookDraft?
    @State private var removing: HookRef?
    @State private var removingProject = false
    @State private var importing = false
    @State private var testing = false
    @State private var view = "events"
    @State private var trial: HookRecipe.Test?
    /// The Last runs sheet: an event, and one of its handlers or nil for all.
    @State private var runs: HookRunsTarget?

    var body: some View {
        // a VStack, not a Group: a Group would copy .task and .sheet onto every child
        VStack(alignment: .leading, spacing: 20) {
            Picker("Hooks view", selection: $view) {
                Text("Events").tag("events")
                Text("Recipes").tag("recipes")
                Text("Built in").tag("builtin")
            }
            .pickerStyle(.segmented).accessibilityIdentifier("hooks-view")
            if view == "recipes" {
                HookRecipesView(hub: hub, line: $line, cwd: cwd) { t in trial = t }
            } else if view == "builtin" {
                BuiltinHooksView(hub: hub, line: $line)
            } else {
                events
            }
        }
        .task(id: cwd) { await load() }
        .sheet(isPresented: Binding(get: { trial != nil }, set: { if !$0 { trial = nil } })) {
            if let t = trial {
                HookTestSheet(hub: hub, events: ov?.events ?? [], cwd: cwd, event: t.event, value: t.matcherValue ?? "", input: Self.json(t.input ?? [:]))
            }
        }
    }

    static func json(_ o: JSONObject) -> String {
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? enc.encode(o)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    private var events: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("Hooks are your scripts that run at fixed points in a session. They can block an action, change its input, or add context for the model.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            TrustBanner(hub: hub, cwd: cwd) { await load() }
            HStack(spacing: 8) {
                Button("Add a hook") { form = HookDraft(event: "PreToolUse") }
                    .buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("hook-add")
                Button("Test") { testing = true }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(ov == nil).accessibilityIdentifier("hook-test")
                Button("Import") { importing = true }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(ov == nil)
            }
            if let ov {
                let used = ExtensionWords.usedEvents(ov)
                if used.isEmpty { EmptyLine(text: "No hooks yet.") }
                ForEach(used) { e in section(e) }
            } else {
                LoadingLine(text: "Reading the hooks")
            }
        }
        .sheet(item: $form) { d in
            HookFormSheet(draft: d, events: ov?.events ?? [], cwd: cwd, lint: { cfg in (try? await hub.client.lintHooks(cfg)) ?? [] }) { draft in await save(draft) }
        }
        .sheet(isPresented: $importing) {
            HookImportSheet(hub: hub, cwd: cwd, base: { p in ov.map { HookEdit.scope($0, project: p) } ?? [:] }) { cfg, ok, p in await write(cfg, ok, project: p) }
        }
        .sheet(isPresented: $testing) { HookTestSheet(hub: hub, events: ov?.events ?? [], cwd: cwd) }
        .sheet(item: $runs) { r in
            HookRunsSheet(hub: hub, event: r.event.event, handler: r.handler, runs: r.handler.map { ExtensionToolWords.runsFor(r.event.last, $0) } ?? r.event.last,
                          roots: ExtensionToolWords.pluginRoots(ov?.events ?? []), openSession: openSession)
        }
        .confirmationDialog("Remove this hook?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Remove", role: .destructive) { if let r = removing { Task { await remove(r) } } }
        }
    }

    private func section(_ e: HookEvent) -> some View {
        CardSection(title: e.event, note: e.gloss.isEmpty ? nil : e.gloss) {
            ForEach(Array(e.groups.enumerated()), id: \.offset) { gi, g in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Text(g.matcher.flatMap { $0.isEmpty ? nil : "Matches \($0)" } ?? HookEdit.anyWords(e)).font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                        Text(Self.sourceWord(g)).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                        if !g.active { Text("Off: the folder is not trusted yet").font(.sans(11.5)).foregroundStyle(Tone.warn) }
                    }
                    ForEach(Array(g.hooks.enumerated()), id: \.offset) { hi, h in
                        handlerRow(e, gi, g, hi, h)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !e.last.isEmpty {
                Button(ExtensionToolWords.recentRuns(e.last.count)) { runs = HookRunsTarget(event: e, handler: nil) }.font(.sans(13)).foregroundStyle(Tone.fg2).underline()
                    .padding(.horizontal, 14).padding(.vertical, 8).accessibilityIdentifier("hook-runs-\(e.event)")
            }
        }
    }

    private func handlerRow(_ e: HookEvent, _ gi: Int, _ g: HookEvent.Group, _ hi: Int, _ h: HookEvent.Handler) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text(h.what).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(3)
            Spacer(minLength: 6)
            let mine = ExtensionToolWords.runsFor(e.last, h)
            if let lastRun = mine.last {
                // web LastRun: the outcome in its tone, then exit, duration and when
                let tone = ExtensionToolWords.resultTone(lastRun.result)
                let rest = ExtensionToolWords.lastRunLine(lastRun, now: Int64(Date().timeIntervalSince1970 * 1000)).dropFirst(ExtensionToolWords.resultWord(lastRun.result).count)
                Button { runs = HookRunsTarget(event: e, handler: h) } label: {
                    (Text(ExtensionToolWords.resultWord(lastRun.result)).foregroundStyle(tone == "fault" ? Tone.fault : tone == "neutral" ? Tone.fg2 : Tone.fg3) + Text(String(rest)).foregroundStyle(Tone.fg3))
                        .font(.sans(12)).multilineTextAlignment(.trailing)
                }
                .buttonStyle(.plain).accessibilityHint("\(mine.count) run\(mine.count == 1 ? "" : "s"). Open the output.")
                .accessibilityIdentifier("hook-last-run")
            } else {
                Text("No runs yet").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
            if g.userScope || (cwd != nil && g.projectScope) {
                let p = g.projectScope
                let ref = HookRef(event: e.event, group: HookEdit.index(e, gi, project: p), handler: hi)
                Menu {
                    Button("Edit", systemImage: "pencil") {
                        form = HookDraft(event: e.event, matcher: g.matcher ?? "", type: h.type == "prompt" ? "prompt" : "command", text: h.command ?? h.prompt ?? "",
                                         timeout: h.timeout.map { String(Int($0)) } ?? "", from: ref, keep: hi < g.raw.count ? g.raw[hi] : nil, project: p)
                    }
                    Button("Remove", systemImage: "trash", role: .destructive) { removing = ref; removingProject = p }
                } label: {
                    Image(systemName: "ellipsis.circle").foregroundStyle(Tone.fg3).frame(width: 28, height: 24)
                }
                .accessibilityLabel("Hook actions")
            }
        }
    }

    static func sourceWord(_ g: HookEvent.Group) -> String {
        switch g.source {
        case "config": return "your config"
        case "plugin": return "plugin " + (g.plugin ?? "")
        case "project": return "project .conclave/settings.json"
        case "claude-project": return "Claude Code project"
        case "claude-user": return "Claude Code settings"
        default: return g.source
        }
    }

    private func load() async {
        ov = (try? await hub.client.hooks(cwd: cwd)) ?? ov ?? HooksOverview()
    }

    private func write(_ cfg: JSONObject, _ ok: String, project: Bool = false) async -> String? {
        do {
            if project, let cwd { try await hub.client.saveProjectHooks(cfg, cwd: cwd) } else { try await hub.client.saveUserHooks(cfg) }
            line = ok
            await load()
            return nil
        } catch {
            return (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func save(_ d: HookDraft) async -> String? {
        guard let ov else { return "The hooks are not loaded yet." }
        let t = Double(d.timeout.trimmingCharacters(in: .whitespaces))
        let h = HookEdit.handler(type: d.type, text: d.text.trimmingCharacters(in: .whitespacesAndNewlines), timeout: t, keep: d.keep)
        let cfg = HookEdit.place(HookEdit.scope(ov, project: d.project), event: d.event, matcher: d.matcher, handler: h, from: d.from)
        return await write(cfg, d.from == nil ? "Hook added." : "Hook saved.", project: d.project)
    }

    private func remove(_ r: HookRef) async {
        removing = nil
        guard let ov else { return }
        let p = removingProject
        if let err = await write(HookEdit.remove(HookEdit.scope(ov, project: p), at: r), "Hook removed.", project: p) { line = "Could not remove it. " + err }
    }
}

/// The Last runs sheet: an event, and one of its handlers or nil for all of them.
struct HookRunsTarget: Identifiable {
    let event: HookEvent
    let handler: HookEvent.Handler?
    var id: String { event.event + "|" + (handler.map(ExtensionToolWords.runLabel) ?? "") }
}

struct HookDraft: Identifiable {
    var id = UUID()
    var event: String
    var matcher = ""
    var type = "command"
    var text = ""
    var timeout = ""
    var from: HookRef?
    var keep: JSONValue?
    /// Saved in the picked project's .conclave/settings.json instead of your config.
    var project = false
}

/// Add or edit one hook: when (event), on what (matcher), what it runs (a command or a prompt), timeout.
/// The hub lints the draft as you type (web HandlerForm); its warnings show above Save, some with a fix.
private struct HookFormSheet: View {
    @State var draft: HookDraft
    let events: [HookEvent]
    let cwd: String?
    let lint: (JSONObject) async -> [HookLintIssue]
    let save: (HookDraft) async -> String?
    @State private var err: String?
    @State private var issues: [HookLintIssue] = []
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    private var event: HookEvent? { events.first { $0.event == draft.event } }

    var body: some View {
        NavigationStack {
            Form {
                if let cwd, draft.from == nil {
                    Section {
                        Picker("Where", selection: $draft.project) { Text("Your config").tag(false); Text("This project").tag(true) }.pickerStyle(.segmented)
                    } footer: {
                        Text(draft.project ? "\(ExtProject.shortPath(cwd))/.conclave/settings.json. Runs once the folder is trusted." : "~/.conclave/config.json, for every session on this hub.")
                    }
                }
                Section {
                    Picker("When", selection: $draft.event) {
                        ForEach(events.map(\.event), id: \.self) { Text($0).tag($0) }
                    }
                } footer: { Text(event?.gloss ?? "") }
                if let mv = event?.matcherValue {
                    Section {
                        TextField(event.map(HookEdit.anyWords) ?? "", text: $draft.matcher).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("hook-matcher")
                    } header: { Text("Matches") } footer: { Text("Compared with the \(mv). Empty matches every one; Bash|Edit matches either.") }
                }
                Section {
                    Picker("Runs", selection: $draft.type) { Text("A command").tag("command"); Text("A prompt").tag("prompt") }.pickerStyle(.segmented)
                    TextField(draft.type == "prompt" ? "Check the change is safe. Answer ok or block." : "~/.conclave/hooks/guard.sh", text: $draft.text, axis: .vertical)
                        .font(.mono(13)).lineLimit(2...6).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Timeout in seconds (optional)", text: $draft.timeout).keyboardType(.numberPad)
                } footer: { Text("A command gets the event as JSON on stdin. Exit 2 blocks, with stderr as the reason.") }
                if !issues.isEmpty { warnings }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .scrollDismissesKeyboard(.interactively)
            .task(id: lintKey) { await relint() }
            .navigationTitle(draft.from == nil ? "Add a hook" : "Edit hook").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Saving" : "Save") { Task { await go() } }
                        .disabled(busy || draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    private var lintKey: String { [draft.event, draft.matcher, draft.type, draft.text, draft.timeout].joined(separator: "\u{1}") }

    private var warnings: some View {
        Section("Warnings") {
            ForEach(issues, id: \.self) { i in
                VStack(alignment: .leading, spacing: 6) {
                    Text(i.text).font(.sans(13)).foregroundStyle(i.level == "error" ? Tone.fault : Tone.warn)
                        .fixedSize(horizontal: false, vertical: true)
                    if event?.matcherValue != nil, let m = i.fixedMatcher(draft.matcher) {
                        Button("Use the fix") { draft.matcher = m }.font(.sans(13, .medium)).accessibilityIdentifier("hook-lint-fix")
                    }
                }
            }
        }
    }

    /// After a short pause, so each key press does not ask the hub; a newer draft cancels this task.
    private func relint() async {
        try? await Task.sleep(for: .milliseconds(400))
        if Task.isCancelled { return }
        let t = Double(draft.timeout.trimmingCharacters(in: .whitespaces))
        let h = HookEdit.handler(type: draft.type, text: draft.text.trimmingCharacters(in: .whitespacesAndNewlines), timeout: t, keep: draft.keep)
        let m = event?.matcherValue == nil ? "" : draft.matcher
        let found = await lint(HookEdit.place([:], event: draft.event, matcher: m, handler: h)).filter(\.shown)
        if !Task.isCancelled { issues = found }
    }

    private func go() async {
        busy = true
        defer { busy = false }
        if let e = await save(draft) { err = e } else { dismiss() }
    }
}
