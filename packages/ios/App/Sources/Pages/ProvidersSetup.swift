import ConclaveKit
import SwiftUI

/// Add a custom provider (web settings/providers.tsx AddCustomProvider): any endpoint that speaks the
/// OpenAI or Anthropic API. Find models lists them (no paid request); Test sends one tiny request to a
/// model; only models that answered are saved, as providers.<id> in the hub config, the key as a secret.
struct CustomProviderSheet: View {
    let hub: HubModel
    /// Ids already in the config, so the new one gets its own.
    let taken: [String]
    let done: (String) -> Void
    private enum Check: Equatable { case testing, ok, bad(String) }
    @State private var name = ""
    @State private var type = "openai"
    @State private var baseUrl = ""
    @State private var key = ""
    @State private var found: [String]?
    @State private var note: String?
    @State private var finding = false
    @State private var manual: [String] = []
    @State private var extra = ""
    @State private var checks: [String: Check] = [:]
    @State private var chosen: [String] = []
    @State private var adding = false
    @State private var tried = false
    @Environment(\.dismiss) private var dismiss

    private var problem: String? { Providers.customProblem(name: name, baseUrl: baseUrl) }
    private var models: [String] { var seen = Set<String>(); return ((found ?? []) + manual).filter { seen.insert($0).inserted } }
    private var passed: [String] { chosen.filter { checks[$0] == .ok } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Any endpoint that speaks the OpenAI or Anthropic API.").font(.sans(13)).foregroundStyle(Tone.fg3)
                    field("Name", error: tried && name.trimmingCharacters(in: .whitespaces).isEmpty ? problem : nil) {
                        input("Experiential Labs", text: $name, mono: false)
                    }
                    field("API style") {
                        Segmented(options: [("openai", "OpenAI compatible"), ("anthropic", "Anthropic compatible")], selection: $type, id: "custom-type")
                    }
                    field("Base URL", help: type == "openai" ? "Up to the version, like https://api.example.com/v1. Models come from /models." : "Without /v1, like https://api.example.com. Models come from /v1/models.",
                          error: tried && !name.trimmingCharacters(in: .whitespaces).isEmpty ? problem : nil) {
                        input(type == "openai" ? "https://api.example.com/v1" : "https://api.example.com", text: $baseUrl).keyboardType(.URL)
                            .accessibilityIdentifier("custom-base")
                    }
                    field("API key (optional)") {
                        SecureField("Paste a key", text: $key).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    }
                    Button(finding ? "Finding models" : "Find models") { Task { await find() } }
                        .buttonStyle(CVButton(look: .outline, height: 34)).disabled(finding)
                        .accessibilityIdentifier("custom-find")
                    if let note { Text(note).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
                    if !models.isEmpty { modelList }
                    HStack(spacing: 8) {
                        input("Add a model id by hand", text: $extra).accessibilityLabel("Model id to add")
                        Button("Add id") {
                            let v = extra.trimmingCharacters(in: .whitespaces)
                            extra = ""
                            if !v.isEmpty, !models.contains(v) { manual.append(v) }
                        }
                        .buttonStyle(CVButton(look: .outline, height: 34)).disabled(extra.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                    Text("Test sends one tiny request to the model, a few tokens on your key. Only models that answer can be added.")
                        .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                .padding(20)
            }
            .background(Tone.bg)
            .navigationTitle("Add a custom provider")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(adding ? "Adding" : passed.isEmpty ? "Add" : "Add with \(passed.count)") { Task { await add() } }
                        .disabled(passed.isEmpty || problem != nil || adding)
                }
            }
            // a test speaks for one endpoint and key: changing them starts over
            .onChange(of: [type, baseUrl, key]) { found = nil; note = nil; checks = [:]; chosen = [] }
        }
    }

    private var modelList: some View {
        VStack(spacing: 0) {
            ForEach(models, id: \.self) { m in modelRow(m) }
        }
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
    }

    private func modelRow(_ m: String) -> some View {
        let ck = checks[m]
        let on = chosen.contains(m)
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 10) {
                Button {
                    if on { chosen.removeAll { $0 == m } } else { chosen.append(m) }
                } label: {
                    Image(systemName: on ? "checkmark.square.fill" : "square").foregroundStyle(on ? Tone.signal : Tone.fg3)
                }
                .buttonStyle(.plain).disabled(ck != .ok)
                .accessibilityLabel(on ? "Add \(m), on" : "Add \(m), off")
                Text(m).font(.mono(12.5)).foregroundStyle(Tone.fg).lineLimit(1)
                Spacer(minLength: 6)
                if ck == .ok { Text("Works").font(.sans(12.5)).foregroundStyle(Tone.ok) }
                if case .bad? = ck { Text("Model is not valid").font(.sans(12.5)).foregroundStyle(Tone.fault).lineLimit(1) }
                Button(ck == .testing ? "Testing" : "Test") { Task { await test(m) } }
                    .buttonStyle(CVButton(look: .outline, height: 28, size: 12.5)).disabled(ck == .testing)
                    .accessibilityIdentifier("custom-test-\(m)")
            }
            if case .bad(let d)? = ck { Text(d).font(.sans(12)).foregroundStyle(Tone.fault).padding(.leading, 28).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    private func field<C: View>(_ label: String, help: String? = nil, error: String? = nil, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.sans(13, .medium)).foregroundStyle(Tone.fg)
            content()
            if let error { Text(error).font(.sans(12)).foregroundStyle(Tone.fault) }
            else if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func input(_ hint: String, text: Binding<String>, mono: Bool = true) -> some View {
        TextField(hint, text: text).font(mono ? .mono(13) : .sans(14)).textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
    }

    private func find() async {
        tried = true
        guard problem == nil else { return }
        finding = true
        defer { finding = false }
        do {
            let r = try await hub.client.probeProvider(type: type, baseUrl: baseUrl, apiKey: key)
            found = r.models
            note = r.ok ? (r.models.isEmpty ? "It answered but listed no models. Add an id by hand." : nil) : r.detail
        } catch {
            found = []
            note = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func test(_ m: String) async {
        checks[m] = .testing
        let next: Check
        do {
            let r = try await hub.client.probeProviderModel(type: type, baseUrl: baseUrl, apiKey: key, model: m)
            next = r.ok ? .ok : .bad(r.detail ?? "It did not answer.")
        } catch {
            next = .bad((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        checks[m] = next
        if next == .ok { if !chosen.contains(m) { chosen.append(m) } } else { chosen.removeAll { $0 == m } }
    }

    private func add() async {
        let n = name.trimmingCharacters(in: .whitespaces)
        let id = Providers.customId(n, taken: taken)
        let entry: JSONValue = .object(["type": .string(type), "name": .string(n),
                                        "baseUrl": .string(baseUrl.trimmingCharacters(in: .whitespaces)), "models": .array(passed.map(JSONValue.string))])
        adding = true
        defer { adding = false }
        do {
            try await hub.client.patchConfig(.object(["providers": .object([id: entry])]))
        } catch {
            note = "Could not add. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            return
        }
        var words = "\(n) added with \(passed.count) \(passed.count == 1 ? "model" : "models")."
        let k = key.trimmingCharacters(in: .whitespacesAndNewlines)
        if !k.isEmpty {
            do { try await hub.client.setProviderKey(id, k) } catch { words = "\(n) was added, but its key was not saved. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }
        }
        await hub.loadModels(force: true)
        done(words)
        dismiss()
    }
}

/// Subscriptions setup (web settings/subscriptions.tsx): how the hub reaches CLIProxyAPI (Run it on
/// the hub, I already run CLIProxyAPI with its address and keys, Off), the models it gives, and the
/// program's version with Update. The owner's only; a member's CLIProxyAPI is the hub's to run.
struct SubscriptionsSetup: View {
    let hub: HubModel
    @Binding var status: SubscriptionsStatus
    @Binding var line: String?
    @State private var choice: String?
    @State private var busy: String?
    @State private var confirmOff = false
    @State private var url = ""
    @State private var key = ""
    @State private var mk = ""

    private static let labels = [("builtin", "Run it on the hub"), ("external", "I already run CLIProxyAPI"), ("off", "Off")]

    var body: some View {
        let s = status
        let picked = choice ?? s.mode
        CardSection(title: "How the hub reaches it") {
            ForEach(Self.labels, id: \.0) { m, label in
                VStack(alignment: .leading, spacing: 10) {
                    Button { pick(m) } label: {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: picked == m ? "largecircle.fill.circle" : "circle").foregroundStyle(picked == m ? Tone.signal : Tone.fg3)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(label).font(.sans(14)).foregroundStyle(Tone.fg)
                                Text(busy == m ? "Switching" : help(m, s)).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(picked == m ? .isSelected : [])
                    .accessibilityIdentifier("subs-mode-\(m)")
                    if m == "external" && picked == "external" { externalForm(s).padding(.leading, 30) }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
        .onAppear { if url.isEmpty { url = s.external?.url ?? s.suggested?.url ?? "" } }
        .alert("Turn subscriptions off?", isPresented: $confirmOff) {
            Button("Turn off", role: .destructive) { Task { await apply("off") } }
            Button("Cancel", role: .cancel) { choice = nil }
        } message: {
            Text(s.mode == "builtin" ? "CLIProxyAPI stops on the hub and its models leave the picker. The accounts stay signed in for when you turn it on again." : "The hub stops using your CLIProxyAPI. It keeps running for your other tools.")
        }
        let count = s.models.reduce(0) { $0 + $1.models.count }
        CardSection(title: count > 0 ? "Models  \(count)" : "Models", note: "They show in the model picker under CLIProxyAPI. Each account is asked for its own list, so new models show without an update.") {
            ForEach(s.models, id: \.self) { g in
                CardRow(label: g.label.isEmpty ? (g.account.isEmpty ? "Main" : g.account) : g.label, detail: g.models.map(\.name).joined(separator: ", ")) { EmptyView() }
            }
            if s.models.isEmpty { EmptyLine(text: "No models yet. Sign in to a plan first.") }
            Button { Task { await refreshModels() } } label: {
                CardRow(label: busy == "models" ? "Asking the accounts" : "Refresh models") { Image(systemName: "arrow.clockwise").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0)).disabled(busy != nil)
        }
        CardSection(title: "CLIProxyAPI") {
            CardRow(label: "Version", detail: Self.versionDetail(s)) {
                HStack(spacing: 10) {
                    Text(s.version ?? "none").font(.mono(13)).foregroundStyle(Tone.fg)
                    if let c = s.updater?.candidate {
                        Button(busy == "update" ? "Updating" : "Update") { Task { await update(c.tag) } }
                            .buttonStyle(CVButton(look: .outline, height: 30, size: 12.5)).disabled(busy != nil)
                            .fixedSize().accessibilityLabel("Update to \(c.tag)")
                    }
                }
            }
            if let u = s.updater, s.mode == "builtin" {
                if let c = u.candidate, c.major == true {
                    Text("\(c.tag) is a new major version. It installs only when you tap Update.").font(.sans(12.5)).foregroundStyle(Tone.warn)
                        .padding(.horizontal, 14).padding(.vertical, 8)
                }
                if let c = u.candidate, let link = c.url, let url = URL(string: link) {
                    CardRow(label: "Release notes", detail: c.publishedAt.map { "Published " + Date(timeIntervalSince1970: Double($0) / 1000).formatted(date: .abbreviated, time: .omitted) }) {
                        Link(c.tag, destination: url).font(.mono(12.5)).foregroundStyle(Tone.fg2)
                    }
                }
                if let e = u.lastError {
                    Text(u.phase == "rolledback" ? "The last update went back: \(e)" : "The last update failed: \(e)").font(.sans(12.5)).foregroundStyle(Tone.warn)
                        .padding(.horizontal, 14).padding(.vertical, 8).fixedSize(horizontal: false, vertical: true)
                }
                CardRow(label: "Install stable releases by itself", detail: "It checks each release first and goes back when the new one does not start or answer.") {
                    Toggle("Install stable releases by itself", isOn: Binding(get: { u.auto }, set: { v in Task { await channel(v) } }))
                        .labelsHidden().tint(Tone.signal).disabled(busy != nil)
                }
                if u.canRollback {
                    Button { Task { await rollback() } } label: {
                        CardRow(label: busy == "rollback" ? "Going back" : "Roll back", detail: "Put the copy before the last update back.") { Image(systemName: "arrow.uturn.backward").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: 0)).disabled(busy != nil).accessibilityIdentifier("cpa-rollback")
                }
            }
            if let b = s.binary {
                CardRow(label: "Program", detail: b.managed == true ? (b.verified == true ? "Its SHA-256 matched the release checksums and the pin in Conclave." : "Downloaded, but its checksum was not confirmed.") : "Your own copy (models.cliproxy.binary).") {
                    Text(b.path).font(.mono(12)).foregroundStyle(Tone.fg2).lineLimit(1).truncationMode(.middle)
                }
            }
            if let p = s.pinned {
                CardRow(label: "Where it comes from", detail: "A separate open source project under the MIT license. The hub downloads release \(p.version) from GitHub.") {
                    if let u = URL(string: "https://\(p.repo)") { Link(p.repo, destination: u).font(.mono(12)).foregroundStyle(Tone.fg2) }
                }
            }
        }
    }

    @ViewBuilder private func externalForm(_ s: SubscriptionsStatus) -> some View {
        let haveKey = s.external?.key == true
        let haveMk = s.external?.managementKey == true
        VStack(alignment: .leading, spacing: 10) {
            formField("Address", help: "Where it listens, for example http://192.168.1.10:8317. The /v1 part is optional.") {
                TextField("http://192.168.1.10:8317", text: $url).keyboardType(.URL).modifier(MonoInput())
            }
            formField("Client key", help: haveKey ? "A key is saved on the hub. Paste a new one to replace it." : "One of access.api-keys in its config.yaml.") {
                SecureField(haveKey ? "Saved" : "Paste the client key", text: $key).modifier(MonoInput())
            }
            formField("Management key (optional)", help: haveMk ? "Saved. Sign-in and accounts work from here." : "Lets you sign in and see accounts from here. Its config.yaml needs management.allow-remote: true unless it runs on the hub.") {
                SecureField(haveMk ? "Saved" : "management.secret-key", text: $mk).modifier(MonoInput())
            }
            Button(busy == "external" ? "Saving" : "Save and connect") { Task { await saveExternal(haveKey: haveKey) } }
                .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy != nil || url.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityIdentifier("subs-external-save")
        }
    }

    private func formField<C: View>(_ label: String, help: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.sans(13, .medium)).foregroundStyle(Tone.fg)
            content()
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func help(_ m: String, _ s: SubscriptionsStatus) -> String {
        switch m {
        case "builtin": "The hub downloads CLIProxyAPI\(s.pinned.map { " " + $0.version } ?? ""), runs it on 127.0.0.1 and keeps it running. Sign-ins stay on the hub."
        case "external": "Use the one you run on another computer. The hub needs its address and a client key; its management key adds sign-in from here."
        default: "Nothing runs. Models from subscriptions are not in the picker. Accounts already signed in stay in CLIProxyAPI for next time."
        }
    }

    /// external saves from its form; Off asks first; the others switch at once.
    private func pick(_ m: String) {
        choice = m
        if m == "external" || m == status.mode { return }
        if m == "off" { confirmOff = true; return }
        Task { await apply(m) }
    }

    private func apply(_ m: String) async {
        busy = m
        defer { busy = nil }
        do { status = try await hub.client.setSubscriptions(mode: m); choice = nil; await hub.loadModels(force: true) } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            choice = nil
        }
    }

    private func saveExternal(haveKey: Bool) async {
        busy = "external"
        defer { busy = nil }
        do {
            status = try await hub.client.setSubscriptions(mode: "external", url: url.trimmingCharacters(in: .whitespaces),
                                                           key: key.trimmingCharacters(in: .whitespaces), managementKey: mk.trimmingCharacters(in: .whitespaces))
            key = ""
            mk = ""
            choice = nil
            line = status.management ? "Connected. Sign-in works from here." : "Connected."
            await hub.loadModels(force: true)
        } catch {
            line = "Could not connect. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    static func versionDetail(_ s: SubscriptionsStatus) -> String {
        if let c = s.updater?.candidate { return "Version \(c.tag) is ready to install. The hub goes back to this one if it does not start." }
        return s.mode == "builtin" ? "The version this hub runs." : "The version that answers."
    }

    private func update(_ tag: String) async {
        await act("update", "CLIProxyAPI \(tag) is installed.") { status = try await hub.client.updateSubscriptions(tag: tag) }
    }

    private func rollback() async {
        await act("rollback", "The copy before the last update is back.") { status = try await hub.client.rollbackCpa() }
    }

    private func channel(_ on: Bool) async {
        await act("channel", on ? "Stable releases install by themselves." : "Updates wait for you.") { status.updater = try await hub.client.setCpaChannel(auto: on) }
    }

    private func act(_ id: String, _ done: String, _ op: () async throws -> Void) async {
        busy = id
        defer { busy = nil }
        do { try await op(); line = done } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func refreshModels() async {
        busy = "models"
        defer { busy = nil }
        do {
            let r = try await hub.client.refreshModels()
            let failed = r["failed"]?.array?.compactMap(\.string) ?? []
            status = (try? await hub.client.subscriptions()) ?? status
            guard await hub.loadModels(force: true) else {
                line = "The hub read its models, but this list did not load. The picker tries again when you open it."
                return
            }
            line = failed.isEmpty ? "Read again." : "Read again. Could not ask \(failed.map { String($0.split(separator: ":").first ?? "") }.joined(separator: ", "))."
        } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// A one-line mono field on the sunk ground, as the key fields.
private struct MonoInput: ViewModifier {
    func body(content: Content) -> some View {
        content.font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
            .padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
    }
}
