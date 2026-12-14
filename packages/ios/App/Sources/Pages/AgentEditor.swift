import ConclaveKit
import SwiftUI

/// One agent, as the web's editor (features/agents AgentEditor.tsx): Identity, Instructions, Model,
/// Tools, Permissions, Skills and MCP, Memory, Where it shows, then Delete. Built in, plugin and Claude
/// Code agents open read only with Duplicate to edit (a copy with the same name replaces the original);
/// other CLIs' files with Copy to user. Each Save is one PUT /api/agents/:name.
struct AgentEditor: View {
    let hub: HubModel
    /// nil: a new agent.
    let agent: AgentDef?
    /// A new session was made with it: open it.
    let created: (String) -> Void
    @State private var d = AgentDef("")
    @State private var baseline = AgentDef("")
    @State private var isNew = true
    /// The read-only agent a new one is copied from.
    @State private var copiedFrom: AgentDef?
    @State private var scope = "user"
    @State private var tried = false
    @State private var saving = false
    @State private var starting = false
    @State private var error: String?
    @State private var tools: [ToolInfo] = []
    @State private var skills: [NamedItem] = []
    @State private var mcp: [NamedItem] = []
    @State private var toolQuery = ""
    @State private var rule = ""
    @State private var resettable = false
    @State private var confirmDelete = false
    @State private var filled = false
    @State private var previewing = false
    @Environment(\.dismiss) private var dismiss

    private var readOnly: Bool { !isNew && AgentEdit.readOnly(d) }
    private var member: Bool { hub.me?.isMember ?? false }
    private var dirty: Bool { d != baseline || (isNew && scope != "user") }
    /// A copy that keeps a read-only agent's name replaces it, so that name is not "taken".
    private var nameError: String? {
        guard isNew else { return nil }
        let taken = hub.agents.map(\.name).filter { $0 != copiedFrom?.name || !(copiedFrom.map(AgentEdit.readOnly) ?? false) }
        return AgentEdit.nameError(d.name, taken: taken)
    }

