import ConclaveKit
import SwiftUI
import UniformTypeIdentifiers

/// Memory > Import past chats (Android memory/ImportScreen.kt, web features/import/PastChats.tsx): pick a
/// computer, tick projects, choose what to do (Chats only, Chats and learn memory, Learn memory only), read
/// the cost line, Start. Recent imports below with Pause, Resume, Cancel and Undo (30 days).
/// A project opens to its chats for picking single ones. A claude.ai or ChatGPT export (the zip or its
/// conversations.json) uploads from Files and is then picked like a computer.
struct MemoryImportView: View {
    let hub: HubModel
    let back: () -> Void
    @State private var device: String

    /// `startDevice`: the device an import offer named.
    init(hub: HubModel, startDevice: String = "local", back: @escaping () -> Void) {
        self.hub = hub
        self.back = back
        _device = State(initialValue: startDevice)
    }
    @State private var scan: ImportScan?
    @State private var picked: Set<String> = []
    @State private var mode = "chats"
    @State private var estimate: ImportEstimate?
    @State private var batches = ImportBatches()
    @State private var busy: String?
    @State private var line: String?
    @State private var error: String?
    @State private var undoing: ImportBatch?
    @State private var chatPicked: Set<String> = []
    @State private var openGroup: String?
    @State private var chats: [String: [ImportChat]] = [:]
    /// Exports uploaded this visit: device "upload:<id>" and its words.
    @State private var uploads: [(String, String)] = []
    @State private var uploadSource: String?
    @State private var uploading = false
    /// To review (web features/import/Review.tsx): memories learned from one chat only, waiting for Accept or Reject.
    @State private var review: [MemoryReviewItem] = []
    /// Reject all asked to confirm: the ids shown when it was tapped (rejecting deletes them).
    @State private var rejecting: [String]?

