import ConclaveKit
import SwiftUI

private func failed(_ error: Error) -> String { "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) }

/// Model API keys (web settings/api-keys.tsx, SPEC §4): the owner's keys for their own tools to use
/// plan models through the hub, with an expiry and a budget. Pause, Revoke, New shows the key once.
struct ModelApiKeys: View {
    let hub: HubModel
    let keys: [GatewayKey]
    let changed: () -> Void
    @State private var creating = false
    @State private var made: GatewayKey?
    @State private var revoking: GatewayKey?
    @State private var line: String?

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let live = keys.filter { !$0.revoked }.count
        CardSection(title: live > 0 ? "Model API keys  \(live)" : "Model API keys", note: line ?? "Keys for your own tools to use your plan models through the hub, with an expiry and a budget.") {
            ForEach(keys) { k in
                let l = GatewayWords.apiKeyLines(k, now: now)
                let off = k.revoked || (k.expiresAt ?? .max) <= now
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(k.name).font(.sans(14, .medium)).foregroundStyle(off ? Tone.fg3 : Tone.fg)
                            Text(k.prefix).font(.mono(12)).foregroundStyle(Tone.fg3)
                            if k.paused, !off { Text("paused").font(.sans(12)).foregroundStyle(Tone.warn) }
                        }
                        Text(l.0).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                        Text(l.1).font(.mono(11.5)).foregroundStyle(Tone.fg3)
                    }
                    Spacer(minLength: 6)
                    if !off {
                        Button(k.paused ? "Resume" : "Pause") { Task { await pause(k) } }.buttonStyle(CVButton(look: .quiet, height: 30, size: 12.5))
                        Button("Revoke") { revoking = k }.buttonStyle(CVButton(look: .quietFault, height: 30, size: 12.5))
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            Button { creating = true } label: {
                CardRow(label: "New API key") { Image(systemName: "plus").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("accounts-new-api-key")
        }
        .sheet(isPresented: $creating) { NewApiKey(hub: hub) { k in creating = false; made = k; changed() } }
        .sheet(item: $made) { k in
            NavigationStack {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Copy it now. The hub keeps only a hash, so it is not shown again.").font(.sans(13.5)).foregroundStyle(Tone.warn)
                    Text(snippet(k)).font(.mono(12.5)).foregroundStyle(Tone.fg).textSelection(.enabled).padding(10).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    Button("Copy") { UIPasteboard.general.string = snippet(k) }.buttonStyle(CVButton(look: .outline, height: 32))
                    Spacer()
                }
                .padding(20).background(Tone.bg)
                .navigationTitle("API key \(k.name)").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { made = nil } } }
            }
        }
        .confirmationDialog("Revoke \(revoking?.name ?? "")?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), titleVisibility: .visible, presenting: revoking) { k in
            Button("Revoke", role: .destructive) { Task { await revoke(k) } }
        } message: { _ in Text("Tools that use it get an error from now on.") }
    }

    private func snippet(_ k: GatewayKey) -> String {
        let h = hub.info?.publicUrl ?? hub.client.baseURL
        let key = k.key ?? ""
        return "OPENAI_BASE_URL=\(h)/gw/p/cliproxy/v1\nOPENAI_API_KEY=\(key)\nANTHROPIC_BASE_URL=\(h)/gw/anthropic\nANTHROPIC_API_KEY=\(key)"
    }

    private func pause(_ k: GatewayKey) async {
        do { _ = try await hub.client.pauseGatewayKey(k.id, !k.paused); line = "\(k.name) \(k.paused ? "resumed" : "paused")."; changed() } catch { line = failed(error) }
    }

    private func revoke(_ k: GatewayKey) async {
        do { try await hub.client.revokeGatewayKey(k.id); line = "\(k.name) revoked."; changed() } catch { line = failed(error) }
        revoking = nil
    }
}

