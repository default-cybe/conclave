import ConclaveKit
import SwiftUI

/// Extensions (web features/extensions): what changes what an agent can do, in the web's tabs.
/// Discover (catalog, search, preview, Add), Skills (the ones agents wrote can be turned off or deleted),
/// Commands, Hooks (add, edit, remove in your config), Plugins (on or off, hooks on or off, Remove,
/// Install), MCP servers (status, on or off, Restart, Edit with env and headers, Remove, Add) and Sources
/// (where they come from, with their switches). Tools per agent live in the agent editor. The project
/// picker at the top (web ProjectPicker) adds that folder's items and its trust to every tab.
struct ExtensionsView: View {
    let hub: HubModel
    var openSession: (String) -> Void = { _ in }
    // the picked project folder on the hub, "" for No project (-extCwd /path sets it for screenshots)
    @AppStorage("extCwd") private var cwdRaw = ""
    private var cwd: String? { cwdRaw.isEmpty ? nil : cwdRaw }
    // -extTab plugins opens a section (screenshots)
    @State private var tab = UserDefaults.standard.string(forKey: "extTab") ?? "overview"
    @State private var mcp: [McpServer]?
    @State private var skills: [SkillInfo] = []
    @State private var learned: [LearnedSkill] = []
    @State private var plugins: [PluginInfo] = []
    // -pluginView marketplace opens the marketplace (screenshots)
    @State private var pluginView = UserDefaults.standard.string(forKey: "pluginView") ?? "installed"
    @State private var line: String?
    @State private var busy: String?
    @State private var form: McpFormTarget?
    @State private var installing = false
    @State private var source = ""
    @State private var removing: (kind: String, name: String)?
    @State private var disconnecting: String?
    @State private var pasting = false
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase

    struct McpFormTarget: Identifiable { var name: String?; var id: String { name ?? "+" } }

    static let tabs: [(String, String)] = [("overview", "Overview"), ("discover", "Discover"), ("tools", "Tools"), ("skills", "Skills"), ("commands", "Commands"), ("hooks", "Hooks"), ("plugins", "Plugins"), ("mcp", "MCP servers"), ("sources", "Sources")]

