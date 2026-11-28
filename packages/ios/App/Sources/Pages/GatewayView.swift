import ConclaveKit
import SwiftUI

/// Settings > Gateway keys (web settings/gateway.tsx): CLIs on other machines (Claude Code, Codex,
/// OpenCode) use the hub's models through /gw with a key of their own. Each key with its device, when it
/// was last used and Revoke; New key shows the key once with the lines to paste; each route has a switch.
struct GatewayView: View {
    let hub: HubModel
    @State private var keys: [GatewayKey]?
    @State private var config: JSONValue?
    @State private var error: String?
    @State private var line: String?
    @State private var creating = false
    @State private var made: GatewayKey?
    @State private var revoking: GatewayKey?

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        Page(title: "Gateway keys", sub: "One key per CLI and machine, so usage is counted per machine and one key can be revoked alone") {
            Button("New key") { creating = true }.buttonStyle(CVButton(look: .solid, height: 32))
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let keys {
                let live: Int = keys.filter { !$0.revoked }.count
                CardSection(title: live > 0 ? "Keys, \(live)" : "Keys", note: keys.isEmpty ? "No keys yet. New key makes one for a CLI on another machine." : nil) {
                    ForEach(GatewayWords.ordered(keys)) { k in keyRow(k, now: now) }
                }
            } else if error == nil {
                LoadingLine(text: "Reading the gateway keys")
            }
            if let c = config {
                CardSection(title: "Routes", note: "Off: that route answers 404, whatever key a client brings.") {
                    ForEach(GatewayWords.routes) { r in routeRow(r, c) }
                }
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .sheet(isPresented: $creating) {
            NewGatewayKey(hub: hub) { k in made = k; creating = false; Task { await load() } }
        }
        .sheet(item: $made) { k in MadeGatewayKey(key: k, hubURL: hubURL) }
        .confirmationDialog("Revoke \(revoking?.name ?? "")?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), titleVisibility: .visible, presenting: revoking) { k in
            Button("Revoke", role: .destructive) { Task { await revoke(k) } }
        } message: { _ in Text("A CLI that uses it gets 401 from its next call. Other keys keep working.") }
    }

    /// The address CLIs reach the hub at: its public URL, else this app's connection.
    private var hubURL: String { hub.info?.publicUrl ?? hub.client.baseURL }

    private func keyRow(_ k: GatewayKey, now: Int64) -> some View {
        let device: String = k.device.map { d in hub.devices.first { $0.id == d }?.name ?? d } ?? "any device"
        let used: String = k.lastUsedAt.map { "used " + AppWords.ago($0, now: now) } ?? "never used"
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(k.name).font(.sans(14, .medium)).foregroundStyle(k.revoked ? Tone.fg3 : Tone.fg)
                    Text(k.prefix).font(.mono(12)).foregroundStyle(Tone.fg3)
                }
                Text("\(device), \(k.agent ?? "any agent"), \(used)").font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
            }
            Spacer(minLength: 6)
            if k.revoked {
                Text("revoked").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            } else {
                Button("Revoke") { revoking = k }.buttonStyle(CVButton(look: .quietFault, height: 30))
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func routeRow(_ r: GatewayWords.Route, _ c: JSONValue) -> some View {
        let path = "gateway.routes.\(r.id)"
        let on: Bool = ConfigPath.value(c, path)?.bool ?? true
        return Toggle(isOn: Binding(get: { on }, set: { v in Task { await setRoute(path, v) } })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(r.path).font(.mono(13)).foregroundStyle(Tone.fg)
                Text(r.help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    private func load() async {
        do {
            keys = try await hub.client.gatewayKeys()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = "Could not load the keys. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        config = try? await hub.client.hubConfig()
    }

    private func setRoute(_ path: String, _ on: Bool) async {
        do {
            try await hub.client.patchConfig(ConfigPath.patch(path, .bool(on)))
            config = try? await hub.client.hubConfig()
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func revoke(_ k: GatewayKey) async {
        do {
            try await hub.client.revokeGatewayKey(k.id)
            line = "\(k.name) is revoked."
            await load()
        } catch {
            line = "Could not revoke it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        revoking = nil
    }
}

/// New key: a name and, optionally, the one device it is for.
private struct NewGatewayKey: View {
    let hub: HubModel
    let made: (GatewayKey) -> Void
    @State private var name = ""
    @State private var device = ""
    @State private var busy = false
    @State private var err: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Laptop Claude Code", text: $name)
                    Picker("Device", selection: $device) {
                        Text("Any device").tag("")
                        ForEach(hub.devices) { d in Text(d.name.isEmpty ? d.id : d.name).tag(d.id) }
                    }
                } footer: { Text("A name you will know it by. The key is shown once, after you make it.") }
                if let err { Section { Text(err).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle("New key").navigationBarTitleDisplayMode(.inline)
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
        do {
            made(try await hub.client.createGatewayKey(name.trimmingCharacters(in: .whitespaces), device: device.isEmpty ? nil : device))
        } catch {
            err = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// The key, once, with the lines each CLI needs.
private struct MadeGatewayKey: View {
    let key: GatewayKey
    let hubURL: String
    @State private var cli = "claude"
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let text: String = key.key ?? ""
        let s = GatewayWords.snippet(cli, hub: hubURL, key: text)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Copy it now. The hub keeps only a hash, so it is not shown again.").font(.sans(13.5)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
                    copyBox(text, "the key")
                    Segmented(options: [("claude", "Claude Code"), ("codex", "Codex"), ("opencode", "OpenCode")], selection: $cli)
                    Text(s.0).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    copyBox(s.1, "the lines")
                }
                .padding(20)
            }
            .background(Tone.bg)
            .navigationTitle(key.name).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func copyBox(_ text: String, _ what: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text(text).font(.mono(12.5)).foregroundStyle(Tone.fg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button { UIPasteboard.general.string = text } label: { Image(systemName: "doc.on.doc").frame(width: 28, height: 28) }
                .buttonStyle(QuietPress()).accessibilityLabel("Copy \(what)")
        }
        .padding(10).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
    }
}
