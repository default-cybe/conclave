import ConclaveKit
import SwiftUI

/// Add a connection (web ConnectionForm.tsx): pick a store type, fill its fields, pick a mode,
/// Test the unsaved form, then Add connection.
struct ConnectionAddSheet: View {
    let hub: HubModel
    let added: (MemoryConnection) -> Void
    @State private var presets: [MemoryConnectionPreset]?
    @State private var loadError: String?
    @State private var preset: MemoryConnectionPreset?
    @State private var name = ""
    @State private var mode = "mirror"
    @State private var search = true
    @State private var timeout = ""
    @State private var values: [String: String] = [:]
    @State private var tried = false
    @State private var testing = false
    @State private var test: MemoryConnectionTest?
    @State private var testError: String?
    @State private var saving = false
    @State private var saveError: String?
    @Environment(\.dismiss) private var dismiss

    private var built: (input: JSONObject, errors: [String: String])? {
        preset.map { MemoryConnectionForm.build(preset: $0, name: name, mode: mode, search: search, timeout: timeout, values: values) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Add a connection").font(.sans(18, .semibold)).foregroundStyle(Tone.fg)
                        Text("Search another memory store from every session.").font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    }
                    Spacer()
                    Button("Cancel") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                }
                if let loadError { ErrorBox(message: "Could not load the store types: \(loadError)") { Task { await load() } } }
                if presets == nil && loadError == nil { LoadingLine() }
                if let presets { storeSection(presets) }
                if let preset, let built { form(preset, built) }
            }
            .padding(24)
            .frame(maxWidth: 600)
            .frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .task { await load() }
        .onChange(of: built?.input) { test = nil; testError = nil }
    }

    @ViewBuilder private func storeSection(_ presets: [MemoryConnectionPreset]) -> some View {
        HStack {
            Text("Store").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            Spacer()
            if preset != nil { Button("Change") { preset = nil }.buttonStyle(CVButton(look: .quiet, height: 28)) }
        }
        if let preset {
            VStack(alignment: .leading, spacing: 2) {
                Text(preset.label).font(.sans(14.5, .medium)).foregroundStyle(Tone.fg)
                Text(preset.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
        } else {
            VStack(spacing: 0) {
                ForEach(Array(presets.enumerated()), id: \.element.key) { i, p in
                    if i > 0 { Rectangle().fill(Tone.rule).frame(height: 1) }
                    Button { choose(p) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.label).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                            Text(p.description).font(.sans(12.5)).foregroundStyle(Tone.fg3).multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: 0))
                    .accessibilityIdentifier("connpreset-\(p.key)")
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radius.r3, style: .continuous))
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
        }
    }

    @ViewBuilder private func form(_ p: MemoryConnectionPreset, _ b: (input: JSONObject, errors: [String: String])) -> some View {
        let readOnly = MemoryConnectionForm.readOnly(b.input)
        field("Name", help: "Shown in lists and in notes it imports.", error: nil) { input($name, placeholder: MemoryConnectionWords.typeName(p.type)) }
        ForEach(MemoryConnectionForm.fields(p), id: \.key) { f in fieldRow(f, p, b) }
        field("Mode", help: MemoryConnectionWords.mode(mode).words, error: readOnly && mode != "read" ? "Without a write tool this store can only be read. Pick Read, or name a write tool." : nil) {
            Segmented(options: MemoryConnectionWords.modes.map { ($0, MemoryConnectionWords.mode($0).label) }, selection: $mode)
        }
        Toggle(isOn: $search) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Search it on every recall").font(.sans(14)).foregroundStyle(Tone.fg)
                Text(search ? "A slow or broken store is skipped without delaying the answer." : "Sessions use the notes a sync imported instead.")
                    .font(.sans(12)).foregroundStyle(Tone.fg3)
            }
        }
        .tint(Tone.signal)
        if search {
            field("Wait at most (ms)", help: "Per search. Cognee and remote stores need more than the default 2500.", error: tried ? b.errors["timeoutMs"] : nil) {
                input(Binding(get: { timeout }, set: { timeout = $0.filter(\.isNumber) }), placeholder: "2500").keyboardType(.numberPad)
            }
        }
        testSection(b)
        if let saveError { Text(saveError).font(.sans(13)).foregroundStyle(Tone.fault) }
        HStack {
            Spacer()
            Button(saving ? "Saving" : "Add connection") { save(b) }
                .buttonStyle(CVButton(look: .solid))
                .disabled(saving)
                .accessibilityIdentifier("connection-add-save")
        }
    }

    @ViewBuilder private func fieldRow(_ f: MemoryConnectionForm.Field, _ p: MemoryConnectionPreset, _ b: (input: JSONObject, errors: [String: String])) -> some View {
        let info = MemoryConnectionForm.info(f.key, type: p.type)
        let value = Binding(get: { values[f.key] ?? "" }, set: { values[f.key] = $0 })
        field(info.label + (f.optional ? " (optional)" : ""), help: info.help, error: tried ? b.errors[f.key] : nil) {
            switch info.kind {
            case .headers, .env, .json:
                TextEditor(text: value)
                    .font(.mono(13)).foregroundStyle(Tone.fg)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .scrollContentBackground(.hidden)
                    .frame(minHeight: info.kind == .json ? 84 : 60)
                    .padding(8)
                    .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
            case .secret:
                SecureField(info.placeholder, text: value)
                    .font(.mono(13.5)).foregroundStyle(Tone.fg)
                    .padding(.horizontal, 12).frame(height: 38)
                    .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
            case .text:
                input(value, placeholder: info.placeholder, mono: true)
            }
        }
    }

    @ViewBuilder private func testSection(_ b: (input: JSONObject, errors: [String: String])) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Test").font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            Text("Connects, lists the tools and runs a harmless search. Nothing is saved.").font(.sans(13)).foregroundStyle(Tone.fg2)
            HStack(spacing: 10) {
                Button(testing ? "Testing" : "Test") { runTest(b) }
                    .buttonStyle(CVButton(look: .outline)).disabled(testing)
                    .accessibilityIdentifier("connection-add-test")
                Text(testWords).font(.sans(12.5)).foregroundStyle(testColor)
            }
            if let test {
                ForEach(Array(test.steps.enumerated()), id: \.offset) { _, s in
                    Label(s.detail.map { "\(s.step): \($0)" } ?? s.step, systemImage: s.ok ? "checkmark" : "xmark")
                        .font(.sans(12)).foregroundStyle(s.ok ? Tone.fg2 : Tone.fault)
                }
                if let e = [test.error, test.hint].compactMap({ $0 }).joined(separator: " ").nilIfEmpty {
                    Text(e).font(.sans(12.5)).foregroundStyle(Tone.fault)
                }
            }
            if let testError { Text(testError).font(.sans(12.5)).foregroundStyle(Tone.fault) }
        }
    }

    private var testWords: String {
        if testing { return "Testing" }
        if let test { return test.ok ? "Works, \(test.latencyMs) ms" : "Test failed" }
        if testError != nil { return "Test failed" }
        if tried, let b = built, !b.errors.isEmpty { return "Fix the fields marked in red first." }
        return "Not tested yet"
    }

    private var testColor: Color {
        if test?.ok == true { return Tone.ok }
        return test != nil || testError != nil ? Tone.fault : Tone.fg3
    }

    private func input(_ text: Binding<String>, placeholder: String, mono: Bool = false) -> some View {
        TextField(placeholder, text: text)
            .font(mono ? .mono(13.5) : .sans(14)).foregroundStyle(Tone.fg)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 12).frame(height: 38)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }

    private func field(_ label: String, help: String, error: String?, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.sans(12.5, .medium)).foregroundStyle(Tone.fg3)
            content()
            if let error {
                Text(error).font(.sans(12)).foregroundStyle(Tone.fault)
            } else if !help.isEmpty {
                Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func choose(_ p: MemoryConnectionPreset) {
        preset = p
        name = p.template["name"]?.string ?? MemoryConnectionWords.typeName(p.type)
        mode = p.template["mode"]?.string ?? "mirror"
        search = p.template["search"]?.bool ?? true
        timeout = String(Int(p.template["timeoutMs"]?.number ?? 2500))
        let opts = p.template["options"]?.object ?? [:]
        values = Dictionary(uniqueKeysWithValues: MemoryConnectionForm.fields(p).map { ($0.key, MemoryConnectionForm.text($0.key, opts[$0.key])) })
        tried = false
        saveError = nil
    }

    private func load() async {
        do {
            presets = try await hub.client.memoryConnectionPresets()
            loadError = nil
        } catch {
            loadError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func runTest(_ b: (input: JSONObject, errors: [String: String])) {
        tried = true
        guard b.errors.isEmpty else { return }
        testing = true
        test = nil
        testError = nil
        Task {
            do { test = try await hub.client.testMemoryConnectionConfig(b.input) } catch {
                testError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            }
            testing = false
        }
    }

    private func save(_ b: (input: JSONObject, errors: [String: String])) {
        tried = true
        saveError = nil
        if !b.errors.isEmpty {
            saveError = b.errors.count == 1 ? "Fix the field marked in red." : "Fix the \(b.errors.count) fields marked in red."
            return
        }
        saving = true
        Task {
            do {
                added(try await hub.client.addMemoryConnection(b.input))
                dismiss()
            } catch {
                saveError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            }
            saving = false
        }
    }
}
