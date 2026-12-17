import ConclaveKit
import SwiftUI

/// Extensions > Overview (web Overview.tsx): problems first, each opening its tab, then what is loaded,
/// the other CLIs with their read switches, and quick actions.
struct ExtensionsOverviewTab: View {
    let hub: HubModel
    @Binding var line: String?
    var cwd: String? = nil
    let open: (String) -> Void
    @State private var ov: ExtensionsOverview?
    @State private var all = false
    @State private var busy = false

    var body: some View {
        // a VStack, not a Group: a Group would copy .task onto every child
        VStack(alignment: .leading, spacing: 20) {
            TrustBanner(hub: hub, cwd: cwd) { await load() }
            if let ov {
                problems(ExtensionOverviewWords.rows(ov.problems ?? []))
                if let c = ov.counts {
                    CardSection(title: "Loaded") {
                        ForEach(ExtensionOverviewWords.loaded(c), id: \.0) { r in
                            Button { open(r.3) } label: { CardRow(label: r.0, detail: r.1.isEmpty ? nil : r.1) { Text("\(r.2)").font(.mono(14, .medium)).foregroundStyle(Tone.fg) } }
                                .buttonStyle(QuietPress(radius: 0))
                        }
                    }
                }
                otherClis(ov)
                CardSection(title: "Quick actions") {
                    action("Discover", "Find MCP servers, skills, plugins and hook recipes on GitHub", "discover")
                    action("Add an MCP server", "A command, a URL, or paste one from another CLI", "mcp")
                    action("Sync to other CLIs", "Copy your skills and agents into their folders", "sources")
                }
            } else {
                LoadingLine(text: "Reading what is loaded")
            }
        }
        .task(id: cwd) { await load() }
    }

