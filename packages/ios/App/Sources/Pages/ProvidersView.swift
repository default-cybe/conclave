import ConclaveKit
import SwiftUI

/// Settings > Providers (Android ProvidersScreen, web settings/providers.tsx): the keyed providers,
/// each checked when the page opens (a list of models, never a paid request). A row opens its keys,
/// on or off, base URL and models (ProviderSheet). Coding agents as engines close the page.
/// Keys go to the hub and never come back. Owner only; sign-in plans are on Subscriptions.
struct ProvidersView: View {
    let hub: HubModel
    let back: () -> Void
    /// A card on Accounts (iPad): no scroll of its own and no way back.
    var embedded = false
    @State private var withKeys: Set<String>?
    /// config.providers: catalog entries and custom endpoints.
    @State private var cfg: [String: Providers.Cfg] = [:]
    @State private var addingCustom = false
    @State private var removingCustom: String?
    @State private var tests: [String: (String, Bool)] = [:]
    @State private var editing: KeyProvider?
    @State private var adding = false
    @State private var line: String?
    @State private var error: String?

    var body: some View {
        Page(title: "Providers", sub: "API keys the hub calls models with", embedded: embedded) {
            if !embedded { SettingsBack(back: back) }
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let withKeys {
                let rows = Providers.rows(cfg, keys: withKeys)
                CardSection(title: "Keys", note: "Keys live on the hub only, encrypted with the hub key. Phones and other computers never receive them. Each key is checked when this page opens: a list of models, never a paid request.") {
                    if rows.isEmpty { EmptyLine(text: "No keys yet. Add one below, or sign in to an AI plan on Subscriptions.") }
                    ForEach(rows, id: \.self) { id in
                        let custom = !Providers.catalog.contains { $0.id == id }
                        let p = Providers.info(id) ?? KeyProvider(id: id, name: Providers.label(id, cfg[id]), description: "", keyPrefix: nil)
                        Button { editing = p } label: {
                            CardRow(label: p.name, detail: custom ? cfg[id]?.baseUrl : nil) {
                                let w = tests[id] ?? ("Checking", true)
                                Text(w.0).font(.sans(13)).foregroundStyle(w.1 ? Tone.fg2 : Tone.fault).lineLimit(1)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(QuietPress(radius: 0))
                        .contextMenu {
                            if custom { Button("Remove provider", systemImage: "trash", role: .destructive) { removingCustom = id } }
                        }
                    }
                    if !Providers.addable(rows).isEmpty {
                        Button { adding = true } label: {
                            CardRow(label: "Add a provider") { Image(systemName: "plus").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
                        }
                        .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("add-provider")
                    }
                    Button { addingCustom = true } label: {
                        CardRow(label: "Add a custom provider", detail: "Any OpenAI or Anthropic compatible endpoint") { Image(systemName: "plus").foregroundStyle(Tone.fg3) }.contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(radius: 0)).accessibilityIdentifier("add-custom-provider")
                }
                engines
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
        .confirmationDialog("Add a provider", isPresented: $adding, titleVisibility: .visible) {
            ForEach(Providers.addable(Providers.keyedRows(withKeys ?? []))) { p in Button("\(p.name): \(p.description)") { editing = p } }
        }
        .sheet(item: $editing) { p in
            ProviderSheet(hub: hub, provider: p, cfg: cfg[p.id]) { tests[p.id] = nil; Task { await load() } }
        }
        .sheet(isPresented: $addingCustom) {
            CustomProviderSheet(hub: hub, taken: Array(cfg.keys)) { words in line = words; Task { await load() } }
        }
        .alert("Remove \(removingCustom.map { Providers.label($0, cfg[$0]) } ?? "")?", isPresented: Binding(get: { removingCustom != nil }, set: { if !$0 { removingCustom = nil } }), presenting: removingCustom) { id in
            Button("Remove", role: .destructive) { Task { await removeCustom(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Its models leave the picker, and its key is deleted from the hub.")
        }
    }

    /// Coding agents as engines (web HarnessLoginRow): each CLI with its own login, on or off.
    private var engines: some View {
        CardSection(title: "Coding agents", note: "Run a session on a coding agent with its own plan login, on a paired machine.") {
            ForEach(Providers.harnessRows(cfg)) { h in
                let on = cfg[h.id]?.enabled ?? true
                CardRow(label: h.name, detail: "With your \(h.plan) login") {
                    HStack(spacing: 10) {
                        let w = on ? tests[h.id].map { $0.1 ? "Signed in" : "Not found" } ?? "Checking" : "Off"
                        Text(w).font(.sans(13)).foregroundStyle(on && tests[h.id]?.1 == true ? Tone.ok : Tone.fg3).lineLimit(1)
                        Toggle("Use \(h.name) as an engine", isOn: Binding(get: { on }, set: { v in Task { await setEngine(h.id, v) } }))
                            .labelsHidden().tint(Tone.signal)
                    }
                }
            }
        }
    }

    private func setEngine(_ id: String, _ on: Bool) async {
        do {
            try await hub.client.patchConfig(.object(["providers": .object([id: .object(["enabled": .bool(on)])])]))
            tests[id] = nil
            await load()
            await hub.loadModels(force: true)
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func load() async {
        do {
            let keys = Providers.withKeys(try await hub.client.configSecrets())
            cfg = Providers.configs(try await hub.client.hubConfig())
            withKeys = keys
            error = nil
            // one check at a time, each row filled as it answers
            let engines = Providers.harnessRows(cfg).filter { cfg[$0.id]?.enabled != false }.map(\.id)
            for id in Providers.rows(cfg, keys: keys) + engines where tests[id] == nil {
                do { tests[id] = Providers.testWords(try await hub.client.testProvider(id)) } catch {
                    if error is CancellationError { return }
                    tests[id] = ("Could not check", false)
                }
            }
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// web providers.tsx remove: the key first, then the entry (null removes it, PATCH /api/config).
    private func removeCustom(_ id: String) async {
        do {
            if withKeys?.contains(id) == true { try await hub.client.setProviderKey(id, nil) }
            try await hub.client.patchConfig(.object(["providers": .object([id: .null])]))
            line = "\(Providers.label(id, cfg[id])) removed."
            tests[id] = nil
            await load()
            await hub.loadModels(force: true)
        } catch {
            line = "Could not remove. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}

/// Settings > Subscriptions (Android SubscriptionsScreen, web components/subscriptions): sign in
/// to a Claude, ChatGPT or Gemini plan through the hub's CLIProxyAPI. The provider's page opens in
/// Safari; it ends on a localhost page this device cannot load, so its address is pasted back.
/// The first sign-in starts the built-in CLIProxyAPI. Tokens stay on the hub.
struct SubscriptionsView: View {
    let hub: HubModel
    let back: () -> Void
    var embedded = false
    @State private var status: SubscriptionsStatus?
    @State private var more = false
    @State private var flow: SignInStart?
    @State private var flowName = ""
    @State private var pasted = ""
    @State private var busy = false
    @State private var line: String?
    @State private var error: String?
    @State private var signingOut: SubscriptionAccount?
    @Environment(\.openURL) private var openURL

    var body: some View {
        Page(title: "Subscriptions", sub: status.map { s in let l = Providers.statusLine(s); return l.0 + " " + l.1 }, embedded: embedded) {
            if !embedded { SettingsBack(back: back) }
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let s = status {
                // a member's plans run on a CLIProxyAPI the hub starts for them alone at the first sign-in
                // (web member-plans.tsx); how the hub reaches one is the owner's, so it is never their fix
                if hub.me?.isMember == true {
                    Text("Your own plans, on a CLIProxyAPI the hub runs for you alone. The first sign-in starts it; signing out of the last plan stops it and deletes it.")
                        .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                } else if !Providers.usable(s) {
                    Text(s.managementNote ?? "Sign in needs the hub's CLIProxyAPI with its management key. Add it under How the hub reaches it.")
                        .font(.sans(13)).foregroundStyle(Tone.warn)
                }
                if let f = flow { signingIn(f) }
                CardSection(title: "Sign in", note: "Tap a plan to sign in, or to add another account. Tokens stay on the hub.") {
                    ForEach(Providers.rows(s, more: more)) { p in
                        CardRow(label: p.name, detail: "\(p.plan.isEmpty ? p.name : p.plan). \(Providers.who(s, p))") {
                            Button(Providers.action(s, p)) { Task { await start(p) } }
                                .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy || flow != nil || !Providers.usable(s))
                        }
                    }
                    if !more, s.providers.contains(where: \.more), !s.providers.contains(where: { $0.more && $0.accounts > 0 }) {
                        Button { more = true } label: { CardRow(label: "More plans") { Image(systemName: "chevron.down").foregroundStyle(Tone.fg3) }.contentShape(Rectangle()) }
                            .buttonStyle(QuietPress(radius: 0))
                    }
                }
                if !s.accounts.isEmpty {
                    CardSection(title: "Accounts") {
                        ForEach(s.accounts) { a in
                            let w = Providers.accountWord(a.state)
                            CardRow(label: Providers.accountLabel(a), detail: ([a.providerName, a.detail].compactMap { $0 }).joined(separator: ". ")) {
                                HStack(spacing: 10) {
                                    Text(w.0).font(.sans(13)).foregroundStyle(toneColor(w.1))
                                    Menu {
                                        if a.canRefresh { Button("Refresh", systemImage: "arrow.clockwise") { Task { await refresh(a) } } }
                                        Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { signingOut = a }
                                    } label: { Image(systemName: "ellipsis").frame(width: 32, height: 32) }
                                        .accessibilityLabel("\(Providers.accountLabel(a)) actions")
                                }
                            }
                        }
                    }
                }
                // the owner's: mode, external address and keys, models, version (web SubscriptionsSection)
                if hub.me?.isMember != true {
                    SubscriptionsSetup(hub: hub, status: Binding(get: { status ?? s }, set: { status = $0 }), line: $line)
                    if s.mode == "builtin" {
                        FindModels(hub: hub, line: $line)
                        ManualModels(hub: hub, line: $line)
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
        // a device or caught redirect sign-in finishes on the hub: ask until it says so
        .task(id: flow?.state) {
            guard let f = flow, !Providers.needsPaste(f) else { return }
            while !Task.isCancelled, flow?.state == f.state {
                try? await Task.sleep(for: .seconds(2))
                if let st = try? await hub.client.signInStatus(f.state), st.status != "wait" { await finished(st) }
            }
        }
        .alert("Sign out \(signingOut.map(Providers.accountLabel) ?? "")?", isPresented: Binding(get: { signingOut != nil }, set: { if !$0 { signingOut = nil } }), presenting: signingOut) { a in
            Button("Sign out", role: .destructive) { Task { await remove(a) } }
            if a.canRefresh { Button("Refresh instead") { Task { await refresh(a) } } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Sessions on this plan stop using it. Sign in again any time.")
        }
    }

    @ViewBuilder private func signingIn(_ f: SignInStart) -> some View {
        CardSection(title: "Signing in to \(flowName)") {
            VStack(alignment: .leading, spacing: 10) {
                Text(Providers.waitingLine(f, name: flowName)).font(.sans(13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                if let code = f.userCode { Text(code).font(.mono(22, .semibold)).foregroundStyle(Tone.fg).textSelection(.enabled) }
                if Providers.needsPaste(f) {
                    TextField("http://localhost:.../callback?code=...", text: $pasted)
                        .font(.mono(12.5)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        .padding(.horizontal, 12).frame(height: 40).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                        .accessibilityLabel("Address from the browser bar")
                }
                HStack(spacing: 8) {
                    if Providers.needsPaste(f) {
                        Button(busy ? "Finishing" : "Finish") { Task { await paste(f) } }
                            .buttonStyle(CVButton(look: .solid, height: 36)).disabled(busy || pasted.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                    Button("Open again") { if let u = URL(string: f.url) { openURL(u) } }.buttonStyle(CVButton(look: .outline, height: 36))
                    Button("Cancel") { Task { try? await hub.client.cancelSignIn(f.state); flow = nil; pasted = "" } }.buttonStyle(CVButton(look: .quiet, height: 36))
                }
            }
            .padding(14)
        }
    }

    private func load() async {
        do {
            status = try await hub.client.subscriptions()
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func start(_ p: SubscriptionProvider) async {
        busy = true
        line = nil
        defer { busy = false }
        do {
            if let s = status, Providers.needsStart(s) { status = try await hub.client.startBuiltinSubscriptions() }
            let f = try await hub.client.startSignIn(p.id)
            flowName = p.name
            pasted = ""
            flow = f
            if let u = URL(string: f.url) { openURL(u) }
        } catch {
            line = "Could not start. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func paste(_ f: SignInStart) async {
        busy = true
        defer { busy = false }
        do {
            await finished(try await hub.client.finishSignIn(f.state, url: pasted.trimmingCharacters(in: .whitespacesAndNewlines)))
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func finished(_ st: SignInStatus) async {
        guard st.status != "wait" else { return }
        flow = nil
        pasted = ""
        line = st.status == "ok" ? "Signed in." : st.error ?? "Sign in did not finish."
        await load()
        if st.status == "ok" { await hub.loadModels(force: true) }
    }

    private func remove(_ a: SubscriptionAccount) async {
        do { status = try await hub.client.removeSubscriptionAccount(a.name); await hub.loadModels(force: true) } catch { line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }

    private func refresh(_ a: SubscriptionAccount) async {
        do { status = try await hub.client.refreshSubscriptionAccount(a.name); await hub.loadModels(force: true) } catch { line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }
}

/// The way back from a page Settings opened (the page sits in the split view's detail column).
struct SettingsBack: View {
    let back: () -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        // a phone keeps the chevron alone: the word next to a page's own button was cut to "Settin..."
        Button(action: back) {
            if sizeClass == .compact { Image(systemName: "chevron.left").frame(width: 32) } else { Label("Settings", systemImage: "chevron.left") }
        }
        .buttonStyle(CVButton(look: .quiet, height: 32)).accessibilityLabel("Settings").accessibilityIdentifier("settings-back")
    }
}

/// A free function, not an extension: inside an extension of Providers.Tone, `Tone` would mean that enum.
private func toneColor(_ t: Providers.Tone) -> Color {
    switch t {
    case .ok: Tone.ok
    case .live: Tone.signal
    case .dim: Tone.fg3
    case .warn: Tone.warn
    case .fault: Tone.fault
    }
}