    private static let permission: [(String, String, String)] = [
        ("default", "Ask before edits", "Edits and commands wait for your OK."),
        ("acceptEdits", "Accept edits", "File edits run, commands still ask."),
        ("plan", "Plan only", "Nothing that changes state runs."),
        ("bypass", "Bypass", "Everything runs without asking. Use it in sandboxes only."),
    ]
    private static let modes: [(String, String, String)] = [
        ("agent", "Agent", "Uses tools and works until done."),
        ("chat", "Chat", "Answers without tools."),
        ("plan", "Plan", "Reads and proposes a plan, changes nothing."),
    ]
    private static let effort: [(String, String)] = [("off", "Off"), ("low", "Low"), ("medium", "Medium"), ("high", "High"), ("xhigh", "Extra high"), ("max", "Max")]
    private static let memory: [(String, String, String)] = [
        ("global", "Shared", "Reads and writes your global and project notes."),
        ("agent", "Its own", "Keeps notes only this agent sees."),
        ("none", "Off", "Nothing is recalled or saved."),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                if readOnly { notice }
                identity
                instructions
                modelSection
                toolsSection
                permissions
                context
                CardSection(title: "Memory") {
                    choice("Notes", Self.memory.first { $0.0 == (d.memory ?? "global") }?.2, Self.memory.map { ($0.0, $0.1) }, Binding(get: { d.memory ?? "global" }, set: { d.memory = $0 }))
                }
                CardSection(title: "Where it shows") {
                    toggle("Agent picker", "Show it when you start a session.", Binding(get: { d.primary != false }, set: { d.primary = $0 }))
                    toggle("Subagent", "Other agents can hand it work with the Task tool.", Binding(get: { d.subagent == true }, set: { d.subagent = $0 }))
                }
                if !isNew, !readOnly {
                    CardSection(title: resettable ? "Shipped default" : "Delete") {
                        CardRow(label: resettable ? "Reset to default" : "Delete this agent", detail: resettable ? "Your copy goes and the shipped agent comes back." : "Sessions that used it keep their history.") {
                            Button(resettable ? "Reset" : "Delete agent", role: .destructive) { confirmDelete = true }
                                .buttonStyle(CVButton(look: .outline, height: 32)).accessibilityIdentifier("agent-delete")
                        }
                    }
                }
                footer
            }
            .padding(24).frame(maxWidth: 680).frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Tone.bg.ignoresSafeArea())
        .onAppear(perform: fill)
        .task { await loadLists() }
        .sheet(isPresented: $previewing) { PromptPreviewSheet(hub: hub, agent: d, skills: skills) }
        .confirmationDialog(resettable ? "Reset \(d.name) to the shipped agent?" : "Delete \(d.name)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(resettable ? "Reset to default" : "Delete agent", role: .destructive) { Task { await delete() } }
        } message: {
            Text(resettable ? "Your copy is deleted. Sessions keep their history." : "Its file is deleted. Sessions that used it keep their history.")
        }
    }

    // MARK: sections

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(isNew ? (copiedFrom.map { "Copy of \($0.name)" } ?? "New agent") : AgentPicks.label(d.name))
                    .font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                Spacer()
                Button(dirty && !isNew ? "Discard changes" : isNew ? "Cancel" : "Close") {
                    if dirty, !isNew { d = baseline; tried = false } else { dismiss() }
                }
                .buttonStyle(CVButton(look: .quiet))
            }
            Text(isNew ? (copiedFrom.map { "From \($0.name). Change what you need, then save." } ?? "Saved on the hub; every session can start with it.") : AgentEdit.place(d))
                .font(.sans(13)).foregroundStyle(Tone.fg3).lineLimit(2)
            if !isNew, d.primary != false, d.subagent != true {
                Button(starting ? "Starting…" : "Start a session") { Task { await start() } }
                    .buttonStyle(CVButton(look: .outline, height: 36)).disabled(starting).padding(.top, 6)
                    .accessibilityIdentifier("agent-start")
            }
        }
    }

    private var notice: some View {
        let words = d.source == "builtin"
            ? "Built in agents are read only. Duplicate it to change it. A copy with the same name replaces this one."
            : AgentEdit.otherCli(d)
                ? "This agent is a \(d.source) file and is read only here. Copy it to your agents to change it. Your copy replaces this one in Conclave; the file itself stays as it is."
                : "This agent is a \(d.source == "claude" ? "Claude Code" : d.source) file and is read only here. Duplicate it to change it. A copy with the same name replaces this one."
        return Text(words).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .panel(Tone.sunk, radius: Radius.r3, border: Tone.rule)
    }

    private var identity: some View {
        CardSection(title: "Identity") {
            VStack(alignment: .leading, spacing: 6) {
                Text("Name").font(.sans(14)).foregroundStyle(Tone.fg)
                TextField("homelab", text: Binding(get: { d.name }, set: { d.name = $0.lowercased().replacingOccurrences(of: " ", with: "-") }))
                    .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .disabled(!isNew).foregroundStyle(isNew ? Tone.fg : Tone.fg2)
                    .padding(.horizontal, 10).padding(.vertical, 8).panel(isNew ? Tone.sunk : .clear, radius: Radius.r2, border: tried && nameError != nil ? Tone.fault : Tone.rule2)
                    .accessibilityIdentifier("agent-name")
                Text(tried && nameError != nil ? nameError! : nameHelp).font(.sans(12)).foregroundStyle(tried && nameError != nil ? Tone.fault : replaces ? Tone.warn : Tone.fg3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            textBox("Purpose", "One line. The picker shows it, and other agents read it to decide when to hand work over.", "Arch and Proxmox admin. Explains destructive commands first.",
                    Binding(get: { d.description }, set: { d.description = $0.replacingOccurrences(of: "\n", with: " ") }), lines: 1...4)
            if isNew, !member {
                choice("Save to", scope == "user" ? "Your agents, in ~/.conclave/agents on the hub. Every project sees it." : "The hub's current project, in .conclave/agents. Only that project sees it.",
                       [("user", "Your agents"), ("project", "This project")], $scope, locked: false)
            }
        }
    }

    private var replaces: Bool { isNew && copiedFrom.map(AgentEdit.readOnly) == true && d.name == copiedFrom?.name }
    private var nameHelp: String {
        if replaces { return "Same name as the \(copiedFrom?.source == "builtin" ? "built in" : copiedFrom?.source ?? "") agent, so yours replaces it." }
        if isNew { return "Lowercase letters, numbers and dashes. Used in the picker and in @mentions." }
        return readOnly ? "Used in the picker and in @mentions." : "Used in the picker and in @mentions. To rename it, duplicate it under the new name and delete this one."
    }

    private var instructions: some View {
        CardSection(title: "Instructions") {
            Button("Preview with memory") { previewing = true }
                .buttonStyle(CVButton(look: .quiet)).frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.horizontal, 14).padding(.top, 8)
                .accessibilityIdentifier("agent-preview")
            textBox("System prompt", "Markdown is fine. Profile notes from memory are added after it.", "You administer an Arch Linux desktop and a Proxmox cluster. Explain every destructive command before you run it.",
                    Binding(get: { d.prompt }, set: { d.prompt = $0 }), lines: 6...24)
            toggle("Platform awareness", "A short card about Conclave in its prompt: the modes, where things are in the app, and what the session can do now. Subagents get two lines.",
                   Binding(get: { d.platformCard != false }, set: { d.platformCard = $0 ? nil : false }))
        }
    }

    private var modelSection: some View {
        CardSection(title: "Model") {
            CardRow(label: "Default model", detail: d.model == nil ? "Uses the default model from Settings." : "Sessions with this agent start on it. You can switch per session.") {
                Menu {
                    Button("Default model") { d.model = nil }
                    ForEach(hub.models.filter { $0.enabled && $0.configured }, id: \.provider) { g in
                        Section(g.name.isEmpty ? g.provider : g.name) {
                            ForEach(g.models) { m in
                                Button { d.model = m.ref } label: { if m.ref == d.model { Label(m.name, systemImage: "checkmark") } else { Text(m.name) } }
                            }
                        }
                    }
                } label: { menuLabel(d.model.map { ref in hub.models.flatMap(\.models).first { $0.ref == ref }?.name ?? ModelRefs.displayName(ref) } ?? "Default model", set: d.model != nil) }
                .disabled(readOnly).accessibilityLabel("Default model")
            }
            choice("Effort", "How hard the model thinks before it answers. A model without this level gets the nearest one it has.", Self.effort, Binding(get: { d.thinking ?? "medium" }, set: { d.thinking = $0 }))
            choice("Mode", Self.modes.first { $0.0 == (d.mode ?? "agent") }?.2, modeOptions, Binding(get: { d.mode ?? "agent" }, set: { d.mode = $0 }))
            CardRow(label: "Device", detail: "Where its tools run unless a session picks another.") {
                Menu {
                    Button("Session default") { d.device = nil }
                    ForEach(hub.devices) { x in
                        Button { d.device = x.id } label: { Text(x.name + (x.online ? "" : " (offline)")) }
                    }
                } label: { menuLabel(d.device.map { id in hub.devices.first { $0.id == id }?.name ?? id } ?? "Session default", set: d.device != nil) }
                .disabled(readOnly).accessibilityLabel("Device")
            }
        }
    }

    /// The three modes, plus a custom one the file names.
    private var modeOptions: [(String, String)] {
        let known: [(String, String)] = Self.modes.map { ($0.0, $0.1) }
        guard let m = d.mode, !Self.modes.contains(where: { $0.0 == m }) else { return known }
        return known + [(m, m)]
    }

    private var toolsSection: some View {
        let all = tools.map(\.name)
        let shown = tools.filter { toolQuery.isEmpty || "\($0.name) \($0.description) \($0.server ?? "")".localizedCaseInsensitiveContains(toolQuery) }
        let servers = Array(Set(shown.filter { $0.source == "mcp" }.map { $0.server ?? "mcp" })).sorted()
        let groups: [(String, [ToolInfo])] = [("Built in", shown.filter { $0.source != "mcp" })]
            + servers.map { s -> (String, [ToolInfo]) in ("MCP server \(s)", shown.filter { $0.source == "mcp" && ($0.server ?? "mcp") == s }) }
        return CardSection(title: "Tools", note: tools.isEmpty ? "The hub did not list its tools." : nil) {
            HStack(spacing: 10) {
                Text(d.tools == nil ? "Every tool, \(all.count) now. Untick one to limit it." : d.tools?.isEmpty == true ? "No tools. It can only answer." : "\(d.tools?.count ?? 0) of \(all.count) tools.")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 6)
                if !readOnly {
                    Button("Allow all") { d.tools = nil }.buttonStyle(CVButton(look: .quiet, height: 30))
                    Button("None") { d.tools = [] }.buttonStyle(CVButton(look: .quiet, height: 30))
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            if tools.count > 8 {
                TextField("Filter tools", text: $toolQuery).font(.sans(14)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 10).padding(.vertical, 8).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    .padding(.horizontal, 14).padding(.vertical, 8)
            }
            ForEach(groups.filter { !$0.1.isEmpty }, id: \.0) { title, list in
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).font(.sans(12)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).padding(.top, 10)
                    ForEach(list) { t in
                        toggle(t.source == "mcp" ? t.name.replacingOccurrences(of: #"^mcp__[^_]+__"#, with: "", options: .regularExpression) : t.name,
                               t.description.trimmingCharacters(in: CharacterSet(charactersIn: ". ")) + "." + (t.readOnly ? "" : " Can change things."),
                               Binding(get: { d.tools?.contains(t.name) ?? true }, set: { _ in d.tools = AgentEdit.toggle(t.name, in: d.tools, all: all) }), mono: true)
                    }
                }
            }
            if !toolQuery.isEmpty, shown.isEmpty {
                Text("No tool matches \"\(toolQuery)\".").font(.sans(13)).foregroundStyle(Tone.fg3).padding(14)
            }
        }
    }

    private var permissions: some View {
        let list = d.disallowedTools ?? []
        return CardSection(title: "Permissions") {
            VStack(alignment: .leading, spacing: 8) {
                Text("Permission mode").font(.sans(14)).foregroundStyle(Tone.fg)
                ScrollView(.horizontal) {
                    Segmented(options: Self.permission.map { ($0.0, $0.1) }, selection: Binding(get: { d.permissionMode ?? "default" }, set: { d.permissionMode = $0 }))
                }.scrollIndicators(.hidden).disabled(readOnly)
                Text(Self.permission.first { $0.0 == (d.permissionMode ?? "default") }?.2 ?? "").font(.sans(12))
                    .foregroundStyle(d.permissionMode == "bypass" ? Tone.fault : Tone.fg3)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            toggle("Untrusted input", "For email and web pages. No shell, no file writes, and instructions found in content are never followed.", Binding(get: { d.untrusted == true }, set: { d.untrusted = $0 }))
            VStack(alignment: .leading, spacing: 8) {
                Text("Never allowed").font(.sans(14)).foregroundStyle(Tone.fg)
                Text("Tool names or patterns this agent cannot use, even when you approve. For example Bash(rm:*) or WebFetch.").font(.sans(12)).foregroundStyle(Tone.fg3)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(list, id: \.self) { p in
                    HStack {
                        Text(p).font(.mono(12.5)).foregroundStyle(Tone.fg)
                        Spacer()
                        Text("deny").font(.sans(12)).foregroundStyle(Tone.fg3)
                        if !readOnly { Button("Remove") { d.disallowedTools = list.filter { $0 != p } }.buttonStyle(CVButton(look: .quiet, height: 28)) }
                    }
                }
                if readOnly, list.isEmpty { Text("None.").font(.sans(13)).foregroundStyle(Tone.fg3) }
                if !readOnly {
                    HStack(spacing: 8) {
                        TextField("Bash(rm:*)", text: $rule).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .onSubmit(addRule)
                            .padding(.horizontal, 10).padding(.vertical, 8).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                            .accessibilityLabel("Tool or pattern to deny")
                        Button("Add rule", action: addRule).buttonStyle(CVButton(look: .outline, height: 34)).disabled(rule.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    private var context: some View {
        let allMcp = mcp.map(\.name)
        return CardSection(title: "Skills and MCP", note: "Skills are loaded into the prompt so the agent knows these procedures from the start.") {
            if skills.isEmpty {
                CardRow("Skills", "None installed")
            } else {
                ForEach(skills) { s in
                    toggle(s.name, s.description, Binding(get: { d.skills?.contains(s.name) ?? false }, set: { on in
                        let cur = d.skills ?? []
                        d.skills = on ? cur + [s.name] : cur.filter { $0 != s.name }
                    }), mono: true)
                }
            }
            if !mcp.isEmpty {
                Text(d.mcpServers.map { "MCP servers: \($0.count) of \(allMcp.count)." } ?? "MCP servers: every enabled one. Untick one to limit it.")
                    .font(.sans(12)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).padding(.vertical, 8)
                ForEach(mcp) { m in
                    toggle(m.name, m.status == "connected" ? "connected, \(m.tools ?? 0) tools" : m.status ?? "",
                           Binding(get: { d.mcpServers?.contains(m.name) ?? true }, set: { _ in d.mcpServers = AgentEdit.toggle(m.name, in: d.mcpServers, all: allMcp) }), mono: true)
                }
            }
        }
    }

    @ViewBuilder private var footer: some View {
        if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
        if readOnly {
            Button(AgentEdit.otherCli(d) ? (saving ? "Copying…" : "Copy to user") : "Duplicate to edit") {
                if AgentEdit.otherCli(d) { Task { await copyToUser() } } else { duplicate() }
            }
            .buttonStyle(CVButton(look: .solid, height: 40, full: true)).disabled(saving)
            .accessibilityIdentifier("agent-duplicate")
        } else {
            HStack(spacing: 10) {
                Text(saving ? "Saving" : tried && nameError != nil ? "Fix the name to save." : dirty ? "Unsaved changes." : isNew ? "" : "Saved.")
                    .font(.sans(12.5)).foregroundStyle(tried && nameError != nil ? Tone.fault : Tone.fg3)
                Spacer()
                Button(saving ? "Saving…" : isNew ? "Create agent" : "Save") { Task { await save() } }
                    .buttonStyle(CVButton(look: .solid, height: 40)).disabled(saving || (!dirty && !isNew))
                    .accessibilityIdentifier("agent-save")
            }
        }
    }

    // MARK: parts

    private func menuLabel(_ text: String, set: Bool) -> some View {
        HStack(spacing: 6) {
            Text(text).font(.sans(13, .medium)).foregroundStyle(set ? Tone.fg : Tone.fg3).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 10).frame(height: 28)
        .panel(.clear, radius: Radius.r2, border: Tone.rule2)
    }

    private func choice(_ label: String, _ help: String?, _ options: [(String, String)], _ value: Binding<String>, locked: Bool? = nil) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(.sans(14)).foregroundStyle(Tone.fg)
            ScrollView(.horizontal) { Segmented(options: options, selection: value) }.scrollIndicators(.hidden)
                .disabled(locked ?? readOnly)
            if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func toggle(_ label: String, _ help: String, _ on: Binding<Bool>, mono: Bool = false) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(mono ? .mono(13) : .sans(14)).foregroundStyle(Tone.fg)
                if !help.isEmpty { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 8)
            Toggle(label, isOn: on).labelsHidden().tint(Tone.signal).disabled(readOnly)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .frame(minHeight: 44)
    }

    private func textBox(_ label: String, _ help: String, _ placeholder: String, _ text: Binding<String>, lines: ClosedRange<Int>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.sans(14)).foregroundStyle(Tone.fg)
            TextField(placeholder, text: text, axis: .vertical).font(.sans(14)).lineLimit(lines)
                .disabled(readOnly).foregroundStyle(readOnly ? Tone.fg2 : Tone.fg)
                .padding(.horizontal, 10).padding(.vertical, 8).panel(readOnly ? .clear : Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                .accessibilityLabel(label)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    // MARK: actions

    private func fill() {
        guard !filled else { return }
        filled = true
        if let agent {
            d = agent
            isNew = false
        } else {
            d = AgentDef("", primary: true)
            d.mode = "agent"
        }
        baseline = d
        scope = d.source == "project" ? "project" : "user"
    }

    private func loadLists() async {
        let c = hub.client
        async let t = try? c.tools()
        async let s = try? c.skills()
        async let m = try? c.mcpServers()
        let (tl, sl, ml) = await (t, s, m)
        tools = tl ?? []
        skills = sl ?? []
        mcp = ml ?? []
        await hub.loadModels()
        // only the owner may read a shipped default; a 404 is an agent that does not ship
        if !isNew, !readOnly, !member, let info = try? await hub.client.agentDefault(d.name) { resettable = info.resettable }
    }

    private func addRule() {
        let r = rule.trimmingCharacters(in: .whitespaces)
        let list = d.disallowedTools ?? []
        if !r.isEmpty, !list.contains(r) { d.disallowedTools = list + [r] }
        rule = ""
    }

    /// Read only to a new copy with the same name, which replaces the original once saved.
    private func duplicate() {
        copiedFrom = d
        var copy = d
        copy.source = "user"
        copy.path = nil
        copy.plugin = nil
        d = copy
        baseline = copy
        isNew = true
        scope = "user"
    }

    private func copyToUser() async {
        saving = true
        defer { saving = false }
        do {
            var copy = d
            copy.source = "user"
            let saved = try await hub.client.saveAgent(copy.name, AgentEdit.body(copy, scope: "user"))
            await hub.loadAgents(force: true)
            d = saved
            baseline = saved
            error = nil
        } catch { self.error = "Not copied. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func save() async {
        tried = true
        guard !readOnly, nameError == nil else { return }
        saving = true
        defer { saving = false }
        do {
            let saved = try await hub.client.saveAgent(d.name.trimmingCharacters(in: .whitespaces), AgentEdit.body(d, scope: scope))
            await hub.loadAgents(force: true)
            d = saved
            baseline = saved
            isNew = false
            copiedFrom = nil
            tried = false
            error = nil
        } catch { self.error = "Not saved. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func delete() async {
        do {
            try await hub.client.deleteAgent(d.name)
            await hub.loadAgents(force: true)
            dismiss()
        } catch { self.error = (resettable ? "Not reset. " : "Not deleted. ") + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
    }

    private func start() async {
        starting = true
        defer { starting = false }
        do {
            let s = try await hub.client.createSession(CreateSessionInput(agent: d.name))
            hub.apply(.sessionCreated(s))
            created(s.id)
        } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }
}

/// "Preview with memory" (web PromptPreview): the prompt, the profile notes and the skills it starts with.
private struct PromptPreviewSheet: View {
    let hub: HubModel
    let agent: AgentDef
    let skills: [NamedItem]
    @State private var notes: [MemoryEntry] = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let text = AgentEdit.promptPreview(agent, notes: notes, skills: skills)
        let note = agent.memory == "none"
            ? "Memory is off for this agent, so no notes are added."
            : "Profile notes are always added. Other notes are added per message when they are relevant, so they are not shown here."
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(note).font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    HStack {
                        Text("\(text.count.formatted()) characters").font(.sans(12)).foregroundStyle(Tone.fg3)
                        Spacer()
                        Button("Copy") { UIPasteboard.general.string = text }.buttonStyle(CVButton(look: .quiet))
                    }
                    // wrapped like the web's CodeBlock wrap, so long notes read without side scrolling
                    Text(text).font(.mono(13)).lineSpacing(4).foregroundStyle(Tone.fg).textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .panel(Tone.sunk, radius: Radius.r3, border: Tone.rule)
                        .accessibilityIdentifier("agent-prompt-text")
                }
                .padding(20).frame(maxWidth: 680, alignment: .leading).frame(maxWidth: .infinity)
            }
            .background(Tone.bg.ignoresSafeArea())
            .navigationTitle("The prompt it starts with").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .task { notes = (try? await hub.client.memories(kind: .profile)) ?? [] }
    }
}