    @ViewBuilder private func problems(_ rows: [ProblemRow]) -> some View {
        let shown = all ? rows : Array(rows.prefix(6))
        CardSection(title: rows.isEmpty ? "Problems" : "Problems, \(rows.count)") {
            if rows.isEmpty {
                Text("Nothing needs a look. No MCP server failed, no recent hook run went wrong and no name is defined twice.")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true).padding(14)
            }
            ForEach(Array(shown.enumerated()), id: \.offset) { _, r in
                Button { open(r.tab) } label: {
                    CardRow(label: r.title, detail: r.meta) {
                        Text(r.state).font(.sans(12, .medium)).foregroundStyle(r.tone == "fault" ? Tone.fault : r.tone == "warn" ? Tone.warn : Tone.fg3)
                    }
                }
                .buttonStyle(QuietPress(radius: 0))
            }
            if rows.count > shown.count {
                Button("Show all \(rows.count)") { all = true }.font(.sans(12.5)).foregroundStyle(Tone.fg3).buttonStyle(.plain).padding(14)
            }
        }
    }

    private func otherClis(_ ov: ExtensionsOverview) -> some View {
        CardSection(title: "Other CLIs", note: "When one is on, Conclave also reads that CLI's agents, skills and commands, so your agents can use them.") {
            ForEach(ExtensionOverviewWords.otherClis, id: \.cli) { x in
                let on = ov.compat?[x.compat] ?? false
                let version = (ov.clis?[x.cli] ?? nil).map { "\($0) installed" } ?? "not installed"
                CardRow(label: x.label, detail: version + (on ? "" : ", reads \(x.reads) when on")) {
                    Toggle("Read \(x.label) files", isOn: Binding(get: { on }, set: { v in Task { await set(x.compat, v) } }))
                        .labelsHidden().tint(Tone.signal).disabled(busy)
                }
            }
        }
    }

    private func action(_ title: String, _ detail: String, _ tab: String) -> some View {
        Button { open(tab) } label: { CardRow(label: title, detail: detail) { Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Tone.fg3) } }
            .buttonStyle(QuietPress(radius: 0))
    }

    private func load() async {
        do { ov = try await hub.client.extensionsOverview(cwd: cwd) } catch {
            if ov == nil { line = "Could not read the overview. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
            ov = ov ?? ExtensionsOverview()
        }
    }

    private func set(_ key: String, _ on: Bool) async {
        busy = true
        defer { busy = false }
        do { try await hub.client.patchConfig(.object(["compat": .object([key: .bool(on)])])) } catch {
            line = "Could not change it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        await load()
    }
}

/// Paste from another CLI (web mcp/ServerForm.tsx paste mode): the hub reads the config, you pick the
/// servers to add. Names you already have are left out.
struct McpPasteSheet: View {
    let hub: HubModel
    let taken: [String]
    let done: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var format = "claude"
    @State private var text = ""
    @State private var preview: JSONObject?
    @State private var picked: Set<String> = []
    @State private var busy = false
    @State private var err: String?

    static let formats = [("claude", "Claude Code"), ("codex", "Codex"), ("opencode", "OpenCode"), ("gemini", "Gemini CLI")]
    static let files = ["claude": ".mcp.json or ~/.claude.json", "codex": "~/.codex/config.toml", "opencode": "opencode.json", "gemini": "~/.gemini/settings.json"]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("From", selection: $format) { ForEach(Self.formats, id: \.0) { Text($0.1).tag($0.0) } }
                    TextField("Paste \(Self.files[format] ?? "the file")", text: $text, axis: .vertical)
                        .font(.mono(12.5)).lineLimit(6...14).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button(busy && preview == nil ? "Reading" : "Read it") { Task { await read() } }.disabled(busy || text.isEmpty)
                } footer: { Text("Nothing is added until you pick servers below.") }
                if let preview {
                    Section(preview.isEmpty ? "No servers in that text" : "Servers") {
                        ForEach(preview.keys.sorted(), id: \.self) { k in
                            Toggle(isOn: Binding(get: { picked.contains(k) }, set: { if $0 { picked.insert(k) } else { picked.remove(k) } })) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(k).font(.mono(13))
                                    Text(taken.contains(k) ? "You already have a server with this name" : Self.target(preview[k])).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2)
                                }
                            }
                            .disabled(taken.contains(k))
                        }
                    }
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Paste from another CLI").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy && preview != nil ? "Adding" : picked.count > 1 ? "Add \(picked.count)" : "Add") { Task { await add() } }.disabled(busy || picked.isEmpty)
                }
            }
            .onChange(of: format) { preview = nil; err = nil }
        }
    }

    static func target(_ v: JSONValue?) -> String {
        let o = v?.object ?? [:]
        if let u = o["url"]?.string { return u }
        return ([o["command"]?.string ?? ""] + (o["args"]?.array ?? []).compactMap(\.string)).joined(separator: " ")
    }

    private func read() async {
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.importMcp(from: format, text: text)
            preview = r
            picked = Set(r.keys.filter { !taken.contains($0) })
            err = nil
        } catch {
            err = ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) + " Check that you pasted the whole file in the \(Self.formats.first { $0.0 == format }?.1 ?? "") format."
        }
    }

    private func add() async {
        guard let preview else { return }
        busy = true
        defer { busy = false }
        var failed: [String] = []
        for k in picked.sorted() {
            guard let cfg = preview[k] else { continue }
            do { try await hub.client.addMcpServerConfig(k, cfg) } catch { failed.append("\(k): " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)) }
        }
        await done()
        if failed.isEmpty { dismiss() } else { err = "Some were not added. " + failed.joined(separator: " ") }
    }
}

/// Import hooks from Codex or Gemini CLI (web hooks/ImportDrawer.tsx): a preview, then Add, which appends
/// them to the hooks in your config, or in the picked project's .conclave/settings.json.
struct HookImportSheet: View {
    let hub: HubModel
    var cwd: String? = nil
    /// The scope's hooks now: false is your config, true the project.
    let base: (Bool) -> JSONObject
    let save: (JSONObject, String, Bool) async -> String?
    @Environment(\.dismiss) private var dismiss
    @State private var from = "codex"
    @State private var project = false
    @State private var preview: HookImportResult?
    @State private var busy = false
    @State private var err: String?

