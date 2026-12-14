import ConclaveKit
import SwiftUI

/// One device (web DevicesPage DeviceDetail): the import offer, coding agents, roots, folders with
/// suggested mappings and path pairs, what runs here, the machine with its daemon update, other tools.
struct DeviceDetailView: View {
    let hub: HubModel
    let device: Device
    let back: () -> Void
    let open: (String) -> Void
    @State private var folders: DeviceFolders?
    @State private var update: DeviceUpdate?
    @State private var offer: ImportOffer?
    @State private var busy: String?
    @State private var line: String?
    @State private var editingRoots = false
    @State private var importing = false
    /// config projects.hubRoot as saved (empty: the default), and the field's text.
    @State private var hubRoot: String?
    @State private var hubRootText = ""
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var isHub: Bool { device.id == "local" }
    private var owner: Bool { !(hub.me?.isMember ?? false) }
    /// A member's tools never run on the hub's own computer: no folders of it to show.
    private var usable: Bool { !isHub || owner }

    var body: some View {
        Page(title: DeviceWords.title(device), sub: sub) {
            Button(action: back) { Label("Devices", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
        } content: {
            if let line { Text(line).font(.sans(13)).foregroundStyle(Tone.fault) }
            if let offer { offerCard(offer) }
            if sizeClass == .compact {
                main
                side
            } else {
                HStack(alignment: .top, spacing: 28) {
                    VStack(alignment: .leading, spacing: 20) { main }.frame(maxWidth: .infinity, alignment: .topLeading)
                    VStack(alignment: .leading, spacing: 20) { side }.frame(width: 300, alignment: .topLeading)
                }
            }
        }
        .task(id: device.id) { await load() }
        .sheet(isPresented: $editingRoots) { RootsSheet(hub: hub, device: device) }
        .sheet(isPresented: $importing) { MemoryImportView(hub: hub, startDevice: device.id) { importing = false } }
    }

    private var sub: String {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return (isHub ? "hub, " : "") + DeviceWords.state(device, now: now)
    }

    @ViewBuilder private var main: some View {
        CardSection(title: "Coding agents") {
            ForEach(DeviceDetailWords.harnesses(device), id: \.name) { h in CardRow(h.name, h.version, mono: true) }
            if let m = DeviceDetailWords.missing(device) { note(m) }
        }
        CardSection(title: "Roots", note: "Sessions on \(device.name) may only read and write inside these folders.") {
            ForEach(device.roots.isEmpty ? [device.info?.home.nilIfEmpty ?? "~"] : device.roots, id: \.self) { r in
                CardRow(label: r) { if device.roots.isEmpty { RowValue(text: "home folder, no roots set") } }
            }
            if !isHub {
                Button("Edit roots") { editingRoots = true }.buttonStyle(CVButton(look: .quiet, height: 30))
                    .padding(.horizontal, 8).frame(minHeight: 44).accessibilityIdentifier("device-roots-edit")
            }
        }
        if usable { foldersSections }
        running
    }

    @ViewBuilder private var foldersSections: some View {
        if let f = folders {
            CardSection(title: "Folders", note: "Where each project lives on \(device.name). A session that moves here opens the same project in its folder.") {
                if f.locations.isEmpty { note("No project folders known on \(device.name) yet. They appear when a session runs or moves here.") }
                ForEach(f.locations, id: \.self) { l in location(l) }
            }
            if !f.suggestions.isEmpty {
                CardSection(title: "Suggested (\(f.suggestions.count))") { ForEach(f.suggestions, id: \.id) { s in suggestion(s) } }
            }
            if !f.prefixes.isEmpty {
                CardSection(title: "Path pairs") {
                    ForEach(f.prefixes, id: \.id) { p in
                        textRow(DeviceDetailWords.pair(p, here: device.id, name: name), action: "Remove", key: p.id) { try await hub.client.deletePathPrefix(p.id) }
                    }
                }
            }
            if !f.syncthing.line.isEmpty { Text("Syncthing " + f.syncthing.line).font(.sans(13)).foregroundStyle(Tone.fg2) }
            if isHub, owner, let shown = f.hubRoot { projectsDrive(shown) }
        } else {
            LoadingLine()
        }
    }

    private var running: some View {
        let list = DeviceDetailWords.running(hub.sessions, device: device.id)
        return CardSection(title: "Running here (\(list.count))") {
            if list.isEmpty { note("Nothing running on \(device.name).") }
            ForEach(list) { s in
                Button { open(s.id) } label: {
                    CardRow(label: s.title.isEmpty ? "Untitled" : s.title, detail: [s.agent, s.cwd].filter { !$0.isEmpty }.joined(separator: ", ")) {
                        RowValue(text: s.status == .running ? "running" : s.status == .waitingInput ? "answer" : "approve")
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0))
            }
        }
    }

    @ViewBuilder private var side: some View {
        CardSection(title: "Machine") {
            if let i = device.info {
                CardRow("Hostname", i.hostname, mono: true)
                CardRow("System", DeviceDetailWords.system(i))
                if !i.shell.isEmpty { CardRow("Shell", i.shell, mono: true) }
                if !i.capabilities.isEmpty { CardRow("Can use", DeviceDetailWords.capabilities(i.capabilities)) }
                if let d = i.daemon { CardRow("Device agent", (d.impl == "rust" ? "Rust" : d.impl) + " " + d.version) }
                if !isHub { daemonUpdate }
            } else {
                note("Not reported yet. The device agent sends this when it connects.")
            }
            if device.createdAt > 0 { CardRow("Paired", Self.date(device.createdAt)) }
        }
        let tools = DeviceDetailWords.otherTools(device)
        if !tools.isEmpty {
            CardSection(title: "Other tools (\(tools.count))") {
                Text(tools.map { "\($0.0) \($0.1)" }.joined(separator: ", ")).font(.sans(13)).foregroundStyle(Tone.fg2)
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    @ViewBuilder private var daemonUpdate: some View {
        let v = DeviceDetailWords.update(update, online: device.online)
        if let words = v.words {
            VStack(alignment: .leading, spacing: 8) {
                Text(words).font(.sans(13)).foregroundStyle(meetingTone(v.tone)).fixedSize(horizontal: false, vertical: true)
                if v.action {
                    Button(busy == "update" ? "Sending" : "Update") { Task { await sendUpdate() } }
                        .buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy != nil).accessibilityIdentifier("daemon-update")
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// The hub only (web Folders.tsx HubRoot): where Move to hub puts copied folders.
    private func projectsDrive(_ shown: String) -> some View {
        CardSection(title: "Projects drive", note: "Move to hub copies a session's whole folder to \(shown)/<device>/<folder>. Leave empty for /srv/conclave-projects when it is mounted, else ~/conclave-projects.") {
            HStack(spacing: 8) {
                TextField(shown, text: $hubRootText)
                    .font(.mono(13.5)).foregroundStyle(Tone.fg)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onSubmit { Task { await saveHubRoot() } }
                    .accessibilityIdentifier("hub-root")
                if hubRoot != nil, hubRootText.trimmingCharacters(in: .whitespaces) != hubRoot {
                    Button(busy == "hubroot" ? "Saving" : "Save") { Task { await saveHubRoot() } }
                        .buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy != nil)
                }
            }
            .padding(.horizontal, 14).frame(minHeight: 44)
        }
    }

    private func saveHubRoot() async {
        let v = hubRootText.trimmingCharacters(in: .whitespaces)
        guard v != hubRoot else { return }
        await act("hubroot") {
            try await hub.client.patchConfig(.object(["projects": .object(["hubRoot": .string(v)])]))
            hubRoot = v
        }
    }

    private func offerCard(_ o: ImportOffer) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(o.text).font(.sans(14, .semibold)).foregroundStyle(Tone.fg)
            Text("Nothing is imported until you pick the chats. You see the cost first.").font(.sans(12)).foregroundStyle(Tone.fg3)
            HStack(spacing: 8) {
                Button("Import") { importing = true }.buttonStyle(CVButton(look: .outline, height: 32))
                Button("Not now") { Task { await act("offer") { try await hub.client.dismissImportOffer(o.device); offer = nil } } }
                    .buttonStyle(CVButton(look: .quiet, height: 32))
            }
            .padding(.top, 6)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .frame(maxWidth: 760, alignment: .leading)
        .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
        .accessibilityElement(children: .contain).accessibilityIdentifier("import-offer")
    }

    private func location(_ l: DeviceFolders.Location) -> some View {
        let key = l.projectId + ":" + l.path
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(l.projectName).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                Text(l.path).font(.mono(12.5)).foregroundStyle(Tone.fg2).lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 8)
            if sizeClass != .compact { Text(DeviceDetailWords.via(l.via)).font(.sans(12)).foregroundStyle(Tone.fg3) }
            Button(busy == key ? "Removing" : "Remove") {
                Task { await act(key) { try await hub.client.unpinLocation(project: l.projectId, device: device.id, path: l.path) } }
            }
            .buttonStyle(CVButton(look: .quiet, height: 30)).disabled(busy != nil)
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 44)
    }

    private func suggestion(_ s: DeviceFolders.Suggestion) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(s.toPath) is \(s.projectName) from \(name(s.fromDevice)) (\(s.fromPath))").font(.sans(13)).foregroundStyle(Tone.fg2)
                Text(s.reason).font(.sans(12)).foregroundStyle(Tone.fg3)
            }
            Spacer(minLength: 8)
            if device.online {
                Button(busy == s.id ? "Checking" : "Confirm") {
                    Task { await act(s.id) { try await hub.client.pinLocation(project: s.projectId, device: device.id, path: s.toPath) } }
                }
                .buttonStyle(CVButton(look: .quiet, height: 30)).disabled(busy != nil)
            } else {
                Text("confirm when online").font(.sans(12)).foregroundStyle(Tone.fg3)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 44)
    }

    private func textRow(_ text: String, action: String, key: String, _ f: @escaping () async throws -> Void) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(text).font(.sans(13)).foregroundStyle(Tone.fg2)
            Spacer(minLength: 8)
            Button(busy == key ? "Removing" : action) { Task { await act(key, f) } }.buttonStyle(CVButton(look: .quiet, height: 30)).disabled(busy != nil)
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 44)
    }

