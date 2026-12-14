import ConclaveKit
import UIKit
import SwiftUI

/// Memory > Connections (web Connections.tsx): other memory stores. Each row opens in place to its
/// details and On/Off, Test, Sync, Edit, Clear imported notes and Remove (both asked first).
struct MemoryConnectionsSection: View {
    let hub: HubModel
    @State private var list: [MemoryConnection]?
    @State private var error: String?
    @State private var open: String?
    @State private var adding = false

    var body: some View {
        Text("Connections are other memory stores. Every session searches them along with Conclave's own notes, and new notes go where each mode says.")
            .font(.sans(13.5)).foregroundStyle(Tone.fg2)
        Button("Add a connection") { adding = true }
            .buttonStyle(CVButton(look: .outline, height: 32))
            .accessibilityIdentifier("connection-add")
            .sheet(isPresented: $adding) {
                ConnectionAddSheet(hub: hub) { c in
                    list = (list ?? []) + [c]
                    open = c.id
                    Task { await load() }
                }
            }
        if let error { ErrorBox(message: error) { Task { await load() } } }
        if let list {
            if list.isEmpty {
                EmptyLine(text: "No connections yet. Notes stay in Conclave's own store. Add Basic Memory, mem0, Cognee or an MCP memory server with Add a connection.")
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, c in
                        if i > 0 { Rectangle().fill(Tone.rule).frame(height: 1) }
                        ConnectionRow(hub: hub, c: c, open: open == c.id, toggle: { open = open == c.id ? nil : c.id }, changed: changed)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: Radius.r3, style: .continuous))
                .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
            }
        } else if error == nil {
            LoadingLine()
        }
        Color.clear.frame(height: 0).task { await load() }
    }

    private func load() async {
        do {
            list = try await hub.client.memoryConnections()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A row changed (nil: removed); read the list again for the status the hub worked out.
    private func changed(_ c: MemoryConnection?, _ id: String) {
        if let c { list = list?.map { $0.id == id ? c : $0 } } else { list?.removeAll { $0.id == id } }
        Task { await load() }
    }
}

private struct ConnectionRow: View {
    let hub: HubModel
    let c: MemoryConnection
    let open: Bool
    let toggle: () -> Void
    let changed: (MemoryConnection?, String) -> Void
    @State private var busy: String?
    @State private var result: String?
    @State private var failed = false
    @State private var steps: [MemoryConnectionTest.Step] = []
    @State private var editing = false
    @State private var clearing = false
    @State private var removing = false

    var body: some View {
        let state = MemoryConnectionWords.state(c.status, now: Int64(Date().timeIntervalSince1970 * 1000))
        VStack(alignment: .leading, spacing: 10) {
            Button(action: toggle) {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                        Text("\(MemoryConnectionWords.typeName(c.type)), \(MemoryConnectionWords.mode(c.mode).words)")
                            .font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    Text(state.word).font(.sans(12.5, .medium)).foregroundStyle(color(state.tone))
                    Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 12)).foregroundStyle(Tone.fg4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("connection-\(c.id)")
            if open { detail(state.detail) }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .sheet(isPresented: $editing) { ConnectionEditSheet(hub: hub, c: c) { changed($0, c.id) } }
        .confirmationDialog("Clear the \(c.status.imported) notes imported from \(c.name)?", isPresented: $clearing, titleVisibility: .visible) {
            Button("Clear imported notes", role: .destructive) { run("clear") { try await hub.client.clearImportedMemory(c.id); return "Imported notes cleared." } }
        } message: { Text("The next sync brings them back unless you turn the connection off.") }
        .confirmationDialog("Remove \(c.name)?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove and delete its imported notes", role: .destructive) { remove(keep: false) }
            Button("Remove, keep imported notes") { remove(keep: true) }
        } message: { Text("Sessions stop searching it. The store itself is not touched.") }
    }

    @ViewBuilder private func detail(_ problem: String?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            line("Where", MemoryConnectionWords.whereOf(c).isEmpty ? "not set" : MemoryConnectionWords.whereOf(c))
            line("Can", MemoryConnectionWords.capabilities(c.capabilities))
            line("Imported", "\(c.status.imported) notes")
            if let s = c.status.lastSync, let at = s["at"]?.number {
                line("Last sync", Date(timeIntervalSince1970: at / 1000).formatted(date: .abbreviated, time: .shortened))
            }
            if let problem { Text(problem).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        }
        Toggle("On", isOn: Binding(get: { c.enabled }, set: { v in
            run("toggle") {
                let updated = try await hub.client.updateMemoryConnection(c.id, ["enabled": .bool(v)])
                changed(updated, c.id)
                return nil
            }
        }))
        .font(.sans(13.5)).tint(Tone.signal).disabled(busy != nil)
        .accessibilityIdentifier("connection-on-\(c.id)")
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { actions }
            VStack(alignment: .leading, spacing: 8) { actions }
        }
        if !steps.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
                    Label(s.detail.map { "\(s.step): \($0)" } ?? s.step, systemImage: s.ok ? "checkmark" : "xmark")
                        .font(.sans(12)).foregroundStyle(s.ok ? Tone.fg2 : Tone.fault)
                }
            }
        }
        if let result { Text(result).font(.sans(12.5)).foregroundStyle(failed ? Tone.fault : Tone.fg2) }
    }

    @ViewBuilder private var actions: some View {
        Button(busy == "test" ? "Testing" : "Test") {
            run("test") {
                let r = try await hub.client.testMemoryConnection(c.id)
                steps = r.steps
                return r.ok ? "Works, \(r.latencyMs) ms." : [r.error, r.hint].compactMap { $0 }.joined(separator: " ")
            }
        }
        .buttonStyle(CVButton(look: .outline)).disabled(busy != nil)
        Button(busy == "sync" ? "Syncing" : "Sync now") {
            run("sync") {
                let r = try await hub.client.syncMemoryConnection(c.id)
                return "Synced: \(MemoryConnectionWords.sync(r))."
            }
        }
        .buttonStyle(CVButton(look: .outline)).disabled(busy != nil || !c.enabled)
        Button("Edit") { editing = true }.buttonStyle(CVButton(look: .outline))
        if c.status.imported > 0 { Button("Clear imported notes") { clearing = true }.buttonStyle(CVButton(look: .quiet)) }
        Button("Remove") { removing = true }.buttonStyle(CVButton(look: .quietFault))
    }

    private func line(_ k: String, _ v: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(k).font(.sans(12.5)).foregroundStyle(Tone.fg3).frame(width: 78, alignment: .leading)
            Text(v).font(.sans(12.5)).foregroundStyle(Tone.fg2).textSelection(.enabled)
        }
    }

    private func color(_ t: MemoryConnectionWords.Tone) -> Color {
        switch t {
        case .ok: Tone.ok
        case .fault: Tone.fault
        case .warn: Tone.warn
        case .dim: Tone.fg3
        }
    }

    private func remove(keep: Bool) {
        run("remove") {
            try await hub.client.removeMemoryConnection(c.id, keepImported: keep)
            changed(nil, c.id)
            return nil
        }
    }

    /// One action at a time; its outcome (or the hub's error) shows under the buttons.
    private func run(_ name: String, _ f: @escaping @MainActor () async throws -> String?) {
        busy = name
        result = nil
        failed = false
        if name == "test" { steps = [] }
        Task {
            do {
                result = try await f()
            } catch {
                result = error.localizedDescription
                failed = true
            }
            busy = nil
            if name == "sync" || name == "clear" { changed(c, c.id) }
        }
    }
}

