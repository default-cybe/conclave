import ConclaveKit
import SwiftUI

/// The project folder at the top of Extensions (web shared/ProjectPicker.tsx): No project, the folders of
/// recent sessions on the hub, or a typed path. Kept on the device; every tab passes it as cwd.
struct ExtProjectPicker: View {
    let hub: HubModel
    @Binding var cwd: String
    @State private var typing = false
    @State private var typed = ""
    @State private var err: String?

    private var home: String? { hub.devices.first { $0.id == "local" }?.info?.home }

    var body: some View {
        let recent = ExtProject.recentFolders(hub.sessions, home: home)
        let folders = !cwd.isEmpty && !recent.contains(cwd) ? [cwd] + recent : recent
        VStack(alignment: .leading, spacing: 4) {
            Menu {
                Button { cwd = "" } label: { Self.item("No project", on: cwd.isEmpty) }
                if !folders.isEmpty {
                    Section("Recent session folders on the hub") {
                        ForEach(folders, id: \.self) { p in
                            Button { cwd = p } label: { Self.item(ExtProject.shortPath(p), on: p == cwd) }
                        }
                    }
                }
                Button("Type a path…", systemImage: "keyboard") { typed = ""; typing = true }
            } label: {
                HStack(spacing: 6) {
                    Text("Project").font(.sans(13)).foregroundStyle(Tone.fg3)
                    Text(cwd.isEmpty ? "No project" : ExtProject.shortPath(cwd))
                        .font(cwd.isEmpty ? .sans(13, .medium) : .mono(12.5)).foregroundStyle(Tone.fg).lineLimit(1).truncationMode(.middle)
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 10)).foregroundStyle(Tone.fg3)
                }
                .frame(minHeight: 32)
            }
            .accessibilityIdentifier("ext-project")
            Text("Project items load from .conclave/, .claude/, .agents/, .opencode/ and .gemini/ in this folder on the hub.")
                .font(.sans(11.5)).foregroundStyle(Tone.fg4).fixedSize(horizontal: false, vertical: true)
            if let err { Text(err).font(.sans(12)).foregroundStyle(Tone.fault) }
        }
        .alert("Project folder", isPresented: $typing) {
            TextField("/home/kai/code/conclave", text: $typed).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Use") { use() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("A folder on the hub, starting with / or ~/.") }
    }

    @ViewBuilder static func item(_ s: String, on: Bool) -> some View {
        if on { Label(s, systemImage: "checkmark") } else { Text(s) }
    }

    private func use() {
        switch ExtProject.resolve(typed, home: home) {
        case .success(let p): cwd = p; err = nil
        case .failure(let f): err = f.message
        }
    }
}

/// Project trust (web shared/TrustBanner.tsx): a project's hooks and allow rules stay off until the folder
/// is trusted. Shows only when there is something to trust. Tells the parent when trust changes.
struct TrustBanner: View {
    let hub: HubModel
    let cwd: String?
    var changed: () async -> Void = {}
    @State private var info: ProjectTrustInfo?
    @State private var busy = false
    @State private var done: String?
    @State private var err: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let cwd, let t = info, t.cwd == cwd, t.needsTrust {
                Text(t.hunt ? "A Security hunt worked in this folder. Its project hooks, Preview and copy back stay off, and checks run without network, until you trust it." : "This folder has \(ExtProject.trustWhat(t)) that stay off until you trust it.")
                    .font(.sans(14)).foregroundStyle(Tone.warn).fixedSize(horizontal: false, vertical: true)
                Text((t.hunt ? "Delete its Security sessions first, and look at what they changed, .git/config too." : "Trust it only if you know who wrote these files.") + " Trust covers its subfolders too. Deny and ask rules apply either way.")
                    .font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                ForEach(t.files, id: \.self) { f in
                    Text(ExtProject.inFolder(f, cwd: cwd)).font(.mono(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                }
                if t.mcpServers > 0 {
                    Text("Its .mcp.json lists \(t.mcpServers == 1 ? "1 server" : "\(t.mcpServers) servers"). Conclave does not start those yet.")
                        .font(.sans(12)).foregroundStyle(Tone.fg3)
                }
                Button(busy ? "Trusting" : "Trust this folder") { Task { await set(cwd, true) } }
                    .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy).accessibilityIdentifier("trust-folder")
            } else if let cwd, let done {
                HStack(spacing: 8) {
                    Text(done).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                    Button("Undo") { Task { await set(cwd, false) } }.buttonStyle(CVButton(look: .quiet, height: 28)).disabled(busy)
                }
            }
            if let err { Text(err).font(.sans(12)).foregroundStyle(Tone.fault) }
        }
        .task(id: cwd) { await load() }
    }

    private func load() async {
        info = nil
        done = nil
        guard let cwd else { return }
        info = try? await hub.client.projectTrust(cwd)
    }

    private func set(_ cwd: String, _ trusted: Bool) async {
        busy = true
        defer { busy = false }
        do {
            info = try await hub.client.setProjectTrust(cwd, trusted: trusted)
            done = trusted ? "Trusted \(ExtProject.shortPath(cwd)). Its hooks and allow rules are on now." : nil
            err = nil
            await changed()
        } catch {
            err = "Could not change trust. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