/// New API key: name, models, expiry, budget and networks (web NewApiKeyDialog).
private struct NewApiKey: View {
    let hub: HubModel
    let made: (GatewayKey) -> Void
    @State private var name = ""
    @State private var models = ""
    @State private var days = ""
    @State private var period = "day"
    @State private var requests = ""
    @State private var tokens = ""
    @State private var share = ""
    @State private var net = "both"
    @State private var busy = false
    @State private var err: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("n8n", text: $name)
                    TextField("Models: empty for all my plan models", text: $models).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Expires after days: empty for never", text: $days).keyboardType(.numberPad)
                }
                Section {
                    Picker("Budget period", selection: $period) { Text("per day").tag("day"); Text("per week").tag("week"); Text("per month").tag("month") }
                    TextField("Tokens", text: $tokens).keyboardType(.numberPad)
                    TextField("Requests", text: $requests).keyboardType(.numberPad)
                    TextField("At most % of a plan window, e.g. 20", text: $share).keyboardType(.numberPad)
                } header: { Text("Budget") } footer: { Text("A token budget may go over by one reply; request caps are exact. A key never spends saved resets.") }
                Section {
                    Picker("Network", selection: $net) { Text("Tailscale + LAN").tag("both"); Text("Tailscale").tag("tailscale"); Text("Any").tag("any") }
                }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("New API key").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Making" : "Make key") { Task { await make() } }.disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }

    private func make() async {
        busy = true
        defer { busy = false }
        let b = GatewayWords.apiKeyBody(name: name, models: models, days: days, net: net, period: period, requests: requests, tokens: tokens, share: share, now: Int64(Date().timeIntervalSince1970 * 1000))
        guard let body = b.body else { err = b.problem; return }
        do { made(try await hub.client.createApiKey(body)) } catch { err = failed(error) }
    }
}

