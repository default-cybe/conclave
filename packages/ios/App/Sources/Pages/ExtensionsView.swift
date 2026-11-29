import ConclaveKit
import SwiftUI

/// Extensions (web features/extensions): what changes what an agent can do. Four sections, as on the web:
/// MCP servers (status, on or off, Restart, Remove, Add), Skills (the ones agents wrote can be turned
/// off or deleted), Plugins (on or off, hooks on or off, Remove, Install) and Hooks (each event with its
/// groups, read only: their scripts are edited in the settings file or on the web). Discover, Commands
/// and Sources stay on the web.
struct ExtensionsView: View {
    let hub: HubModel
    // -extTab plugins opens a section (screenshots)
    @State private var tab = UserDefaults.standard.string(forKey: "extTab") ?? "mcp"
    @State private var mcp: [McpServer]?
    @State private var skills: [SkillInfo] = []
    @State private var learned: [LearnedSkill] = []
    @State private var plugins: [PluginInfo] = []
    @State private var hooks: [HookEvent] = []
    @State private var line: String?
    @State private var busy: String?
    @State private var adding = false
    @State private var installing = false
    @State private var source = ""
    @State private var removing: (kind: String, name: String)?

    var body: some View {
        Page(title: "Extensions", sub: "What agents can do beyond the built-in tools") {
            Segmented(options: [("mcp", "MCP servers"), ("skills", "Skills"), ("plugins", "Plugins"), ("hooks", "Hooks")], selection: $tab).fixedSize()
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            switch tab {
            case "skills": skillsTab
            case "plugins": pluginsTab
            case "hooks": hooksTab
            default: mcpTab
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .sheet(isPresented: $adding) { AddMcpServer(hub: hub) { await load() } }
        .alert("Install a plugin", isPresented: $installing) {
            TextField("hookify@claude-plugins-official", text: $source).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Install") { Task { await install() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("A git address, a marketplace ref such as hookify@claude-plugins-official, or a folder on the hub.") }
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Remove", role: .destructive) { if let r = removing { Task { await remove(r.kind, r.name) } } }
        }
    }

    @ViewBuilder private var mcpTab: some View {
        Text("MCP servers give agents extra tools, such as your notes, GitHub or a homelab API. Each tool appears as mcp__server__tool.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        if let mcp {
            CardSection(title: "Servers", note: mcp.isEmpty ? "No servers yet." : nil) {
                ForEach(mcp) { s in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                                Text(ExtensionWords.mcpLine(s)).font(.sans(12.5)).foregroundStyle(s.status == "failed" ? Tone.fault : Tone.fg3).fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer(minLength: 8)
                            Toggle(s.name, isOn: Binding(get: { s.enabled }, set: { v in Task { await run("mcp-\(s.name)") { try await hub.client.setMcpEnabled(s.name, v) } } }))
                                .labelsHidden().tint(Tone.signal).disabled(busy != nil || s.origin == "plugin")
                        }
                        HStack(spacing: 8) {
                            Button("Restart") { Task { await run("restart-\(s.name)") { try await hub.client.restartMcp(s.name) } } }
                                .buttonStyle(CVButton(look: .outline, height: 28)).disabled(busy != nil || !s.enabled)
                            if s.origin != "plugin", s.origin != "project" {
                                Button("Remove") { removing = ("mcp", s.name) }.buttonStyle(CVButton(look: .quietFault, height: 28))
                            }
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
            Button("Add a server") { adding = true }.buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("mcp-add")
        } else {
            LoadingLine(text: "Reading the servers")
        }
    }

    @ViewBuilder private var skillsTab: some View {
        Text("A skill is a folder of instructions an agent loads when a task needs it. Only the name and description sit in the prompt until then.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        if !learned.isEmpty {
            CardSection(title: "Written by agents") {
                ForEach(learned) { s in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                            Text(s.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
                        }
                        Spacer(minLength: 8)
                        Toggle(s.name, isOn: Binding(get: { s.enabled }, set: { v in Task { await run("skill-\(s.name)") { try await hub.client.setLearnedSkill(s.name, enabled: v) } } }))
                            .labelsHidden().tint(Tone.signal).disabled(busy != nil)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .swipeActions { Button("Delete", role: .destructive) { removing = ("skill", s.name) } }
                    .contextMenu { Button("Delete", role: .destructive) { removing = ("skill", s.name) } }
                }
            }
        }
        CardSection(title: "Skills", note: skills.isEmpty ? "No skills." : nil) {
            ForEach(skills.filter { s in !learned.contains { $0.name == s.name } }) { s in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(s.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                        Text(s.plugin.map { "plugin \($0)" } ?? s.source).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                    }
                    Text(s.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    @ViewBuilder private var pluginsTab: some View {
        Text("A plugin bundles skills, commands, agents, hooks and MCP servers, in the Claude Code plugin format.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        CardSection(title: "Installed", note: plugins.isEmpty ? "No plugins yet." : nil) {
            ForEach(plugins) { p in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name + (p.version.map { " \($0)" } ?? "")).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                            if !p.description.isEmpty { Text(p.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2) }
                            if let d = p.depsCommand { Text("Its dependencies did not install. Run on the hub: \(d)").font(.mono(11.5)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true) }
                        }
                        Spacer(minLength: 8)
                        Toggle(p.name, isOn: Binding(get: { p.enabled }, set: { v in Task { await run("plugin-\(p.name)") { try await hub.client.setPlugin(p.name, ["enabled": .bool(v)]) } } }))
                            .labelsHidden().tint(Tone.signal).disabled(busy != nil)
                    }
                    HStack(spacing: 8) {
                        Button(p.hooksEnabled ? "Turn its hooks off" : "Turn its hooks on") {
                            Task { await run("hooks-\(p.name)") { try await hub.client.setPlugin(p.name, ["hooks": .bool(!p.hooksEnabled)]) } }
                        }
                        .buttonStyle(CVButton(look: .outline, height: 28)).disabled(busy != nil || !p.enabled)
                        Button("Remove") { removing = ("plugin", p.name) }.buttonStyle(CVButton(look: .quietFault, height: 28))
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
        Button("Install a plugin") { installing = true }.buttonStyle(CVButton(look: .solid, height: 32))
    }

    @ViewBuilder private var hooksTab: some View {
        Text("Hooks are your scripts that run at fixed points in a session. They can block an action, change its input, or add context. Edit them in the settings file or on the web.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        if hooks.isEmpty { EmptyLine(text: "No hooks yet.") }
        ForEach(hooks) { e in
            CardSection(title: e.event, note: e.gloss.isEmpty ? nil : e.gloss) {
                ForEach(Array(e.groups.enumerated()), id: \.offset) { _, g in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text(g.matcher.map { "Matches \($0)" } ?? "Every time").font(.sans(13, .medium)).foregroundStyle(Tone.fg)
                            Text(g.plugin.map { "plugin \($0)" } ?? g.source).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                            if !g.active { Text("Off: the folder is not trusted yet").font(.sans(11.5)).foregroundStyle(Tone.warn) }
                        }
                        ForEach(Array(g.hooks.enumerated()), id: \.offset) { _, h in
                            Text(h.what).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(3)
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    private func load() async {
        mcp = (try? await hub.client.mcpStatus()) ?? mcp ?? []
        skills = (try? await hub.client.skillList()) ?? skills
        learned = (try? await hub.client.learnedSkills()) ?? learned
        plugins = (try? await hub.client.plugins()) ?? plugins
        hooks = ((try? await hub.client.hooks()).map(ExtensionWords.usedEvents)) ?? hooks
    }

    private func run(_ key: String, _ op: () async throws -> Void) async {
        busy = key
        defer { busy = nil }
        do { try await op(); line = nil } catch { line = "Could not do that. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        await load()
    }

    private func install() async {
        let s = source.trimmingCharacters(in: .whitespaces)
        guard !s.isEmpty else { return }
        await run("install") { try await hub.client.installPlugin(s) }
        if line == nil { line = "Installed \(s)."; source = "" }
    }

    private func remove(_ kind: String, _ name: String) async {
        removing = nil
        await run("rm-\(name)") {
            switch kind {
            case "mcp": try await hub.client.removeMcpServer(name)
            case "plugin": try await hub.client.removePlugin(name)
            default: try await hub.client.deleteLearnedSkill(name)
            }
        }
    }
}

/// Add an MCP server: a name, then a command the hub runs (stdio) or an address (http).
private struct AddMcpServer: View {
    let hub: HubModel
    let done: () async -> Void
    @State private var name = ""
    @State private var kind = "stdio"
    @State private var command = ""
    @State private var url = ""
    @State private var err: String?
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Name") { TextField("github", text: $name).textInputAutocapitalization(.never).autocorrectionDisabled() }
                Section {
                    Picker("Runs as", selection: $kind) { Text("A command on the hub").tag("stdio"); Text("An address").tag("http") }.pickerStyle(.segmented)
                    if kind == "stdio" {
                        TextField("npx -y @modelcontextprotocol/server-github", text: $command).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    } else {
                        TextField("https://mcp.example.com/mcp", text: $url).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    }
                } footer: { Text("Keys it needs go in Secrets, and the config names them as ${secret:name}. Edit env and headers on the web.") }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Add a server").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(busy ? "Adding" : "Add") { Task { await add() } }.disabled(busy || !ready) }
            }
        }
    }

    private var ready: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && (kind == "stdio" ? ExtensionWords.splitCommand(command) != nil : URL(string: url.trimmingCharacters(in: .whitespaces))?.scheme != nil)
    }

    private func add() async {
        busy = true
        defer { busy = false }
        var config: JSONObject = ["type": .string(kind)]
        if kind == "stdio", let split = ExtensionWords.splitCommand(command) {
            config["command"] = .string(split.0)
            config["args"] = .array(split.1.map { JSONValue.string($0) })
        } else {
            config["url"] = .string(url.trimmingCharacters(in: .whitespaces))
        }
        do {
            try await hub.client.addMcpServer(name.trimmingCharacters(in: .whitespaces), config: config)
            await done()
            dismiss()
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
