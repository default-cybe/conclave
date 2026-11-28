import ConclaveKit
import SwiftUI
import UniformTypeIdentifiers

/// Settings > Backup and restore (web settings/backup.tsx), the owner only. Download makes the hub's
/// one JSON file (sessions in or out, keys only when asked) and hands it to the share sheet; Restore
/// picks a file, says what it holds, and posts it back. What this hub already has stays as it is.
struct BackupView: View {
    let hub: HubModel
    @State private var sessions = true
    @State private var secrets = false
    @State private var settings = true
    @State private var busy: String?
    @State private var file: URL?
    @State private var picking = false
    @State private var picked: (name: String, data: Data)?
    @State private var line: String?
    @State private var failed = false

    var body: some View {
        Page(title: "Backup and restore", sub: "Settings, agents, routines, tasks, memory and sessions in one file") {
            if let line { Text(line).font(.sans(13)).foregroundStyle(failed ? Tone.fault : Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            CardSection(title: "Download a backup") {
                Toggle(isOn: $sessions) { label("Sessions", "Every session and chat with its messages. Leave them out for a smaller file.") }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                Toggle(isOn: $secrets) { label("Keys and secrets", "Provider keys, bot tokens and passwords from your settings. Anyone with the file can use them.") }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                HStack(spacing: 10) {
                    Button(busy == "download" ? "Making the file" : "Make the backup") { Task { await download() } }
                        .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                    if let file {
                        ShareLink(item: file) { Label("Save or send", systemImage: "square.and.arrow.up") }.font(.sans(13.5, .medium))
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
            CardSection(title: "Restore from a backup", note: "New sessions, notes and tasks are added. Agents and routines from the file replace ones with the same name.") {
                Toggle(isOn: $settings) { label("Settings", "Defaults, permissions, hooks, notifications and the rest replace the ones here. This hub keeps its own address and token.") }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                if let picked {
                    CardRow(picked.name, ByteCountFormatter.string(fromByteCount: Int64(picked.data.count), countStyle: .file))
                }
                HStack(spacing: 10) {
                    Button(picked == nil ? "Pick a backup file" : "Pick another") { picking = true }.buttonStyle(CVButton(look: .outline, height: 32))
                    if picked != nil {
                        Button(busy == "restore" ? "Restoring" : "Restore") { Task { await restore() } }
                            .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.json]) { r in
            guard case .success(let url) = r else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            if let d = try? Data(contentsOf: url) { picked = (url.lastPathComponent, d) } else { show("Could not read that file.", fault: true) }
        }
    }

    private func label(_ title: String, _ help: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.sans(14)).foregroundStyle(Tone.fg)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func show(_ s: String, fault: Bool) {
        line = s
        failed = fault
    }

    private func download() async {
        busy = "download"
        defer { busy = nil }
        do {
            let data = try await hub.client.backupFile(sessions: sessions, secrets: secrets)
            let url = FileManager.default.temporaryDirectory.appending(path: BackupWords.fileName(hub: hub.info?.name ?? "hub", at: Date()))
            // with keys inside, the file stays only as long as the app needs it to hand it over
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            file = url
            show(secrets ? "Ready. It holds your keys: keep it somewhere safe." : "Ready. Save it to Files or send it.", fault: false)
        } catch {
            show("Could not make the backup. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription), fault: true)
        }
    }

    private func restore() async {
        guard let picked else { return }
        busy = "restore"
        defer { busy = nil }
        do {
            let r = try await hub.client.restore(picked.data, settings: settings)
            show("Backup restored. " + BackupWords.result(r), fault: false)
            self.picked = nil
            await hub.load()
        } catch {
            show("Could not restore it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription), fault: true)
        }
    }
}
