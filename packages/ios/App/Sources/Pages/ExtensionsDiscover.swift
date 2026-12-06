import ConclaveKit
import SwiftUI

/// Extensions > Discover (web Discover.tsx, discover/Preview.tsx): the catalog of tools, skills, plugins,
/// MCP servers and hooks, a search across GitHub, the MCP registry and marketplaces, and for each one a
/// preview of what it would run and write before Install. A missing program on the hub has Install on the
/// hub (ExtensionsRecipes.swift HubFixLine), under its step or the Needs block.
struct ExtensionsDiscoverTab: View {
    let hub: HubModel
    @Binding var line: String?
    @State private var kind = ""
    @State private var q = ""
    @State private var page: DiscoverPage?
    @State private var err: String?
    @State private var open: DiscoverItem?

    var body: some View {
        Group {
            Text("Find tools, skills, plugins, MCP servers and hooks on GitHub and add them here. Each one shows what it runs before you add it.")
                .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                TextField("Search GitHub and registries", text: $q).textFieldStyle(.roundedBorder).font(.sans(13.5))
                    .submitLabel(.search).onSubmit { Task { await load() } }
                Picker("Kind", selection: $kind) {
                    ForEach(DiscoverWords.kinds, id: \.0) { Text($0.1).tag($0.0) }
                }
                .pickerStyle(.menu).tint(Tone.fg2)
            }
            if let err { Text(err).font(.sans(12.5)).foregroundStyle(Tone.fault) }
            if let note = page?.note { Text(note).font(.sans(12)).foregroundStyle(Tone.fg3) }
            if let page {
                CardSection(title: q.isEmpty ? "Recommended" : "Results", note: page.items.isEmpty ? "Nothing found." : nil) {
                    ForEach(page.items) { i in row(i) }
                }
            } else if err == nil {
                LoadingLine(text: "Reading the catalog")
            }
        }
        .task(id: kind) { await load() }
        .sheet(item: $open) { i in DiscoverSheet(hub: hub, item: i) { msg in line = msg; Task { await load() } } }
    }

    private func row(_ i: DiscoverItem) -> some View {
        Button { open = i } label: {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(i.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                    Text(DiscoverWords.line(i)).font(.sans(11.5)).foregroundStyle(Tone.fg4)
                    Text(i.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 8)
                if i.installed {
                    Text(i.updateAvailable ? "Update" : "Added").font(.sans(11.5, .medium)).foregroundStyle(i.updateAvailable ? Tone.warn : Tone.ok)
                } else if !i.ready {
                    Text("Needs setup").font(.sans(11.5)).foregroundStyle(Tone.fg4)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("discover-\(i.id)")
    }

    private func load() async {
        do {
            let s = q.trimmingCharacters(in: .whitespaces)
            page = s.isEmpty ? try await hub.client.discover(kind: kind) : try await hub.client.discoverSearch(s, kind: kind)
            err = nil
        } catch {
            err = "Could not load the catalog. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// One catalog item: the preview (steps, what it needs, files it writes, warnings), its inputs, Install.
private struct DiscoverSheet: View {
    let hub: HubModel
    let item: DiscoverItem
    let done: (String) -> Void
    @State private var preview: DiscoverPreview?
    @State private var values: [String: String] = [:]
    @State private var err: String?
    @State private var busy = false
    /// A routine item hands off to Suggested routines: its Add sheet opens here.
    @State private var suggestion: SuggestionPick?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(item.description).font(.sans(13.5))
                    Text(DiscoverWords.line(item)).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                if let p = preview { previewSections(p) } else if err == nil { Section { LoadingLine(text: "Reading what it would do") } }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(item.name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Adding" : (item.installed ? "Add again" : "Add")) { Task { await install() } }
                        .disabled(busy || preview?.handoff != nil || !(preview?.ready(values) ?? false))
                }
            }
            .task { await load() }
            .sheet(item: $suggestion) { p in
                AddSuggestionSheet(hub: hub, s: p.s, data: p.data, added: { _ in done("Added \(p.s.name).") }, openRoutine: { _ in suggestion = nil })
            }
        }
    }

    @ViewBuilder private func previewSections(_ p: DiscoverPreview) -> some View {
        if let h = p.handoff {
            Section {
                Button(h.label) { Task { await openSuggestion(h.href) } }.accessibilityIdentifier("discover-handoff")
            }
        }
        if !p.steps.isEmpty {
            Section("What happens") {
                ForEach(Array(p.steps.enumerated()), id: \.offset) { _, s in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(s.say).font(.sans(13))
                        if let r = s.run { Text(r).font(.mono(11.5)).foregroundStyle(Tone.fg3).textSelection(.enabled) }
                        if let f = HubFix.step(run: s.run, on: s.on, offer: s.hub, hub: "the hub") { fixLine(f) }
                    }
                }
            }
        }
        if !p.needs.isEmpty {
            Section {
                ForEach(p.needs, id: \.bin) { n in
                    HStack {
                        Text(n.bin).font(.mono(12.5))
                        Spacer()
                        Text(n.found == true ? "Found" : n.found == false ? "Missing" : "Not checked").font(.sans(12)).foregroundStyle(n.found == false ? Tone.warn : Tone.fg3)
                    }
                }
                // web Preview: the Needs block gets the button only when no step has one
                let stepRuns = p.steps.contains { HubFix.step(run: $0.run, on: $0.on, offer: $0.hub, hub: "")?.isRun == true }
                if !stepRuns, let f = p.hubFix { fixLine(f) }
            } header: { Text("Needs") }
        }
        if !p.inputs.isEmpty {
            Section("Settings") {
                ForEach(p.inputs) { i in input(i) }
            }
        }
        if !p.warnings.isEmpty {
            Section("Check") {
                ForEach(Array(p.warnings.enumerated()), id: \.offset) { _, w in
                    Text(w.text).font(.sans(12.5)).foregroundStyle(w.level == "risk" ? Tone.fault : w.level == "warn" ? Tone.warn : Tone.fg2)
                }
            }
        }
        if !p.files.isEmpty {
            Section("Files it writes") {
                ForEach(p.files, id: \.path) { f in Text(f.path).font(.mono(11.5)).foregroundStyle(Tone.fg2).lineLimit(1).truncationMode(.middle) }
            }
        }
        if let eq = p.equivalent { Section("Same as") { Text(eq).font(.mono(11.5)).textSelection(.enabled) } }
        if let l = p.license { Section { Text("License: \(l)").font(.sans(12)).foregroundStyle(Tone.fg3) } }
    }

    private func fixLine(_ f: HubFix) -> some View {
        HubFixLine(hub: hub, fix: f, itemId: item.id, itemName: item.name) { Task { await load() } }
    }

    private func input(_ i: DiscoverPreview.Input) -> some View {
        let b = Binding(get: { values[i.name] ?? "" }, set: { values[i.name] = $0 })
        return VStack(alignment: .leading, spacing: 3) {
            Text(i.label + (i.required ? "" : " (optional)")).font(.sans(12.5, .medium))
            if i.secret { SecureField(i.name, text: b) } else { TextField(i.name, text: b).textInputAutocapitalization(.never).autocorrectionDisabled() }
            if !i.description.isEmpty { Text(i.description + (i.secret ? " Saved in Secrets." : "")).font(.sans(11.5)).foregroundStyle(Tone.fg3) }
        }
    }

    /// href is /routines?suggest=<id> (core catalog install.ts).
    private func openSuggestion(_ href: String) async {
        let id = URLComponents(string: href)?.queryItems?.first { $0.name == "suggest" }?.value
        do {
            let data = try await hub.client.routineSuggestions()
            guard let s = data.suggestions.first(where: { $0.id == id }) else { err = "That routine is no longer suggested."; return }
            suggestion = SuggestionPick(s: s, data: data)
        } catch { err = error.localizedDescription }
    }

    private func load() async {
        do { preview = try await hub.client.discoverPreview(item.id) } catch {
            err = "Could not read what it would do. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func install() async {
        guard let p = preview else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await hub.client.discoverInstall(planId: p.planId, values: values)
            done((r.ok ? "Added \(item.name)." : "Added \(item.name), with problems.") + (r.warnings.isEmpty ? "" : " " + r.warnings.joined(separator: " ")))
            dismiss()
        } catch {
            err = "Could not add it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
