import ConclaveKit
import SwiftUI

/// Settings > Connected apps (web settings/apps.tsx): chatbots that signed in to /mcp with OAuth, what
/// each may do, when added and last used, and Revoke; then how to add Conclave to a chatbot.
struct ConnectedAppsView: View {
    let hub: HubModel
    @State private var apps: [ConnectedApp]?
    @State private var remote: RemoteStatus?
    @State private var error: String?
    @State private var line: String?
    @State private var revoking: ConnectedApp?

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        Page(title: "Connected apps", sub: "Chatbots that reach your memory through /mcp, each with only what you allowed") {
            if let error { ErrorBox(message: "Could not load the apps. " + error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let apps {
                CardSection(title: "Apps", note: apps.isEmpty ? "No apps yet. Add Conclave as a connector in claude.ai or ChatGPT, then allow it on the Conclave page that opens." : nil) {
                    ForEach(apps) { a in
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Text(a.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg)
                                    Text(AppWords.domain(a)).font(.mono(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                                }
                                Text(AppWords.line(a, now: now)).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer(minLength: 8)
                            Button("Revoke") { revoking = a }.buttonStyle(CVButton(look: .quietFault, height: 32))
                        }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            } else if error == nil {
                LoadingLine(text: "Reading the connected apps")
            }
            addToChatbot
        }
        .refreshable { await load() }
        .task { await load() }
        .confirmationDialog("Revoke \(revoking?.name ?? "")?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), titleVisibility: .visible, presenting: revoking) { a in
            Button("Revoke", role: .destructive) { Task { await revoke(a) } }
        } message: { a in Text("It loses access to your memory right away. To use it again, connect it again from \(a.host).") }
    }

    @ViewBuilder private var addToChatbot: some View {
        let out = remote?.addresses.first { $0.kind != "lan" }
        let stable: Bool = out.map { $0.kind == "stable" || ($0.kind == "own" && $0.url.hasPrefix("https://")) } ?? false
        CardSection(title: "Add Conclave to a chatbot") {
            VStack(alignment: .leading, spacing: 10) {
                if let out {
                    let url: String = out.url.replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression) + "/mcp"
                    Text("Paste this address as a custom connector. In claude.ai: Customize, Connectors, Add custom connector. In ChatGPT: Settings, Apps, then Create app (Developer mode on).")
                        .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    copyBox(url, "Connector URL")
                }
                if !stable {
                    Text(out == nil ? "claude.ai and ChatGPT reach the hub from the internet, so it needs a stable https address first. Set one up in Remote access." : "This is a quick tunnel address. It changes when the hub restarts, and the connector stops working. Set up a stable address in Remote access first.")
                        .font(.sans(13)).foregroundStyle(out == nil ? Tone.fg2 : Tone.warn).fixedSize(horizontal: false, vertical: true)
                }
                Text("Then add this line to the chatbot's custom instructions, so it reads your memory first:")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                copyBox(AppWords.memoryContextLine, "Custom instruction")
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
        }
    }

    private func copyBox(_ text: String, _ label: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Text(text).font(.mono(12.5)).foregroundStyle(Tone.fg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button { UIPasteboard.general.string = text; line = "Copied." } label: { Image(systemName: "doc.on.doc").frame(width: 28, height: 28) }
                .buttonStyle(QuietPress()).accessibilityLabel("Copy \(label)")
        }
        .padding(10).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
    }

    private func load() async {
        do {
            apps = try await hub.client.connectedApps()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
        remote = try? await hub.client.remote()
    }

    private func revoke(_ a: ConnectedApp) async {
        do {
            try await hub.client.revokeConnectedApp(a.id)
            line = "\(a.name) revoked."
            await load()
        } catch {
            line = "Could not revoke it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