/// Edit: name, mode, search and the store's settings. Credentials show as ******** and keep their
/// saved value unless replaced (the hub's rule for masked fields).
private struct ConnectionEditSheet: View {
    let hub: HubModel
    let c: MemoryConnection
    let saved: (MemoryConnection) -> Void
    @State private var name: String
    @State private var mode: String
    @State private var search: Bool
    @State private var fields: [(key: String, value: String)]
    @State private var busy = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    init(hub: HubModel, c: MemoryConnection, saved: @escaping (MemoryConnection) -> Void) {
        self.hub = hub
        self.c = c
        self.saved = saved
        _name = State(initialValue: c.name)
        _mode = State(initialValue: c.mode)
        _search = State(initialValue: c.search)
        let text = c.options.compactMap { k, v in v.string.map { (key: k, value: $0) } }.sorted { $0.key < $1.key }
        _fields = State(initialValue: text)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Edit \(c.name)").font(.sans(18, .semibold)).foregroundStyle(Tone.fg)
                    Spacer()
                    Button("Cancel") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                field("Name") { input($name) }
                field("Mode") {
                    Segmented(options: MemoryConnectionWords.modes.map { ($0, MemoryConnectionWords.mode($0).label) }, selection: $mode)
                    Text(MemoryConnectionWords.mode(mode).words).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                Toggle("Search it in every session", isOn: $search).font(.sans(14)).tint(Tone.signal)
                ForEach(fields.indices, id: \.self) { i in
                    field(fields[i].key) { input($fields[i].value) }
                }
                if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
                HStack {
                    Spacer()
                    Button(busy ? "Saving" : "Save") { save() }
                        .buttonStyle(CVButton(look: .solid))
                        .disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty)
                        .accessibilityIdentifier("connection-save")
                }
            }
            .padding(24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
    }