    var body: some View {
        let n = preview.map { HookEdit.count($0.hooks) } ?? 0
        NavigationStack {
            Form {
                Section {
                    Picker("From", selection: $from) { Text("Codex").tag("codex"); Text("Gemini CLI").tag("gemini") }.pickerStyle(.segmented)
                    if cwd != nil {
                        Picker("Add to", selection: $project) { Text("Your config").tag(false); Text("This project").tag(true) }.pickerStyle(.segmented)
                    }
                } footer: { Text("Nothing is saved until you add them.") }
                if busy && preview == nil { Section { LoadingLine(text: "Reading the hooks") } }
                if let p = preview {
                    Section(n == 0 ? "No hooks found" : n == 1 ? "1 handler" : "\(n) handlers") {
                        ForEach(p.hooks.keys.sorted(), id: \.self) { e in
                            ForEach(Array((p.hooks[e]?.array ?? []).enumerated()), id: \.offset) { _, g in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(e + (g.object?["matcher"]?.string.map { ", matches \($0)" } ?? "")).font(.sans(13, .medium))
                                    ForEach(Array((g.object?["hooks"]?.array ?? []).enumerated()), id: \.offset) { _, h in
                                        Text(h.object?["command"]?.string ?? h.object?["prompt"]?.string ?? "").font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(3)
                                    }
                                }
                            }
                        }
                    }
                    if let s = p.skipped, !s.isEmpty { Section("Left out") { ForEach(s, id: \.self) { Text($0).font(.sans(12.5)) } } }
                    if let s = p.notes, !s.isEmpty { Section("Notes") { ForEach(s, id: \.self) { Text($0).font(.sans(12.5)) } } }
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Import hooks").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(n == 0 ? "Add" : n == 1 ? "Add 1 handler" : "Add \(n) handlers") { Task { await add() } }.disabled(busy || n == 0)
                }
            }
            .task(id: from) { await read() }
        }
    }

    private func read() async {
        busy = true
        preview = nil
        defer { busy = false }
        do { preview = try await hub.client.importHooks(from: from, cwd: cwd); err = nil } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func add() async {
        guard let p = preview else { return }
        busy = true
        defer { busy = false }
        let n = HookEdit.count(p.hooks)
        if let e = await save(HookEdit.merge(base(project), p.hooks), n == 1 ? "1 hook added." : "\(n) hooks added.", project) { err = e } else { dismiss() }
    }
}

/// Try the hooks of one event with a sample input (web hooks/TestRunner.tsx): what each handler did and
/// what the model would see. Nothing reaches a session.
struct HookTestSheet: View {
    let hub: HubModel
    let events: [HookEvent]
    let cwd: String?
    @Environment(\.dismiss) private var dismiss
    @State private var event: String
    @State private var value: String
    @State private var input: String
    @State private var result: HookTestResult?

