import ConclaveKit
import SwiftUI

/// Settings > Remote access (web settings/remote.tsx), owner only: how devices reach the hub from
/// anywhere (quick tunnel, Tailscale, your own URL, or local only), same network on or off, and every
/// address with Copy. Stable address: paste a Cloudflare token, pick the domain and the name, Set up;
/// Remove asks first. Tailscale has Find it. A quick tunnel has New address, a failed one Try again.
struct RemoteView: View {
    let hub: HubModel
    let back: () -> Void
    @State private var status: RemoteStatus?
    @State private var url = ""
    @State private var busy = false
    @State private var line: String?
    @State private var error: String?
    @State private var picked: String?
    @State private var token = ""
    @State private var zones: [CloudflareZone]?
    @State private var zone = ""
    @State private var name = "conclave"
    @State private var removing = false
    @State private var note: String?

    var body: some View {
        Page(title: "Remote access", sub: status.map(RemoteWords.state)) {
            SettingsBack(back: back)
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let s = status {
                stateActions(s)
                CardSection(title: "How devices reach the hub", note: "From anywhere, not only this network. Pairing codes and notification links use the address this gives.") {
                    ForEach(RemoteWords.modes, id: \.self) { m in modeRow(m, s) }
                    let shown = picked ?? s.mode
                    if shown == "tailscale" || shown == "custom" { urlForm(shown) }
                    if shown == "stable" { stableForm(s) }
                }
                CardSection(title: "Same network") {
                    CardRow(label: "Devices on this network", detail: s.lan.fixedHost.map { "The hub listens only on \($0) (server.host), so the network cannot reach it." } ?? (s.lan.on ? "On: phones and computers on this network reach the hub at its local address." : "Off: only this computer and the remote address reach the hub.")) {
                        Toggle("Devices on this network", isOn: Binding(get: { s.lan.on }, set: { v in Task { await run { try await hub.client.setRemote(lan: v) } } }))
                            .labelsHidden().tint(Tone.signal).disabled(busy)
                    }
                }
                if !s.addresses.isEmpty {
                    CardSection(title: "Addresses", note: "Paired apps keep every one and try the next when one stops answering.") {
                        ForEach(s.addresses, id: \.url) { a in
                            CardRow(label: a.url, detail: a.label) {
                                Button { UIPasteboard.general.string = a.url; line = "Copied." } label: { Image(systemName: "doc.on.doc").frame(width: 32, height: 32) }
                                    .buttonStyle(QuietPress()).accessibilityLabel("Copy \(a.url)")
                            }
                        }
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .task { await load() }
        // a tunnel that is starting reports on its own; read again until it settles
        .task(id: status?.state) {
            guard let st = status?.state, st == "installing" || st == "starting" else { return }
            try? await Task.sleep(for: .seconds(3))
            await load()
        }
    }

    /// New address for a quick tunnel that is on; Try again for one that failed (web RemoteStatusLine).
    @ViewBuilder private func stateActions(_ s: RemoteStatus) -> some View {
        let tunnel = s.mode == "quick" || s.mode == "stable"
        if (s.state == "on" && s.mode == "quick") || s.state == "error" {
            HStack(spacing: 8) {
                if s.state == "on", let u = s.url { Button("Copy address") { UIPasteboard.general.string = u; line = "Copied." }.buttonStyle(CVButton(look: .outline, height: 32)) }
                Button(s.state == "error" ? "Try again" : "New address") {
                    Task {
                        await run {
                            if tunnel { return try await hub.client.restartRemote() }
                            return try await hub.client.setRemote(mode: s.mode)
                        }
                    }
                }
                .buttonStyle(CVButton(look: s.state == "error" ? .outline : .quiet, height: 32)).disabled(busy)
            }
        }
    }

    private func modeRow(_ m: String, _ s: RemoteStatus) -> some View {
        let on = (picked ?? s.mode) == m
        return Button { Task { await pick(m, s) } } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: on ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(on ? Tone.signal : Tone.fg3).padding(.top, 2)
                VStack(alignment: .leading, spacing: 2) {
                    (Text(RemoteWords.label(m)).foregroundStyle(Tone.fg) + Text(m == "quick" ? "  suggested" : "").foregroundStyle(Tone.fg3)).font(.sans(14))
                    Text(RemoteWords.help(m)).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 10).contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0)).disabled(busy)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func urlForm(_ mode: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                TextField(mode == "tailscale" ? "https://madx.tail4e2a.ts.net" : "https://hub.example.com", text: $url)
                    .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    .accessibilityLabel(mode == "tailscale" ? "Tailscale address" : "Your address")
                if mode == "tailscale" { Button("Find it") { Task { await findTailscale() } }.buttonStyle(CVButton(look: .outline, height: 34)).disabled(busy) }
                Button("Use it") { Task { await run { try await hub.client.setRemote(mode: mode, url: url.trimmingCharacters(in: .whitespaces)) } } }
                    .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || !RemoteWords.urlOK(url))
            }
            if let note { Text(note).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }

    /// A stable address: done (with Remove), the zone and name to set up, or the token first.
    @ViewBuilder private func stableForm(_ s: RemoteStatus) -> some View {
        if let st = s.stable {
            CardRow(label: st.hostname, detail: "On \(st.zone).") {
                Button("Remove") { removing = true }.buttonStyle(CVButton(look: .quietFault, height: 32))
            }
            .confirmationDialog("Remove \(st.hostname)?", isPresented: $removing, titleVisibility: .visible) {
                Button("Remove", role: .destructive) {
                    Task {
                        await run { try await hub.client.removeStableTunnel() }
                        if let w = status?.warning { line = w }
                    }
                }
            } message: { Text("The hub deletes the tunnel and the DNS name at Cloudflare and forgets the token. Remote access turns off; paired apps can still use the same network.") }
        } else if let zones {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    TextField("conclave", text: $name).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                        .accessibilityLabel("Name in front of the domain")
                    Picker("Domain", selection: $zone) { ForEach(zones) { z in Text("." + z.name).tag(z.id) } }.labelsHidden()
                }
                let host = zones.first(where: { $0.id == zone }).map { "\(name.trimmingCharacters(in: .whitespaces)).\($0.name)" }
                Button("Set up \(host ?? "the address")") {
                    let n = name.trimmingCharacters(in: .whitespaces)
                    Task { await run { try await hub.client.setupStableTunnel(zoneId: zone, name: n.isEmpty ? "conclave" : n) } }
                }
                    .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || zone.isEmpty)
                Text("Makes a tunnel and a DNS name on that domain. Nothing else changes.").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    SecureField("Cloudflare API token", text: $token).font(.mono(13))
                        .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                    Button("Check") { Task { await checkToken() } }.buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy || token.isEmpty)
                }
                Text("Make one in the Cloudflare dashboard under My Profile, API Tokens, with Account, Cloudflare Tunnel, Edit and Zone, DNS, Edit. The hub keeps it in its secrets store and never shows it again.")
                    .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            .task(id: s.cloudflareToken) {
                guard s.cloudflareToken, let z = try? await hub.client.cloudflareZones() else { return }
                zones = z
                if zone.isEmpty { zone = z.first?.id ?? "" }
            }
        }
    }

    private func checkToken() async {
        busy = true
        defer { busy = false }
        do {
            let z = try await hub.client.cloudflareToken(token.trimmingCharacters(in: .whitespaces))
            zones = z
            zone = z.first?.id ?? ""
            token = ""
            line = nil
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func findTailscale() async {
        busy = true
        defer { busy = false }
        do {
            let ts = try await hub.client.tailscaleInfo()
            if let u = ts.url {
                url = u
                note = "Found \(ts.dnsName ?? u). If it does not answer, run \(ts.command) on the hub."
            } else {
                note = ts.installed ? "Tailscale is not connected on the hub. Run sudo tailscale up, then \(ts.command)." : "Tailscale is not installed on the hub. Install it there, or pick another option."
            }
        } catch {
            note = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func load() async {
        do {
            let s = try await hub.client.remote()
            if status == nil || url.isEmpty, s.mode == "tailscale" || s.mode == "custom" { url = s.url ?? "" }
            status = s
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// Quick and off switch at once; the others show what they need first (an address, a token and a
    /// domain). A stable address already set up switches at once.
    private func pick(_ m: String, _ s: RemoteStatus) async {
        guard m != s.mode else { picked = nil; return }
        if m == "tailscale" || m == "custom" || (m == "stable" && s.stable == nil) {
            picked = m
            return
        }
        await run { try await hub.client.setRemote(mode: m) }
    }

    private func run(_ op: () async throws -> RemoteStatus) async {
        busy = true
        defer { busy = false }
        do {
            status = try await op()
            picked = nil
            line = nil
        } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
