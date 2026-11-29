import ConclaveKit
import SwiftUI

/// Memory > Import past chats (Android memory/ImportScreen.kt, web features/import/PastChats.tsx): pick a
/// computer, tick projects, choose what to do (Chats only, Chats and learn memory, Learn memory only), read
/// the cost line, Start. Recent imports below with Pause, Resume, Cancel and Undo (30 days).
/// Single chats and uploads of claude.ai or ChatGPT exports stay on the web.
struct MemoryImportView: View {
    let hub: HubModel
    let back: () -> Void
    @State private var device = "local"
    @State private var scan: ImportScan?
    @State private var picked: Set<String> = []
    @State private var mode = "chats"
    @State private var estimate: ImportEstimate?
    @State private var batches = ImportBatches()
    @State private var busy: String?
    @State private var line: String?
    @State private var error: String?
    @State private var undoing: ImportBatch?

    var body: some View {
        Page(title: "Import past chats", sub: "From Claude Code, Codex and Gemini CLI on your computers") {
            Button(action: back) { Label("Memory", systemImage: "chevron.left") }.buttonStyle(CVButton(look: .quiet, height: 32))
        } content: {
            if let line { Text(line).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            CardSection(title: "Computer") {
                Picker("Computer", selection: $device) {
                    ForEach(hub.devices.filter { $0.id == "local" || $0.online }) { d in Text(d.id == "local" ? "The hub" : d.name).tag(d.id) }
                }
                .pickerStyle(.menu).padding(.horizontal, 14).padding(.vertical, 6)
            }
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let s = scan { projects(s) } else if error == nil { LoadingLine(text: "Reading the chats on this computer") }
            if !picked.isEmpty { start }
            if !batches.batches.isEmpty { recent }
        }
        .refreshable { await load() }
        .task(id: device) { await load() }
        .task(id: "\(picked.sorted())|\(mode)") { await estimateNow() }
        .task(id: batches.batches.contains(where: ImportWords.running)) {
            // a running batch: read the list again every 3 s while the page is open
            while batches.batches.contains(where: ImportWords.running), !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                if let b = try? await hub.client.importBatches() { batches = b }
            }
        }
        .confirmationDialog("Undo this import?", isPresented: Binding(get: { undoing != nil }, set: { if !$0 { undoing = nil } }), titleVisibility: .visible, presenting: undoing) { b in
            Button("Undo", role: .destructive) { Task { await act(b, "undo") } }
        } message: { _ in Text("The chats it copied and the memories it added go. Chats you kept going in, and memories you edited, stay.") }
    }

    @ViewBuilder private func projects(_ s: ImportScan) -> some View {
        let groups = s.groups ?? []
        let note: String? = s.offline == true ? "This computer is offline: the list is from its last scan." : groups.isEmpty ? "No chats found on this computer." : nil
        CardSection(title: "\(s.total) chats, \(s.counts.new) new", note: note) {
            ForEach(groups) { g in
                Button { if picked.contains(g.key) { picked.remove(g.key) } else { picked.insert(g.key) } } label: {
                    HStack(spacing: 12) {
                        Image(systemName: picked.contains(g.key) ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 18)).foregroundStyle(picked.contains(g.key) ? Tone.signal : Tone.fg4)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(g.name.isEmpty ? (g.cwd ?? g.key) : g.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                            Text(ImportWords.group(g)).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(radius: 0))
                .accessibilityAddTraits(picked.contains(g.key) ? .isSelected : [])
            }
        }
        ForEach(s.failed, id: \.source) { f in
            Text("\(ImportWords.sourceNames[f.source] ?? f.source) could not be read: \(f.error)").font(.sans(12.5)).foregroundStyle(Tone.warn)
        }
    }

    private var start: some View {
        CardSection(title: "What to do with \(picked.count) \(picked.count == 1 ? "project" : "projects")") {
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

    private func load() async {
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
        return out
    }

    private func estimateNow() async {
        estimate = nil
        guard !picked.isEmpty else { return }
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
        } catch {
            line = "Could not \(action) it. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