/// Find new models (web settings/find-models.tsx, SPEC §6): the last run and the button. A model
/// CLIProxyAPI cannot route yet offers Update CLIProxyAPI, Add by hand or Wait.
struct FindModels: View {
    let hub: HubModel
    @Binding var line: String?
    @State private var d: ModelDiscovery?
    @State private var busy: String?
    @State private var ask: (id: String, c: ModelUpdateConfirm)?
    @State private var hand = false

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        CardSection(title: "Find new models", note: "Asks each account for its list, tests each new model with a 1-token call, and checks CLIProxyAPI on GitHub for the ones it cannot route yet. Runs by itself every 3 hours. Defaults stay unchanged." + (d?.at.map { " Last run \(AppWords.ago($0, now: now)), \(d?.probes ?? 0) test calls." } ?? "")) {
            Button { Task { await find() } } label: {
                CardRow(label: busy == "find" || d?.running == true ? "Finding" : "Find new models") { Image(systemName: "sparkle.magnifyingglass").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0)).disabled(busy != nil || d?.running == true).accessibilityIdentifier("accounts-find-models")
            ForEach(d?.findings ?? []) { f in
                let w = AccountWords.findingWord(f.probe)
                VStack(alignment: .leading, spacing: 4) {
                    Text(f.id).font(.mono(13)).foregroundStyle(Tone.fg)
                    Text(w.0 + (f.note.map { " \($0)" } ?? "")).font(.sans(12.5)).foregroundStyle(w.1 == .ok ? Tone.ok : w.1 == .warn ? Tone.warn : Tone.fg3)
                    Text([f.account, f.vendor].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")).font(.sans(12)).foregroundStyle(Tone.fg3)
                    if let r = f.research { Text(r.summary).font(.sans(12)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
                    if f.gap {
                        HStack(spacing: 8) {
                            if f.research?.verdict == "update-cpa", let tag = f.research?.tag {
                                Button(busy == "u" + f.id ? "Updating" : "Update CLIProxyAPI to \(tag)") { Task { await update(f.id, tag, confirm: false) } }
                                    .buttonStyle(CVButton(look: .solid, height: 30, size: 12.5)).disabled(busy != nil)
                            }
                            Button("Add by hand") { hand = true }.buttonStyle(CVButton(look: .outline, height: 30, size: 12.5)).disabled(busy != nil)
                            Button(f.waiting ? "Waiting" : "Wait") { Task { await run("w" + f.id) { d = try await hub.client.waitForModel(f.id) } } }
                                .buttonStyle(CVButton(look: .quiet, height: 30, size: 12.5)).disabled(busy != nil || f.waiting)
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            if let gone = d?.gone, !gone.isEmpty {
                Text("No plan lists these any more: \(gone.joined(separator: ", "))").font(.sans(12)).foregroundStyle(Tone.fg3).padding(.horizontal, 14).padding(.vertical, 8)
            }
        }
        .task { d = try? await hub.client.modelDiscovery() }
        .sheet(isPresented: $hand) { AddModelSheet(hub: hub) { line = "\($0) added." } }
        .alert("Install CLIProxyAPI \(ask?.c.tag ?? "")?", isPresented: Binding(get: { ask != nil }, set: { if !$0 { ask = nil } }), presenting: ask) { a in
            Button("Install anyway") { Task { await update(a.id, a.c.tag, confirm: true) } }
            Button("Cancel", role: .cancel) {}
        } message: { a in
            Text("The automatic updater would not install it: \(a.c.why.joined(separator: "; ")).\(a.c.major ? " A new major version can change how accounts and models work." : "") Text on GitHub named this release. The hub still checks it and goes back if a check fails.")
        }
    }

    private func find() async {
        await run("find") {
            let r = try await hub.client.discoverModels()
            d = r
            let n = r.findings.filter { $0.probe == "ok" }.count
            line = r.findings.isEmpty ? "No new models." : "Checked \(r.findings.count) new \(r.findings.count == 1 ? "model" : "models"). \(n) ready."
            await hub.loadModels(force: true)
        }
    }

    private func update(_ id: String, _ tag: String, confirm: Bool) async {
        await run("u" + id) {
            if let c = try await hub.client.updateCpaForModel(id, confirm: confirm) { ask = (id, c) } else { line = "CLIProxyAPI \(tag) is installed. The hub checks the model again." }
        }
    }

    private func run(_ id: String, _ op: () async throws -> Void) async {
        busy = id
        defer { busy = nil }
        do { try await op() } catch { line = failed(error) }
    }
}

/// Models added by hand (web settings/manual-models.tsx): the list with Remove, and Add model by hand.
struct ManualModels: View {
    let hub: HubModel
    @Binding var line: String?
    @State private var s: ModelExtras?
    @State private var adding = false

    var body: some View {
        CardSection(title: "Models added by hand", note: "Fill a catalog gap without changing your defaults. Capabilities can only match or restrict the copied model.") {
            ForEach(s?.extras ?? []) { m in
                CardRow(label: m.name ?? m.id, detail: "\(m.id) · \(m.vendor), like \(m.like ?? "")") {
                    Button("Remove") { Task { await remove(m) } }.buttonStyle(CVButton(look: .quietFault, height: 30, size: 12.5)).accessibilityLabel("Remove \(m.id)")
                }
            }
            Button { adding = true } label: {
                CardRow(label: "Add model by hand") { Image(systemName: "plus").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0)).disabled(s?.templates.isEmpty ?? true).accessibilityIdentifier("accounts-add-by-hand")
        }
        .task { s = try? await hub.client.modelExtras() }
        .sheet(isPresented: $adding) { AddModelSheet(hub: hub) { id in line = "\(id) added."; Task { s = try? await hub.client.modelExtras() } } }
    }

    private func remove(_ m: ModelExtra) async {
        do { s = try await hub.client.removeModelExtra(vendor: m.vendor, id: m.id); line = "\(m.id) removed."; await hub.loadModels(force: true) } catch { line = failed(error) }
    }
}

/// Add model by hand: id, catalog section, the model to copy, optional name, context and flags.
private struct AddModelSheet: View {
    let hub: HubModel
    let added: (String) -> Void
    @State private var s = ModelExtras()
    @State private var m = ModelExtra(id: "", vendor: "")
    @State private var context = ""
    @State private var busy = false
    @State private var err: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        var input = m
        input.contextWindow = Int(context)
        let errors = AccountWords.manualModelErrors(input, s)
        let t = s.templates.first { $0.vendor == m.vendor && $0.id == m.like }
        return NavigationStack {
            Form {
                Section {
                    TextField("Model id", text: $m.id).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    // a new provider or template resets the flags and the context size, as on the web
                    Picker("Provider / route", selection: Binding(get: { m.vendor }, set: { m = AccountWords.choosing(m, vendor: $0, templates: s.templates); context = "" })) {
                        Text("Choose").tag("")
                        ForEach(Array(Set(s.templates.map(\.vendor))).sorted(), id: \.self) { Text($0).tag($0) }
                    }
                    Picker("Copy capabilities from", selection: Binding(get: { m.like ?? "" }, set: { m = AccountWords.choosing(m, like: $0, templates: s.templates); context = "" })) {
                        Text("Choose").tag("")
                        ForEach(s.templates.filter { $0.vendor == m.vendor }) { Text($0.name ?? $0.id).tag($0.id) }
                    }
                    TextField("Display name, optional", text: Binding(get: { m.name ?? "" }, set: { m.name = $0.isEmpty ? nil : $0 }))
                    TextField(t?.contextWindow.map { "Context size, default \($0)" } ?? "Context size, optional", text: $context).keyboardType(.numberPad)
                    if t?.vision == true { Toggle("Vision", isOn: Binding(get: { m.vision ?? false }, set: { m.vision = $0 })) }
                    if t?.reasoning == true { Toggle("Reasoning", isOn: Binding(get: { m.reasoning ?? false }, set: { m.reasoning = $0 })) }
                } footer: { Text("Use the exact upstream id, not a model-picker prefix.") }
                if !m.id.isEmpty, let e = errors.values.sorted().first { Section { Text(e).foregroundStyle(Tone.warn) } }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("Add model by hand").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Checking" : "Add") { Task { await add(input) } }.disabled(busy || !errors.isEmpty)
                }
            }
        }
        .task { if let x = try? await hub.client.modelExtras() { s = x } }
    }

    private func add(_ input: ModelExtra) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await hub.client.addModelExtra(input)
            await hub.loadModels(force: true)
            added(input.id)
            dismiss()
        } catch { err = failed(error) }
    }
}

/// A member's API keys (web people.tsx MemberProvidersSection): per provider, whose key their calls use,
/// and their own key to Save or Remove. Their keys stay on the hub in their own file.
struct MemberProviderKeys: View {
    let hub: HubModel
    @State private var keys: [String: String] = [:]
    @State private var busy: String?
    @State private var line: String?

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let list = hub.me?.providers ?? []
        CardSection(title: list.isEmpty ? "API keys" : "API keys  \(list.count)", note: line ?? "Your keys stay on the hub in your own file. Nobody else's calls use them.") {
            if list.isEmpty { EmptyLine(text: "No providers on this hub yet.") }
            ForEach(list) { p in
                let w = Providers.accessWords(p, now: now)
                CardRow(label: Providers.info(p.provider)?.name ?? p.name, detail: "\(w.0). \(w.2)", below: !p.ownKey) {
                    if p.ownKey {
                        Button(busy == p.provider ? "Removing" : "Remove my key") { Task { await save(p, nil) } }
                            .buttonStyle(CVButton(look: .outline, height: 30, size: 12.5)).disabled(busy != nil)
                    } else {
                        HStack(spacing: 8) {
                            SecureField("Your key", text: Binding(get: { keys[p.provider] ?? "" }, set: { keys[p.provider] = $0 }))
                                .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                                .padding(.horizontal, 12).frame(height: 36).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                                .accessibilityLabel("Your \(p.name) key")
                            let k = (keys[p.provider] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            Button(busy == p.provider ? "Saving" : "Save") { Task { await save(p, k) } }
                                .buttonStyle(CVButton(look: .outline, height: 36)).disabled(k.isEmpty || busy != nil)
                        }
                    }
                }
            }
        }
    }

    private func save(_ p: ProviderAccess, _ value: String?) async {
        busy = p.provider
        defer { busy = nil }
        do {
            try await hub.client.setProviderKey(p.provider, value)
            keys[p.provider] = nil
            if let me = try? await hub.client.me() { hub.setMe(me) }
            await hub.loadModels(force: true)
            line = nil
        } catch { line = failed(error) }
    }
}
