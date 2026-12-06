import ConclaveKit
import SwiftUI

/// Add or edit an MCP server (web mcp/ServerForm.tsx): a command on the hub with its environment, or an
/// address with its headers. Editing reads the saved config from GET /api/config and writes the whole
/// config back with PATCH /api/mcp/:name, keeping "off" and the tools filter as the web does.
struct McpServerForm: View {
    let hub: HubModel
    /// nil to add a new server
    let name: String?
    let done: () async -> Void
    @State private var n = ""
    @State private var kind = "stdio"
    @State private var command = ""
    @State private var url = ""
    @State private var env: [Pair] = []
    @State private var headers: [Pair] = []
    @State private var keep: JSONObject = [:]
    @State private var err: String?
    @State private var busy = false
    @State private var loaded = false
    @Environment(\.dismiss) private var dismiss

    struct Pair: Identifiable { var id = UUID(); var key = ""; var value = "" }

    var body: some View {
        NavigationStack {
            Form {
                if name == nil {
                    Section("Name") { TextField("github", text: $n).textInputAutocapitalization(.never).autocorrectionDisabled() }
                }
                Section {
                    Picker("Runs as", selection: $kind) { Text("Command").tag("stdio"); Text("HTTP").tag("http"); Text("SSE").tag("sse") }.pickerStyle(.segmented)
                    if kind == "stdio" {
                        TextField("npx -y @modelcontextprotocol/server-github", text: $command, axis: .vertical).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    } else {
                        TextField("https://mcp.example.com/mcp", text: $url).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    }
                }
                if kind == "stdio" { pairs("Environment", $env, "GITHUB_TOKEN", "Add a variable") } else { pairs("Headers", $headers, "Authorization", "Add a header") }
                Section { EmptyView() } footer: { Text("Keep secrets out of the config: ${env:NAME} reads a variable on the hub, ${secret:name} reads a secret saved in Settings > Secrets.") }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(name.map { "Edit \($0)" } ?? "Add a server").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(busy ? "Saving" : "Save") { Task { await save() } }.disabled(busy || !ready) }
            }
            .task { await load() }
        }
    }

    private func pairs(_ title: String, _ rows: Binding<[Pair]>, _ hint: String, _ add: String) -> some View {
        Section(title) {
            ForEach(rows) { $p in
                HStack(spacing: 8) {
                    TextField(hint, text: $p.key).font(.mono(12.5)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("value", text: $p.value).font(.mono(12.5)).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            .onDelete { rows.wrappedValue.remove(atOffsets: $0) }
            Button(add) { rows.wrappedValue.append(Pair()) }
        }
    }

    private var slug: String { (name ?? n).trimmingCharacters(in: .whitespaces) }

    private var ready: Bool {
        guard !slug.isEmpty else { return false }
        if kind == "stdio" { return ExtensionWords.splitCommand(command) != nil }
        let u = url.trimmingCharacters(in: .whitespaces)
        return u.hasPrefix("http://") || u.hasPrefix("https://")
    }

    private func load() async {
        guard let name, !loaded else { return }
        loaded = true
        guard let cfg = (try? await hub.client.hubConfig())?["mcpServers"]?[name]?.object else { return }
        if let u = cfg["url"]?.string {
            url = u
            kind = cfg["type"]?.string == "sse" ? "sse" : "http"
        } else {
            kind = "stdio"
            command = ([cfg["command"]?.string ?? ""] + (cfg["args"]?.array ?? []).compactMap(\.string)).joined(separator: " ")
        }
        env = (cfg["env"]?.object ?? [:]).sorted { $0.key < $1.key }.map { Pair(key: $0.key, value: $0.value.string ?? "") }
        headers = (cfg["headers"]?.object ?? [:]).sorted { $0.key < $1.key }.map { Pair(key: $0.key, value: $0.value.string ?? "") }
        // what the form does not show stays as it was
        for k in cfg.keys where !["type", "command", "args", "url", "env", "headers"].contains(k) { keep[k] = cfg[k] }
    }

    private func build() -> JSONObject {
        var cfg = keep
        func vars(_ rows: [Pair]) -> JSONObject {
            var o: JSONObject = [:]
            for r in rows where !r.key.trimmingCharacters(in: .whitespaces).isEmpty { o[r.key.trimmingCharacters(in: .whitespaces)] = .string(r.value) }
            return o
        }
        if kind == "stdio", let split = ExtensionWords.splitCommand(command) {
            cfg["command"] = .string(split.0)
            if !split.1.isEmpty { cfg["args"] = .array(split.1.map { JSONValue.string($0) }) }
            let e = vars(env)
            if !e.isEmpty { cfg["env"] = .object(e) }
        } else {
            cfg["type"] = .string(kind)
            cfg["url"] = .string(url.trimmingCharacters(in: .whitespaces))
            let h = vars(headers)
            if !h.isEmpty { cfg["headers"] = .object(h) }
        }
        return cfg
    }

    private func save() async {
        busy = true
        defer { busy = false }
        do {
            if let name { try await hub.client.updateMcpConfig(name, config: build()) } else { try await hub.client.addMcpServer(slug, config: build()) }
            await done()
            dismiss()
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// Extensions > Commands (web Commands.tsx): saved prompts you run with /name, with where each comes from.
struct ExtensionsCommandsTab: View {
    let hub: HubModel
    @State private var list: [CommandDef]?
    @State private var q = ""

    var body: some View {
        Group {
            Text("A command is a saved prompt you run with /name. Arguments fill placeholders in the text. Add one as a Markdown file in ~/.conclave/commands, or from Discover.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            if let list {
                let shown = list.filter { q.isEmpty || $0.name.localizedCaseInsensitiveContains(q) || ($0.description ?? "").localizedCaseInsensitiveContains(q) }
                TextField("Filter commands", text: $q).textFieldStyle(.roundedBorder).font(.sans(13.5))
                CardSection(title: "Commands", note: shown.isEmpty ? "No commands." : nil) {
                    ForEach(shown) { c in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text("/" + c.name + (c.argumentHint.map { " \($0)" } ?? "")).font(.mono(13)).foregroundStyle(Tone.fg)
                                Text(c.source).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                            }
                            if let d = c.description, !d.isEmpty { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2) }
                        }
                        .padding(.horizontal, 14).padding(.vertical, 9)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            } else {
                LoadingLine(text: "Reading the commands")
            }
        }
        .task { list = (try? await hub.client.commands()) ?? list ?? [] }
    }
}

/// Extensions > Sources (web Sources.tsx): where extensions are read from, in precedence order (the one
/// lower down wins), each with its folders and counts, and the switch for the ones that have one.
struct ExtensionsSourcesTab: View {
    let hub: HubModel
    @Binding var line: String?
    var cwd: String? = nil
    @State private var list: [ExtensionSource]?
    @State private var busy = false

    var body: some View {
        // a VStack, not a Group: a Group would copy .task onto every child
        VStack(alignment: .leading, spacing: 20) {
            Text("Conclave reads extensions from several places. When two define the same name, the one lower in this list wins.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            if let list {
                CardSection(title: "Sources") {
                    ForEach(list) { s in row(s) }
                }
            } else {
                LoadingLine(text: "Reading the sources")
            }
        }
        .task(id: cwd) { await load() }
    }

    private func row(_ s: ExtensionSource) -> some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(s.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                Text(s.countWords).font(.sans(12.5)).foregroundStyle(Tone.fg3)
                ForEach(s.paths, id: \.self) { p in Text(p).font(.mono(11.5)).foregroundStyle(Tone.fg4).lineLimit(1).truncationMode(.middle) }
                if s.toggle == nil, !s.toggles.isEmpty {
                    Text((s.on ? "On while " : "Off until ") + s.toggles.joined(separator: " or ") + " is on").font(.sans(11.5)).foregroundStyle(Tone.fg4)
                }
            }
            Spacer(minLength: 8)
            if let key = s.toggle {
                Toggle("Read \(s.label)", isOn: Binding(get: { s.on }, set: { v in Task { await set(key, v) } }))
                    .labelsHidden().tint(Tone.signal).disabled(busy)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func load() async { list = (try? await hub.client.extensionSources(cwd: cwd)) ?? list ?? [] }

    private func set(_ key: String, _ on: Bool) async {
        busy = true
        defer { busy = false }
        do { try await hub.client.patchConfig(.object(["compat": .object([key: .bool(on)])])); line = nil } catch {
            line = "Could not change it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        await load()
    }
}