    var body: some View {
        Page(title: "Extensions", sub: "What agents can do beyond the built-in tools") {
            tabPicker
            ExtProjectPicker(hub: hub, cwd: $cwdRaw)
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            content
        }
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: $form) { t in McpServerForm(hub: hub, name: t.name) { await load() } }
        .sheet(isPresented: $pasting) { McpPasteSheet(hub: hub, taken: (mcp ?? []).map(\.name)) { await load() } }
        .alert("Install a plugin", isPresented: $installing) {
            TextField("hookify@claude-plugins-official", text: $source).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Install") { Task { await install() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("A git address, a marketplace ref such as hookify@claude-plugins-official, or a folder on the hub.") }
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
            Button("Remove", role: .destructive) { if let r = removing { Task { await remove(r.kind, r.name) } } }
        }
        .confirmationDialog("Disconnect \(disconnecting ?? "")?", isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }), titleVisibility: .visible, presenting: disconnecting) { n in
            Button("Disconnect", role: .destructive) { Task { await run("oauth-\(n)") { try await hub.client.disconnectMcpOAuth(n) } } }
        } message: { _ in Text("The hub forgets the sign-in and the tools leave new sessions. The server stays in your list; press Connect to sign in again. To cut access at the source too, remove Conclave in the app's own connection settings.") }
        // the sign-in happens in Safari and comes back to the hub; read again when the app is back
        .onChange(of: phase) { if phase == .active { Task { await load() } } }
    }

    /// The tabs in a row when they fit (iPad), else a menu (iPhone), as the web's phone index.
    private var tabPicker: some View {
        ViewThatFits(in: .horizontal) {
            Segmented(options: Self.tabs, selection: $tab).fixedSize()
            Picker("Section", selection: $tab) {
                ForEach(Self.tabs, id: \.0) { Text($0.1).tag($0.0) }
            }
            .pickerStyle(.menu).tint(Tone.fg).fixedSize()
        }
    }

    @ViewBuilder private var content: some View {
        switch tab {
        case "overview": ExtensionsOverviewTab(hub: hub, line: $line, cwd: cwd) { tab = $0 }
        case "discover": ExtensionsDiscoverTab(hub: hub, line: $line)
        case "tools": ExtensionsToolsTab(hub: hub, line: $line, cwd: cwd)
        case "skills": skillsTab
        case "commands": ExtensionsCommandsTab(hub: hub)
        case "hooks": ExtensionsHooksTab(hub: hub, line: $line, cwd: cwd, openSession: openSession)
        case "plugins": pluginsTab
        case "sources":
            ExtensionsSourcesTab(hub: hub, line: $line, cwd: cwd)
            CliSyncSection(hub: hub)
        default: mcpTab
        }
    }

    @ViewBuilder private var mcpTab: some View {
        Text("MCP servers give agents extra tools, such as your notes, GitHub or a homelab API. Each tool appears as mcp__server__tool.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        if let mcp {
            CardSection(title: "Servers", note: mcp.isEmpty ? "No servers yet." : nil) {
                ForEach(mcp) { s in mcpRow(s) }
            }
            HStack(spacing: 8) {
                Button("Add a server") { form = McpFormTarget(name: nil) }.buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("mcp-add")
                Button("Paste from another CLI") { pasting = true }.buttonStyle(CVButton(look: .outline, height: 32)).accessibilityIdentifier("mcp-paste")
            }
        } else {
            LoadingLine(text: "Reading the servers")
        }
    }

    private func mcpRow(_ s: McpServer) -> some View {
        let own = s.origin != "plugin" && s.origin != "project"
        return VStack(alignment: .leading, spacing: 6) {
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
                if s.auth != nil && s.enabled { oauthButtons(s) }
                Button(busy == "test-\(s.name)" ? "Testing" : "Test") { Task { await test(s.name) } }
                    .buttonStyle(CVButton(look: .outline, height: 28)).disabled(busy != nil || !s.enabled)
                Button("Restart") { Task { await run("restart-\(s.name)") { try await hub.client.restartMcp(s.name) } } }
                    .buttonStyle(CVButton(look: .outline, height: 28)).disabled(busy != nil || !s.enabled)
                if own {
                    Button("Edit") { form = McpFormTarget(name: s.name) }.buttonStyle(CVButton(look: .outline, height: 28)).accessibilityIdentifier("mcp-edit-\(s.name)")
                    Button("Remove") { removing = ("mcp", s.name) }.buttonStyle(CVButton(look: .quietFault, height: 28))
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    /// An OAuth server (web McpServers signIn): Connect or Reconnect opens its sign-in page, Disconnect asks first.
    @ViewBuilder private func oauthButtons(_ s: McpServer) -> some View {
        let needs = s.auth == "needs-auth"
        Button(busy == "signin-\(s.name)" ? "Opening sign-in" : needs && s.error == nil ? "Connect" : "Reconnect") { Task { await signIn(s.name) } }
            .buttonStyle(CVButton(look: needs ? .solid : .outline, height: 28)).disabled(busy != nil)
            .accessibilityIdentifier("mcp-connect-\(s.name)")
        if !needs { Button("Disconnect") { disconnecting = s.name }.buttonStyle(CVButton(look: .quietFault, height: 28)) }
    }

    /// Starts the server apart from sessions and lists its tools (web testMcp).
    private func test(_ name: String) async {
        busy = "test-\(name)"
        defer { busy = nil }
        do {
            let r = try await hub.client.testMcp(name)
            let ms = Int(r.ms ?? 0)
            line = r.ok ? "\(name) answered in \(ms) ms with \(r.tools == 1 ? "1 tool" : "\(r.tools ?? 0) tools")." : "\(name) failed: \(r.error ?? "no answer")."
        } catch {
            line = "Could not test \(name). " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func signIn(_ name: String) async {
        busy = "signin-\(name)"
        defer { busy = nil }
        do {
            let s = try await hub.client.startMcpOAuth(name)
            guard s.lowercased().hasPrefix("https://"), let u = URL(string: s) else {
                line = "\(name) gave a sign-in page that is not https. Conclave did not open it."
                return
            }
            line = "Sign in to \(name) in Safari, then come back here."
            openURL(u)
        } catch {
            line = "Could not start the sign-in. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    @ViewBuilder private var skillsTab: some View {
        Text("A skill is a folder of instructions an agent loads when a task needs it. Only the name and description sit in the prompt until then.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        if !learned.isEmpty {
            CardSection(title: "Written by agents") {
                ForEach(learned) { s in learnedRow(s) }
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

    private func learnedRow(_ s: LearnedSkill) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(s.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                Text(s.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
            }
            Spacer(minLength: 8)
            Toggle(s.name, isOn: Binding(get: { s.enabled }, set: { v in Task { await run("skill-\(s.name)") { try await hub.client.setLearnedSkill(s.name, enabled: v) } } }))
                .labelsHidden().tint(Tone.signal).disabled(busy != nil)
            Button { removing = ("skill", s.name) } label: { Image(systemName: "trash").foregroundStyle(Tone.fg3) }
                .buttonStyle(.plain).accessibilityLabel("Delete \(s.name)")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    @ViewBuilder private var pluginsTab: some View {
        Text("A plugin bundles skills, commands, agents, hooks and MCP servers, in the Claude Code plugin format.")
            .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        Segmented(options: [("installed", "Installed \(plugins.count)"), ("marketplace", "Marketplace")], selection: $pluginView, id: "plugins-view")
        if pluginView == "marketplace" {
            MarketplaceSection(hub: hub, line: $line, installed: { await load() }, open: { pluginView = "installed" })
        } else {
            CardSection(title: "Installed", note: plugins.isEmpty ? "No plugins yet." : nil) {
                ForEach(plugins) { p in pluginRow(p) }
            }
            HStack(spacing: 8) {
                Button("Install a plugin") { installing = true }.buttonStyle(CVButton(look: .solid, height: 32))
                Button("Browse the marketplace") { pluginView = "marketplace" }.buttonStyle(CVButton(look: .outline, height: 32))
            }
        }
    }

    private func pluginRow(_ p: PluginInfo) -> some View {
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

    private func load() async {
        mcp = (try? await hub.client.mcpStatus()) ?? mcp ?? []
        skills = (try? await hub.client.skillList()) ?? skills
        learned = (try? await hub.client.learnedSkills()) ?? learned
        plugins = (try? await hub.client.plugins()) ?? plugins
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