    var body: some View {
        Page(title: "Import past chats", sub: "From Claude Code, Codex and Gemini CLI on your computers") {
            Button(action: back) { Label("Memory", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
        } content: {
            if let line { Text(line).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            CardSection(title: "Computer") {
                Picker("Computer", selection: $device) {
                    ForEach(hub.devices.filter { $0.id == "local" || $0.online }) { d in Text(d.id == "local" ? "The hub" : d.name).tag(d.id) }
                    ForEach(uploads, id: \.0) { u in Text(u.1).tag(u.0) }
                }
                .pickerStyle(.menu).padding(.horizontal, 14).padding(.vertical, 6)
                uploadLine
            }
            ForEach((scan?.retention ?? []).filter { $0.risk == "high" }, id: \.self) { r in retentionRow(r) }
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let s = scan { projects(s) } else if error == nil { LoadingLine(text: "Reading the chats on this computer") }
            if !picked.isEmpty || !chatPicked.isEmpty { start }
            if !review.isEmpty { reviewQueue }
            if !batches.batches.isEmpty { recent }
        }
        .refreshable { await load() }
        .task(id: device) {
            chatPicked = []
            chats = [:]
            openGroup = nil
            await load()
        }
        .task(id: "\(picked.sorted())|\(chatPicked.sorted())|\(mode)") { await estimateNow() }
        .fileImporter(isPresented: Binding(get: { uploadSource != nil }, set: { if !$0 { uploadSource = nil } }), allowedContentTypes: [.zip, .json]) { result in
            let source = uploadSource ?? "claude-ai"
            if case .success(let url) = result { Task { await upload(url, source) } }
        }
        .task(id: batches.batches.contains(where: ImportWords.running)) {
            // a running batch: read the list again every 3 s while the page is open
            while batches.batches.contains(where: ImportWords.running), !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                if let b = try? await hub.client.importBatches() { batches = b }
                // learning adds memories to review as it goes
                await loadReview()
            }
        }
        .confirmationDialog("Undo this import?", isPresented: Binding(get: { undoing != nil }, set: { if !$0 { undoing = nil } }), titleVisibility: .visible, presenting: undoing) { b in
            Button("Undo", role: .destructive) { Task { await act(b, "undo") } }
        } message: { _ in Text("The chats it copied and the memories it added go. Chats you kept going in, and memories you edited, stay.") }
        .confirmationDialog(ImportWords.rejectAll(rejecting?.count ?? 0), isPresented: Binding(get: { rejecting != nil }, set: { if !$0 { rejecting = nil } }), titleVisibility: .visible, presenting: rejecting) { ids in
            Button("Reject", role: .destructive) { Task { await answer([], ids) } }
        } message: { _ in Text("They are deleted. This cannot be undone.") }
    }

    /// A CLI that deletes old chats (web PastChats risky notice): Keep 10 years sets it on the device.
    private func retentionRow(_ r: ImportRetention) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle").font(.system(size: 14)).foregroundStyle(Tone.warn)
            Text(r.text).font(.sans(13)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 6)
            if r.fixable {
                Button(busy == "keep:" + r.tool ? "Saving" : "Keep 10 years") { Task { await keep(r) } }
                    .buttonStyle(CVButton(look: .outline, height: 30)).disabled(busy != nil)
                    .accessibilityIdentifier("import-keep-\(r.tool)")
            }
        }
        .padding(12)
        .background(Tone.warn.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Tone.warn.opacity(0.35), lineWidth: 1))
    }

    private func keep(_ r: ImportRetention) async {
        busy = "keep:" + r.tool
        defer { busy = nil }
        do {
            let after = try await hub.client.fixImportRetention(device: r.device, tool: r.tool)
            scan?.retention = after
            // retention says "gemini" where the scan says "gemini-cli"
            let name = ImportWords.sourceNames[r.tool] ?? ImportWords.sourceNames[r.tool + "-cli"] ?? r.tool
            line = "\(name) keeps chats for 10 years now."
        } catch {
            line = "Could not change it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private var uploadLine: some View {
        HStack(spacing: 6) {
            if uploading {
                ProgressView().controlSize(.small)
                Text("Reading the export").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            } else {
                Text("Web chats:").font(.sans(12.5)).foregroundStyle(Tone.fg3)
                Button("Upload a claude.ai export") { uploadSource = "claude-ai" }.accessibilityIdentifier("import-upload-claude")
                Text("or").font(.sans(12.5)).foregroundStyle(Tone.fg3)
                Button("a ChatGPT export") { uploadSource = "chatgpt" }
            }
            Spacer(minLength: 0)
        }
        .font(.sans(12.5)).foregroundStyle(Tone.signal).buttonStyle(.plain)
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    @ViewBuilder private func projects(_ s: ImportScan) -> some View {
        let groups = s.groups ?? []
        let note: String? = s.offline == true ? "This computer is offline: the list is from its last scan." : groups.isEmpty ? "No chats found on this computer." : nil
        CardSection(title: "\(s.total) chats, \(s.counts.new) new", note: note) {
            ForEach(groups) { g in
                VStack(spacing: 0) {
                    groupRow(g)
                    if openGroup == g.key { chatRows(g) }
                }
            }
        }
        ForEach(s.failed, id: \.source) { f in
            Text("\(ImportWords.sourceNames[f.source] ?? f.source) could not be read: \(f.error)").font(.sans(12.5)).foregroundStyle(Tone.warn)
        }
    }

    private func groupRow(_ g: ImportGroup) -> some View {
        let on = picked.contains(g.key)
        return HStack(spacing: 0) {
            Button { if on { picked.remove(g.key) } else { picked.insert(g.key) } } label: {
                HStack(spacing: 12) {
                    Image(systemName: on ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 18)).foregroundStyle(on ? Tone.signal : Tone.fg4)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(g.name.isEmpty ? (g.cwd ?? g.key) : g.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                        Text(ImportWords.group(g)).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, 14).padding(.vertical, 10).contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0))
            .accessibilityAddTraits(on ? .isSelected : [])
            Button(openGroup == g.key ? "Hide" : "Show") { Task { await toggleGroup(g.key) } }
                .font(.sans(13)).foregroundStyle(Tone.signal).buttonStyle(.plain)
                .padding(.horizontal, 14).frame(minHeight: 44)
                .accessibilityIdentifier("import-show-\(g.key)")
        }
    }

    @ViewBuilder private func chatRows(_ g: ImportGroup) -> some View {
        if let list = chats[g.key] {
            if list.isEmpty { Text("No chats in this project.").font(.sans(12.5)).foregroundStyle(Tone.fg3).padding(.vertical, 8) }
            ForEach(list, id: \.key) { x in chatRow(x, inPicked: picked.contains(g.key)) }
        } else {
            LoadingLine(text: "Loading the chats")
        }
    }

    private func chatRow(_ x: ImportChat, inPicked: Bool) -> some View {
        let st = ImportWords.chatState(x)
        // a ticked project brings its chats already; its rows show ticked and stay put
        let on = st.pickable && (inPicked || chatPicked.contains(x.key))
        return Button { if chatPicked.contains(x.key) { chatPicked.remove(x.key) } else { chatPicked.insert(x.key) } } label: {
            HStack(spacing: 10) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 15)).foregroundStyle(on ? Tone.signal : Tone.fg4)
                VStack(alignment: .leading, spacing: 1) {
                    Text(x.title.isEmpty ? x.key : x.title).font(.sans(13.5)).foregroundStyle(st.pickable ? Tone.fg : Tone.fg2).lineLimit(1)
                    Text(ImportWords.chatLine(x) + ", " + st.word).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.leading, x.parentKey == nil ? 44 : 62).padding(.trailing, 14).padding(.vertical, 7).contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(radius: 0))
        .disabled(!st.pickable || inPicked)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func toggleGroup(_ key: String) async {
        if openGroup == key { openGroup = nil; return }
        openGroup = key
        guard chats[key] == nil else { return }
        do { chats[key] = try await hub.client.importProjectChats(device: device, project: key) } catch {
            line = "Could not list the chats. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            openGroup = nil
        }
    }

    private func upload(_ url: URL, _ source: String) async {
        uploading = true
        defer { uploading = false }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            // shortcut: reads the whole export into memory; fine for exports up to a few hundred MB
            let data = try Data(contentsOf: url)
            let r = try await hub.client.uploadImport(source: source, data: data, name: url.lastPathComponent)
            let from = ImportWords.sourceNames[r.source] ?? r.source
            uploads.append(("upload:\(r.uploadId)", "\(from) export, \(r.items) chats"))
            device = "upload:\(r.uploadId)"
            line = "Found \(r.items) \(from) conversations. Pick the ones to import below."
        } catch {
            line = "Could not read the export. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private var startTitle: String {
        let p = picked.count == 0 ? nil : "\(picked.count) \(picked.count == 1 ? "project" : "projects")"
        let c = chatPicked.isEmpty ? nil : "\(chatPicked.count) \(chatPicked.count == 1 ? "chat" : "chats")"
        return "What to do with " + [p, c].compactMap { $0 }.joined(separator: " and ")
    }

    private var start: some View {
        CardSection(title: startTitle) {
            ForEach(ImportWords.modes, id: \.0) { m in
                Button { mode = m.0 } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: mode == m.0 ? "largecircle.fill.circle" : "circle").foregroundStyle(mode == m.0 ? Tone.signal : Tone.fg4)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(m.1).font(.sans(14)).foregroundStyle(Tone.fg)
                            Text(m.2).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 8).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0))
            }
            HStack(spacing: 12) {
                Text(estimate.map { ImportWords.cost($0, mode: mode) } ?? "Counting…").font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                Button(busy == "start" ? "Starting" : "Start") { Task { await startNow() } }
                    .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil || (estimate?.sessions ?? 0) == 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    private var recent: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        return CardSection(title: "Recent imports") {
            ForEach(batches.batches.prefix(8)) { b in
                let w = ImportWords.batch(b)
                VStack(alignment: .leading, spacing: 6) {
                    Text(ImportWords.modes.first { $0.0 == b.mode }?.1 ?? b.mode).font(.sans(14)).foregroundStyle(Tone.fg)
                    Text(w.0).font(.sans(12.5)).foregroundStyle(w.1 == false ? Tone.fault : Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 8) {
                        if ImportWords.running(b) {
                            Button("Pause") { Task { await act(b, "pause") } }.buttonStyle(CVButton(look: .outline, height: 28))
                            Button("Cancel") { Task { await act(b, "cancel") } }.buttonStyle(CVButton(look: .quiet, height: 28))
                        } else if b.status == "paused" {
                            Button("Resume") { Task { await act(b, "resume") } }.buttonStyle(CVButton(look: .outline, height: 28))
                            Button("Cancel") { Task { await act(b, "cancel") } }.buttonStyle(CVButton(look: .quiet, height: 28))
                        }
                        if b.status != "undone", (b.undoUntil ?? 0) > now { Button("Undo") { undoing = b }.buttonStyle(CVButton(look: .quietFault, height: 28)) }
                    }
                    .disabled(busy != nil)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private var reviewQueue: some View {
        CardSection(title: "To review  \(review.count)", note: "Learned from one past chat only. Agents do not see them until you accept. One that shows up in a second chat is accepted on its own.") {
            if review.count > 1 {
                HStack(spacing: 8) {
                    Button("Accept all") { Task { await answer(review.map(\.id), []) } }.buttonStyle(CVButton(look: .outline, height: 30))
                        .accessibilityIdentifier("review-accept-all")
                    Button("Reject all") { rejecting = review.map(\.id) }.buttonStyle(CVButton(look: .quiet, height: 30))
                        .accessibilityIdentifier("review-reject-all")
                    Spacer(minLength: 0)
                }
                .disabled(busy != nil)
                .padding(.horizontal, 14).padding(.vertical, 8)
            }
            ForEach(review) { it in
                VStack(alignment: .leading, spacing: 6) {
                    Text(it.memory.content).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                    if let e = it.evidence, !e.isEmpty {
                        Text("\u{201C}\(e)\u{201D} \(it.sessionTitle.map { "From \($0)" } ?? "From an imported chat")").font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    }
                    HStack(spacing: 8) {
                        Button("Accept") { Task { await answer([it.id], []) } }.buttonStyle(CVButton(look: .outline, height: 28))
                        Button("Reject") { Task { await answer([], [it.id]) } }.buttonStyle(CVButton(look: .quiet, height: 28))
                        Text(it.seenCount > 1 ? "seen in \(it.seenCount) chats" : "seen in one chat").font(.sans(12)).foregroundStyle(Tone.fg3)
                    }
                    .disabled(busy != nil)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func answer(_ accept: [String], _ reject: [String]) async {
        busy = "review"
        defer { busy = nil }
        do {
            let r = try await hub.client.answerMemoryReview(accept: accept, reject: reject)
            review.removeAll { accept.contains($0.id) || reject.contains($0.id) }
            line = ImportWords.answered(r, asked: accept.count + reject.count)
            // the hub lists 200 at a time: the next ones show once these are answered
            await loadReview()
        } catch {
            line = "Could not save the answer. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    /// A hub without chat import answers 501 (none to show); a failed read keeps the rows it had.
    private func loadReview() async {
        if let r = try? await hub.client.memoryReview() { review = r }
    }

    private func load() async {
        await loadReview()
        do {
            scan = try await hub.client.importScan(device: device)
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = "Could not read the chats. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
        picked = picked.filter { k in scan?.groups?.contains { $0.key == k } ?? false }
        if let b = try? await hub.client.importBatches() { batches = b }
    }

    private func keys() async throws -> [String] {
        var out: [String] = []
        for p in picked.sorted() { out += try await hub.client.importProjectKeys(device: device, project: p) }
        return out + chatPicked.sorted().filter { !out.contains($0) }
    }

    private func estimateNow() async {
        estimate = nil
        guard !picked.isEmpty || !chatPicked.isEmpty else { return }
        do { estimate = try await hub.client.importEstimate(device: device, keys: try await keys(), mode: mode) } catch {
            if error is CancellationError { return }
            line = "Could not count it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func startNow() async {
        busy = "start"
        defer { busy = nil }
        do {
            _ = try await hub.client.startImport(device: device, keys: try await keys(), mode: mode)
            picked = []
            chatPicked = []
            line = "Started. It goes on with the app closed."
            batches = try await hub.client.importBatches()
        } catch {
            line = "Could not start it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func act(_ b: ImportBatch, _ action: String) async {
        busy = action
        defer { busy = nil; undoing = nil }
        do {
            if action == "undo" { try await hub.client.undoImport(b.id); line = "Undone." } else { _ = try await hub.client.importBatch(b.id, action) }
            batches = try await hub.client.importBatches()
            // an undo takes back the memories it learned, those to review too
            await loadReview()
        } catch {
            line = "Could not \(action) it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