    private func note(_ s: String) -> some View {
        Text(s).font(.sans(13)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
    }

    private func name(_ id: String) -> String { hub.devices.first { $0.id == id }?.name ?? id }

    static func date(_ ms: Int64) -> String {
        Date(timeIntervalSince1970: TimeInterval(ms) / 1000).formatted(date: .abbreviated, time: .omitted)
    }

    // MARK: calls

    private func load() async {
        async let f = try? hub.client.deviceFolders(device.id)
        async let u = try? hub.client.deviceUpdates()
        async let o = try? hub.client.importOffers()
        folders = await f
        if owner { update = (await u)?.first { $0.deviceId == device.id } }
        offer = (await o)?.first { $0.device == device.id }
        if isHub, owner, hubRoot == nil, let c = try? await hub.client.hubConfig() {
            hubRoot = c["projects"]?["hubRoot"]?.string ?? ""
            hubRootText = hubRoot ?? ""
        }
    }

    private func act(_ key: String, _ f: () async throws -> Void) async {
        busy = key
        do { try await f(); line = nil } catch { line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
        busy = nil
        folders = (try? await hub.client.deviceFolders(device.id)) ?? folders
    }

    private func sendUpdate() async {
        busy = "update"
        do { update = try await hub.client.updateDeviceDaemon(device.id); line = nil } catch { line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
        busy = nil
        // follow it until it is back
        while update?.state == "sent" || update?.state == "updating" {
            try? await Task.sleep(for: .seconds(3))
            if Task.isCancelled { return }
            if let u = try? await hub.client.deviceUpdates().first(where: { $0.deviceId == device.id }) { update = u }
        }
    }
}

/// Edit roots: one folder per line; an empty list means the home folder.
private struct RootsSheet: View {
    let hub: HubModel
    let device: Device
    @State private var text = ""
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("/home/me/code", text: $text, axis: .vertical).font(.mono(13)).lineLimit(4...10)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                } footer: { Text("One folder per line. Sessions on \(device.name) may only read and write inside these. Leave empty for the home folder.") }
                if let error { Text(error).foregroundStyle(Tone.fault) }
            }
            .navigationTitle("Roots").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { Task { await save() } } }
            }
        }
        .onAppear { text = device.roots.joined(separator: "\n") }
    }

    private func save() async {
        let roots = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        do { _ = try await hub.client.setDeviceRoots(device.id, roots: roots); dismiss() } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