    /// A recipe's "Try it" opens this with its first test's event, sample input and matcher value.
    init(hub: HubModel, events: [HookEvent], cwd: String? = nil, event: String = "PreToolUse", value: String = "Bash", input: String = #"{"tool_name":"Bash","tool_input":{"command":"ls"}}"#) {
        self.hub = hub
        self.events = events
        self.cwd = cwd
        _event = State(initialValue: event)
        _value = State(initialValue: value)
        _input = State(initialValue: input)
    }
    @State private var busy = false
    @State private var err: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Event", selection: $event) { ForEach(events) { Text($0.event).tag($0.event) } }
                    if let m = events.first(where: { $0.event == event })?.matcherValue {
                        TextField(m.prefix(1).uppercased() + m.dropFirst(), text: $value).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                } footer: {
                    Text(cwd.map { "In project \(ExtProject.shortPath($0))." } ?? "No project picked: user, Claude Code and plugin hooks only.")
                }
                Section("Sample input (JSON)") {
                    TextField("{}", text: $input, axis: .vertical).font(.mono(12.5)).lineLimit(3...10).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if let r = result { resultSection(r) }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Test hooks").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(busy ? "Running" : "Run") { Task { await run() } }.disabled(busy) }
            }
        }
    }

    @ViewBuilder private func resultSection(_ r: HookTestResult) -> some View {
        Section(r.blocked ? "Blocked" : "Allowed") {
            if let w = r.modelWouldSee, !w.isEmpty { Text(w).font(.sans(13)) }
            if let reason = r.reason { Text(reason).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if (r.trace ?? []).isEmpty { Text("No handler matched.").font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            ForEach(Array((r.trace ?? []).enumerated()), id: \.offset) { _, t in
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(t.label).font(.mono(12)).lineLimit(2)
                        Spacer()
                        Text(t.result + (t.exitCode.map { ", exit \($0)" } ?? "")).font(.sans(12, .medium)).foregroundStyle(["deny", "block", "error", "timeout"].contains(t.result) ? Tone.fault : Tone.fg3)
                    }
                    if let o = t.stderr ?? t.stdout, !o.isEmpty { Text(o).font(.mono(11.5)).foregroundStyle(Tone.fg2).lineLimit(6) }
                    if let n = t.note { Text(n).font(.sans(12)).foregroundStyle(Tone.fg3) }
                }
            }
        }
    }

    private func run() async {
        guard let data = input.data(using: .utf8), let v = try? JSONDecoder().decode(JSONValue.self, from: data), let obj = v.object else {
            err = "The sample input is not a JSON object."
            return
        }
        busy = true
        defer { busy = false }
        do {
            result = try await hub.client.testHook(event: event, input: obj, matcherValue: value, cwd: cwd)
            err = nil
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// Sync to other CLIs (web Sources.tsx SyncSection): copy your skills and agents into each CLI's own
/// folders on a device. Preview lists the files first; Conclave only overwrites the files it made.
struct CliSyncSection: View {
    let hub: HubModel
    @State private var device = "local"
    @State private var clis: Set<String> = ["claude"]
    @State private var result: SyncClisResult?
    @State private var busy: String?
    @State private var err: String?

    var body: some View {
        CardSection(title: "Sync to other CLIs", note: "Copies the skills and agents you made in Conclave into each CLI's own folders on a device. Conclave only overwrites files it created: each copy gets a .conclave-managed marker.") {
            VStack(alignment: .leading, spacing: 10) {
                Picker("Device", selection: $device) {
                    Text("The hub").tag("local")
                    ForEach(hub.devices.filter { $0.id != "local" }) { d in Text(d.name + (d.online ? "" : ", offline")).tag(d.id) }
                }
                .pickerStyle(.menu).tint(Tone.fg)
                ForEach(ExtensionOverviewWords.otherClis, id: \.cli) { c in
                    Toggle(c.label, isOn: Binding(get: { clis.contains(c.cli) }, set: { if $0 { clis.insert(c.cli) } else { clis.remove(c.cli) } })).font(.sans(13.5))
                }
                HStack(spacing: 8) {
                    Button(busy == "preview" ? "Listing" : "Preview") { Task { await run(true) } }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil || clis.isEmpty)
                    Button(busy == "sync" ? "Syncing" : "Sync") { Task { await run(false) } }.buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil || clis.isEmpty)
                }
                if let r = result {
                    let n = r.written.count
                    Text(r.dryRun == true ? "Would write \(n == 1 ? "1 file" : "\(n) files")." : "Wrote \(n == 1 ? "1 file" : "\(n) files").").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg)
                    ForEach(r.written.prefix(40), id: \.self) { Text($0).font(.mono(11.5)).foregroundStyle(Tone.fg2).lineLimit(1).truncationMode(.middle) }
                }
                if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(14)
        }
        .onChange(of: device) { result = nil; err = nil }
    }

    private func run(_ dry: Bool) async {
        busy = dry ? "preview" : "sync"
        defer { busy = nil }
        do {
            result = try await hub.client.syncClis(device: device == "local" ? nil : device, only: ExtensionOverviewWords.otherClis.map(\.cli).filter(clis.contains), dryRun: dry)
            err = nil
        } catch {
            let m = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            err = m.lowercased().contains("offline") ? "That device is offline. Start the Conclave daemon there, or pick another device." : "Could not sync. " + m
            result = nil
        }
    }
}

