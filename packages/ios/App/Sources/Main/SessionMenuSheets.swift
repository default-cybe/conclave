import ConclaveKit
import SwiftUI

/// Move to hub or Move back, asked from the session menu.
struct HubCopyAsk: Identifiable {
    let session: Session
    let back: Bool
    var id: String { session.id + (back ? ":back" : ":to") }
}

/// Move to hub (copy the whole folder to the hub, then run there) and Move back (what changed on the
/// hub, then copy it to the device). Web chat/HubCopy.tsx. Progress comes from hubcopy.progress events.
struct HubCopySheet: View {
    let hub: HubModel
    let session: Session
    let back: Bool
    @State private var preview: HubCopyPreview?
    @State private var diff: HubBackPreview?
    @State private var error: String?
    @State private var started = false
    @State private var deleteRemoved = false
    @Environment(\.dismiss) private var dismiss

    private var progress: HubCopyProgress? {
        hub.hubCopy[session.id].flatMap { $0.direction == (back ? "back" : "to-hub") ? $0 : nil }
    }

    private var copying: Bool { started && !(progress?.finished ?? false) }

    var body: some View {
        NavigationStack {
            Form {
                if back { backBody } else { toBody }
                if let p = progress, started || !p.finished {
                    Section { Text(p.words).foregroundStyle(p.phase == "failed" ? Tone.fault : Tone.fg).accessibilityIdentifier("hubcopy-progress") }
                }
                if let error { Section { Text(error).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(back ? "Move back to \(HubCopyRecord.of(session)?.deviceName ?? "the device")" : "Move to hub")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .task {
            do {
                if back { diff = try await hub.client.hubBackPreview(session.id) } else { preview = try await hub.client.hubCopyPreview(session.id) }
            } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
        }
        .onChange(of: progress?.phase) { _, phase in if phase == "done" { started = false } }
    }

    @ViewBuilder private var toBody: some View {
        if let p = preview {
            Section {
                Text("Copies \(p.path ?? "the folder") from \(p.deviceName ?? "the device"), everything in it (node_modules, build output, .env, .git), to \(p.target ?? "the hub"), then this session runs there. The folder on \(p.deviceName ?? "the device") stays as it is.")
                    .font(.sans(14)).foregroundStyle(Tone.fg2)
                Text(p.line ?? "").font(.sans(14)).foregroundStyle(p.fits == true ? Tone.fg : Tone.fault)
            }
        } else if error == nil {
            Section { LoadingLine(text: "Measuring the folder") }
        }
    }

    @ViewBuilder private var backBody: some View {
        let rec = HubCopyRecord.of(session)
        let name = rec?.deviceName ?? "the device"
        if let d = diff {
            Section {
                Text("Copies what changed in \(rec?.hubPath ?? "the hub copy") to \(d.devicePath ?? rec?.root ?? "the folder") on \(name), then this session runs there.")
                    .font(.sans(14)).foregroundStyle(Tone.fg2)
                Text(d.line ?? "").font(.sans(14)).foregroundStyle(Tone.fg)
                if (d.conflicts ?? 0) > 0 { Text("Conflict: the file changed on \(name) too. Copy back all overwrites it there.").foregroundStyle(Tone.warn) }
                if let n = d.deviceOnly, n > 0 { Text("\(n) other files changed on \(name) only. They stay as they are.").foregroundStyle(Tone.fg2) }
                if d.online == false { Text("\(name) is offline.").foregroundStyle(Tone.fault) }
            }
            let files = d.files ?? []
            if !files.isEmpty {
                Section("Files") {
                    ForEach(files) { f in fileRow(f) }
                    if d.truncated == true { Text("More files changed than are listed. All of them are copied.").foregroundStyle(Tone.fg3) }
                }
            }
            let deleted = files.filter { $0.change == "deleted" }.count
            if deleted > 0 {
                Section {
                    Toggle("Also delete files removed on the hub (\(deleted))", isOn: $deleteRemoved).tint(Tone.signal)
                } footer: { Text("Off: nothing on \(name) is deleted.") }
            }
        } else if error == nil {
            Section { LoadingLine(text: "Comparing the hub copy with \(name)") }
        }
    }

    private func fileRow(_ f: HubBackFile) -> some View {
        DisclosureGroup {
            if let text = f.diff { Text(text).font(.mono(12)).foregroundStyle(Tone.fg).textSelection(.enabled) }
        } label: {
            HStack(spacing: 6) {
                Text(f.path).font(.mono(13)).foregroundStyle(Tone.fg).lineLimit(1).truncationMode(.middle)
                Text(f.change ?? "").font(.sans(12)).foregroundStyle(Tone.fg3)
                if f.conflict == true { Text("conflict").font(.sans(12)).foregroundStyle(Tone.warn) }
            }
        }
        .disabled(f.diff == nil)
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) { Button(copying ? "Hide" : "Cancel") { dismiss() } }
        if copying {
            ToolbarItem(placement: .destructiveAction) { Button("Cancel copy", role: .destructive) { Task { await run { try await hub.client.cancelHubCopy(session.id) }; started = false } } }
        } else if back {
            ToolbarItem(placement: .confirmationAction) {
                Menu("Copy back") {
                    Button("Copy back all") { Task { await go(skip: false) } }
                    if (diff?.conflicts ?? 0) > 0 { Button("Copy back without conflicts") { Task { await go(skip: true) } } }
                }
                .disabled(diff?.online != true)
            }
        } else {
            ToolbarItem(placement: .confirmationAction) {
                Button("Copy and move") { Task { if await run({ try await hub.client.moveToHub(session.id) }) { started = true } } }
                    .disabled(preview?.fits != true)
            }
        }
    }

    private func go(skip: Bool) async {
        if await run({ try await hub.client.moveBack(session.id, skipConflicts: skip, deleteRemoved: deleteRemoved) }) { started = true }
    }

    @discardableResult private func run(_ work: () async throws -> Void) async -> Bool {
        do { try await work(); error = nil; return true } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            return false
        }
    }
}

/// Send to friend (web friends/SendDialog.tsx, Android friends/SendToFriend.kt): pick friends, review what
/// goes (the hub answers each change with what the sanitizer took out), a title and a note, then Send.
struct SendToFriendSheet: View {
    let hub: HubModel
    let session: Session
    @State private var friends: [Friend]?
    @State private var picked: Set<String> = []
    @State private var reviewing = false
    @State private var choices: ShareChoices
    @State private var preview: FriendSharePreview?
    @State private var title = ""
    @State private var note = ""
    @State private var error: String?
    @State private var busy = false
    @State private var sent = false
    @Environment(\.dismiss) private var dismiss

    init(hub: HubModel, session: Session) {
        self.hub = hub
        self.session = session
        _choices = State(initialValue: ShareChoices(chat: session.isChat))
    }

    private var names: [String] { (friends ?? []).filter { picked.contains($0.id) }.map(\.name) }

    var body: some View {
        NavigationStack {
            Form {
                if sent {
                    Section { Text("Sent. Update sends a new revision of it, Unsend asks their hub to delete its copy. Both are under Shares.").foregroundStyle(Tone.fg) }
                } else if reviewing {
                    review
                } else {
                    pick
                }
                if let error { Section { Text(error).foregroundStyle(Tone.fault) } }
            }
            .navigationTitle(sent ? "Sent" : reviewing ? SessionMenuRules.sendLabel(names) : "Send to friend")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .task {
            let all = (try? await hub.client.friends()) ?? []
            friends = all.filter { $0.status == "active" }.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
            if friends?.count == 1, let f = friends?.first { picked = [f.id] }
        }
        // the hub answers each change; the latest answer wins
        .task(id: reviewing ? choices : nil) {
            guard reviewing else { return }
            if preview != nil { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled else { return }
            do {
                let p = try await hub.client.previewShare(session.id, choices)
                preview = p
                if title.isEmpty { title = p.title ?? session.title }
                error = nil
            } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
        }
    }

    @ViewBuilder private var pick: some View {
        if let friends {
            Section {
                if friends.isEmpty { Text("No friends yet. Add one on the Friends page.").foregroundStyle(Tone.fg3) }
                ForEach(friends) { f in
                    Button { if picked.contains(f.id) { picked.remove(f.id) } else { picked.insert(f.id) } } label: {
                        HStack {
                            Text(f.name).foregroundStyle(Tone.fg)
                            Spacer()
                            if picked.contains(f.id) { Image(systemName: "checkmark").foregroundStyle(Tone.signal) }
                        }
                    }
                    .accessibilityAddTraits(picked.contains(f.id) ? .isSelected : [])
                }
            } header: { Text("Who gets a copy") } footer: {
                Text("They get a copy of this \(session.isChat ? "chat" : "session") on their hub, as it is now. Secrets and private paths are taken out first; you see what goes before it leaves.")
            }
        } else {
            Section { LoadingLine(text: "Reading your friends") }
        }
    }

    @ViewBuilder private var review: some View {
        Section("What goes") {
            Picker("Tool output", selection: $choices.toolOutput) {
                Text("Full").tag("full")
                Text("First lines").tag("summary")
                Text("None").tag("none")
            }
            Toggle("Pictures and documents", isOn: $choices.attachments).tint(Tone.signal)
            Toggle("Thinking", isOn: $choices.thinking).tint(Tone.signal)
            if !session.isChat {
                Picker("Code", selection: $choices.code) {
                    Text("None").tag("none")
                    Text("The changes (diff)").tag("diff")
                    Text("The branch (git bundle)").tag("git-bundle")
                }
            }
        }
        if let p = preview {
            Section {
                Text(previewLine(p)).foregroundStyle(Tone.fg).accessibilityIdentifier("share-preview")
                ForEach(p.warnings ?? [], id: \.self) { Text($0).foregroundStyle(Tone.warn) }
            }
            let items = p.items ?? []
            if !items.isEmpty {
                Section {
                    ForEach(items) { item in
                        Toggle(isOn: Binding(get: { choices.keep.contains(item.id) }, set: { on in
                            if on { choices.keep.insert(item.id) } else { choices.keep.remove(item.id) }
                        })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.original ?? "").font(.mono(13)).foregroundStyle(Tone.fg).lineLimit(1).truncationMode(.middle)
                                Text(ruleWords(item.rule)).font(.sans(12)).foregroundStyle(Tone.fg3)
                            }
                        }
                        .tint(Tone.warn)
                    }
                } header: { Text("Taken out") } footer: { Text("On: it goes as it is.") }
            }
        } else {
            Section { LoadingLine(text: "Checking what goes") }
        }
        Section {
            TextField("Title", text: $title)
            TextField("A note for them", text: $note, axis: .vertical).lineLimit(1...4)
        }
    }

    private func previewLine(_ p: FriendSharePreview) -> String {
        let msgs = p.messages ?? 0
        var s = msgs == p.total || p.total == nil ? "\(msgs) messages" : "\(msgs) of \(p.total ?? msgs) messages"
        if let n = p.sessions, n > 1 { s += ", \(n - 1) subagent\(n == 2 ? "" : "s")" }
        if let b = p.bytes { s += ", about \(ByteCountFormatter.string(fromByteCount: b, countStyle: .file))" }
        return s + "."
    }

    private func ruleWords(_ rule: String?) -> String {
        switch rule {
        case "secret": "Looks like a secret"
        case "path": "A private path"
        case "privateIp": "A private IP address"
        case "email": "An email address"
        case "hostname": "A host name"
        default: "Taken out"
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if sent {
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        } else if reviewing {
            ToolbarItem(placement: .cancellationAction) { Button("Back") { reviewing = false } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Send") { Task { await send() } }.disabled(preview == nil || error != nil || busy)
            }
        } else {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) { Button("Next") { reviewing = true }.disabled(picked.isEmpty) }
        }
    }

    private func send() async {
        busy = true
        defer { busy = false }
        do {
            try await hub.client.sendShare(session.id, choices, to: Array(picked), title: title.trimmingCharacters(in: .whitespaces), note: note.trimmingCharacters(in: .whitespacesAndNewlines))
            sent = true
        } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }
}