    private func input(_ text: Binding<String>) -> some View {
        TextField("", text: text)
            .font(.sans(14)).foregroundStyle(Tone.fg)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 12).frame(height: 38)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }

    private func field(_ label: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
            content()
        }
    }

    private func save() {
        busy = true
        var options = c.options
        for f in fields { options[f.key] = .string(f.value) }
        let patch: JSONObject = ["name": .string(name.trimmingCharacters(in: .whitespaces)), "mode": .string(mode), "search": .bool(search), "options": .object(options)]
        Task {
            do {
                saved(try await hub.client.updateMemoryConnection(c.id, patch))
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}

/// Memory > Share (web Share.tsx): the hub's MCP endpoint, its tools, and per CLI the HTTP setup with a
/// gateway key made for that tool (shown once) and the stdio setup through the Conclave CLI.
struct MemoryShareSection: View {
    let hub: HubModel
    @State private var s: McpServerSnippets?
    @State private var error: String?
    @State private var cli = "claude"
    /// A key is shown once: kept while the owner looks at the other CLIs.
    @State private var keys: [String: String] = [:]
    @State private var making = false
    @State private var keyError: String?

    private static let labels = ["claude": "Claude Code", "codex": "Codex", "opencode": "OpenCode", "gemini": "Gemini CLI"]

    var body: some View {
        Text("Claude Code, Codex, OpenCode and Gemini CLI can search and save Conclave memory over MCP. A fact you tell Codex today is there in Claude Code tomorrow.")
            .font(.sans(13.5)).foregroundStyle(Tone.fg2)
        if let error { ErrorBox(message: error) { Task { await load() } } }
        if let s {
            CardSection(title: "Endpoint") {
                CardRow(label: "URL", detail: s.url) { EmptyView() }
                CardRow(label: "Sign in", detail: "A gateway key, a paired device's token or the hub token, as a bearer token. The snippets read it from \(s.tokenEnv).") { EmptyView() }
            }
            CardSection(title: "Tools") {
                ForEach(s.tools, id: \.name) { t in
                    CardRow(label: t.name, detail: t.description) {
                        Text(t.readOnly ? "read only" : "changes memory").font(.sans(12)).foregroundStyle(Tone.fg3)
                    }
                }
            }
            perCli(s)
            if !s.notes.isEmpty {
                CardSection(title: "Good to know") {
                    ForEach(s.notes, id: \.self) { n in
                        Text(n).font(.sans(13)).foregroundStyle(Tone.fg2).padding(.horizontal, 14).padding(.vertical, 10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
        } else if error == nil {
            LoadingLine()
        }
        Color.clear.frame(height: 0).task { await load() }
    }

    @ViewBuilder private func perCli(_ s: McpServerSnippets) -> some View {
        let clis = ["claude", "codex", "opencode", "gemini"].filter { c in s.http.contains { $0.cli == c } || s.stdio.contains { $0.cli == c } }
        let label = Self.labels[cli] ?? cli
        VStack(alignment: .leading, spacing: 12) {
            Text("Add it to a CLI").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            ScrollView(.horizontal, showsIndicators: false) {
                Segmented(options: clis.map { ($0, Self.labels[$0] ?? $0) }, selection: $cli)
            }
            Text("Over HTTP").font(.sans(14, .medium)).foregroundStyle(Tone.fg)
            Text("From any machine that can reach the hub. Make a key for \(label) first, then set it as \(s.tokenEnv) there.")
                .font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if let key = keys[cli] {
                let line = "export \(s.tokenEnv)=\(key)"
                Text("Created \(label) memory. Copy it now. It is not shown again.").font(.sans(13)).foregroundStyle(Tone.ok)
                SnippetBox(text: line)
            } else {
                HStack(spacing: 10) {
                    Button(making ? "Creating" : "Create a key for this tool") { make(label) }
                        .buttonStyle(CVButton(look: .outline)).disabled(making)
                        .accessibilityIdentifier("share-makekey")
                    Text(keyError ?? "Named \(label) memory. Revoke it any time in Settings, Gateway keys.")
                        .font(.sans(12)).foregroundStyle(keyError == nil ? Tone.fg3 : Tone.fault)
                }
            }
            if let h = s.http.first(where: { $0.cli == cli }) { StepBox(step: h) }
            Text("With the Conclave CLI").font(.sans(14, .medium)).foregroundStyle(Tone.fg).padding(.top, 6)
            Text("On a machine where you ran conclave login. No token needed.").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if let st = s.stdio.first(where: { $0.cli == cli }) { StepBox(step: st) }
        }
    }

    private func load() async {
        do {
            s = try await hub.client.mcpServerSnippets()
            error = nil
        } catch let e as ConclaveAPIError where e.status == 404 {
            error = "This hub is older and does not serve its memory over MCP. Update the hub, then come back here."
        } catch {
            self.error = "Could not load the setup snippets. \(error.localizedDescription)"
        }
    }

    private func make(_ label: String) {
        making = true
        keyError = nil
        let which = cli
        Task {
            do {
                let k = try await hub.client.createGatewayKey("\(label) memory", device: nil)
                keys[which] = k.key
            } catch {
                keyError = "Could not create the key. \(error.localizedDescription)"
            }
            making = false
        }
    }
}

/// A CLI's setup: the command when it has one, else the file and the snippet to merge into it.
private struct StepBox: View {
    let step: McpServerSnippets.Step

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let cmd = step.command {
                SnippetBox(text: cmd)
                Text("Or by hand, in \(step.file):").font(.sans(12)).foregroundStyle(Tone.fg3)
            } else {
                Text("In \(step.file):").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
            SnippetBox(text: step.snippet)
            if let note = step.note { Text(note).font(.sans(12)).foregroundStyle(Tone.fg3) }
        }
    }
}

/// Monospaced text with Copy (also the browser install steps).
struct SnippetBox: View {
    let text: String
    @State private var copied = false

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Text(text).font(.system(size: 12.5, design: .monospaced)).foregroundStyle(Tone.fg).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(copied ? "Copied" : "Copy") {
                UIPasteboard.general.string = text
                copied = true
            }
            .buttonStyle(CVButton(look: .quiet))
        }
        .padding(10)
        .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
    }
}