/// Extensions > Tools, Test a call (web extensions/Tools.tsx TestForm): the permission check a session runs
/// for one call, with the picked project's rules, an agent and a mode. Nothing is executed.
struct ToolCheckTab: View {
    let hub: HubModel
    var cwd: String? = nil
    @State private var tools: [ToolInfo] = []
    @State private var tool = "Bash"
    @State private var agent = ""
    @State private var mode = "default"
    @State private var command = "git push origin main"
    @State private var json = ""
    @State private var busy = false
    @State private var err: String?
    /// `key`: the call it answers; it shows only while the form still asks that call.
    @State private var result: (key: String, tool: String, r: ToolCheckResult)?

    private var key: String { ToolCheckWords.key(tool: tool, command: command, json: json, agent: agent, mode: mode, cwd: cwd) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Runs the same permission check a session runs, with the rules for \(cwd.map { ExtProject.shortPath($0) } ?? "no project"). Nothing is executed.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            CardSection(title: "Test a call") {
                CardRow(label: "Tool") {
                    Picker("Tool", selection: $tool) {
                        ForEach(tools.isEmpty ? ["Bash"] : tools.map(\.name), id: \.self) { Text($0).tag($0) }
                    }
                    .pickerStyle(.menu).tint(Tone.fg)
                }
                CardRow(label: "Agent", detail: "Its tools list, rules and mode apply.") {
                    Picker("Agent", selection: $agent) {
                        Text("No agent").tag("")
                        ForEach(hub.agents.map(\.name), id: \.self) { Text($0).tag($0) }
                    }
                    .pickerStyle(.menu).tint(Tone.fg)
                }
                CardRow(label: "Mode") {
                    Picker("Permission mode", selection: $mode) { ForEach(ToolCheckWords.modes, id: \.self) { Text($0).tag($0) } }
                        .pickerStyle(.menu).tint(Tone.fg)
                }
                VStack(alignment: .leading, spacing: 6) {
                    if tool == "Bash" {
                        TextField("git push origin main", text: $command).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                        HStack(spacing: 10) {
                            Text("Try").font(.sans(12)).foregroundStyle(Tone.fg3)
                            ForEach(ToolCheckWords.examples, id: \.self) { x in
                                Button(x) { command = x }.font(.mono(12)).foregroundStyle(Tone.fg2).buttonStyle(.plain)
                            }
                        }
                    } else {
                        TextField("{} JSON, as the model would send it", text: $json, axis: .vertical).font(.mono(12.5)).lineLimit(3...10)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            Button(busy ? "Checking" : "Check") { Task { await check() } }
                .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy)
                .accessibilityIdentifier("tool-check")
            if let err { Text(err).font(.sans(13)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
            if let result, result.key == key {
                CardSection(title: ToolCheckWords.word(result.r)) {
                    ForEach(ToolCheckWords.lines(result.r, tool: result.tool), id: \.0) { l in CardRow(label: l.0, detail: l.1) { EmptyView() } }
                }
            }
        }
        // a result belongs to the call, agent, mode and folder it was checked with
        .onChange(of: tool) { result = nil; err = nil }
        .onChange(of: agent) { result = nil }
        .onChange(of: mode) { result = nil }
        .task(id: cwd) {
            result = nil
            await hub.loadAgents()
            tools = (try? await hub.client.tools()) ?? tools
        }
    }

    private func check() async {
        let input: JSONObject
        switch ToolCheckWords.input(tool: tool, command: command, json: json) {
        case .success(let v): input = v
        case .failure(let e): result = nil; err = e.message; return
        }
        let asked = key
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.checkTool(tool, input: input, agent: agent, mode: mode, cwd: cwd)
            // the form moved on while the hub answered: that answer is for another call
            guard asked == key else { return }
            result = (asked, tool, r)
            err = nil
        } catch {
            guard asked == key else { return }
            result = nil
            err = "Could not check the call. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
