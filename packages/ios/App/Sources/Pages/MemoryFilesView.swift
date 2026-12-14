import ConclaveKit
import SwiftUI

/// Memory > Files (web memory/ImportExport.tsx): read other tools' memory files on a device, preview
/// what would be saved and changed, then import; export all memory as markdown to share, or write it
/// into a folder on a device. Past chats open the import page.
struct MemoryFilesSection: View {
    let hub: HubModel
    let openPastChats: () -> Void
    @State private var device = "local"
    @State private var cwd = ""
    @State private var force = false
    @State private var busy: String?
    @State private var preview: MemoryFileImport?
    @State private var done: String?
    @State private var error: String?
    @State private var showMissing = false
    // export
    @State private var layout = "single"
    @State private var includeImported = false
    @State private var export: MemoryExport?
    @State private var shareURLs: [URL] = []
    @State private var exportError: String?
    @State private var exportDevice = "local"
    @State private var exportDir = ""
    @State private var written: String?

    private var online: [Device] { hub.devices.filter { $0.id == "local" || $0.online } }
    private func name(_ id: String) -> String { id == "local" ? "the hub" : hub.devices.first { $0.id == id }?.name ?? id }

    var body: some View {
        pastChats
        importCard
        if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
        if let p = preview { previewCards(p) }
        if let done { Text(done).font(.sans(13.5)).foregroundStyle(Tone.ok).accessibilityIdentifier("memfiles-done") }
        exportCard
        if let e = export { exportPreview(e) }
        writeCard
    }

    private var pastChats: some View {
        CardSection(title: "Past chats", note: "Claude Code, Codex and Gemini CLI chats on your machines, and claude.ai or ChatGPT exports.") {
            Button(action: openPastChats) {
                HStack {
                    Text("Import past chats").font(.sans(14)).foregroundStyle(Tone.fg)
                    Spacer()
                    Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Tone.fg4)
                }
                .padding(.horizontal, 14).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(QuietPress(radius: 0))
        }
    }

    // MARK: import

    private var importCard: some View {
        CardSection(title: "Memory files from other tools", note: "Claude Code, Codex, Gemini CLI and OpenCode keep what they know about you in markdown files. Lines that look like keys are dropped.") {
            CardRow(label: "Device") {
                Picker("Device", selection: $device) {
                    ForEach(online) { d in Text(d.id == "local" ? "The hub" : d.name).tag(d.id) }
                }
                .pickerStyle(.menu)
            }
            CardRow(label: "Project folder", detail: "Optional. Also reads that project's CLAUDE.md, AGENTS.md and GEMINI.md.", below: true) {
                TextField("~/code/app", text: $cwd)
                    .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .accessibilityIdentifier("memfiles-cwd")
            }
            Toggle("Read files again even if they did not change", isOn: $force)
                .font(.sans(14)).tint(Tone.signal).padding(.horizontal, 14).frame(minHeight: 44)
            HStack {
                Button(busy == "preview" ? "Reading" : "Preview") { Task { await run(dry: true) } }
                    .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                    .accessibilityIdentifier("memfiles-preview")
                Spacer()
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        .onChange(of: device) { reset() }
        .onChange(of: cwd) { reset() }
        .onChange(of: force) { reset() }
    }

    @ViewBuilder private func previewCards(_ r: MemoryFileImport) -> some View {
        let found = r.files.filter { $0.status != "missing" }
        let missing = r.files.filter { $0.status == "missing" }
        let shown = found + (showMissing ? missing : [])
        let none = "None of the memory files exist on \(name(device)). Try another device, or add a project folder."
        CardSection(title: "Files, \(found.count)", note: found.isEmpty ? none : nil) {
            ForEach(shown, id: \.path) { f in fileLine(f) }
            if !missing.isEmpty {
                Button(showMissing ? "Hide files not found" : "\(missing.count) not found") { showMissing.toggle() }
                    .font(.sans(13)).foregroundStyle(Tone.signal).buttonStyle(.plain)
                    .padding(.horizontal, 14).frame(minHeight: 40)
            }
        }
        if !r.proposed.isEmpty {
            CardSection(title: "New notes, \(r.proposed.count)") {
                ForEach(Array(r.proposed.enumerated()), id: \.offset) { _, p in
                    note(p.content, MemoryFileWords.proposed(p))
                }
            }
        }
        if !r.proposedUpdates.isEmpty {
            CardSection(title: "Changes to notes you have, \(r.proposedUpdates.count)") {
                ForEach(r.proposedUpdates, id: \.id) { u in
                    note(u.content, "From \(MemoryFileWords.tilde(u.file))")
                }
            }
        }
        importBar(r)
    }

    private func importBar(_ r: MemoryFileImport) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if let label = MemoryFileWords.importLabel(r) {
                Button(busy == "import" ? "Importing" : label) { Task { await run(dry: false) } }
                    .buttonStyle(CVButton(look: .solid, height: 34)).disabled(busy != nil)
                    .accessibilityIdentifier("memfiles-import")
            } else {
                Text("Nothing new to import.").font(.sans(13.5)).foregroundStyle(Tone.fg2)
            }
            if let d = MemoryFileWords.dropped(r.dropped) { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
        }
    }

    private func fileLine(_ f: MemoryFileImport.File) -> some View {
        let s = MemoryFileWords.status(f)
        let tone: Color = f.status == "error" ? Tone.fault : s.strong ? Tone.fg2 : Tone.fg3
        return VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(MemoryFileWords.tilde(f.path)).font(.mono(12.5)).foregroundStyle(f.status == "missing" ? Tone.fg3 : Tone.fg)
                    .lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 6)
                Text(s.word).font(.sans(12)).foregroundStyle(tone)
            }
            Text(MemoryFileWords.origin(f)).font(.sans(12)).foregroundStyle(Tone.fg3)
            if let e = f.error {
                Text("\(e) \(MemoryFileWords.hint(e))").font(.sans(12)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func note(_ text: String, _ line: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(text).font(.sans(14)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
            Text(line).font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func reset() {
        preview = nil
        done = nil
        error = nil
    }

    private func run(dry: Bool) async {
        busy = dry ? "preview" : "import"
        defer { busy = nil }
        let dir = cwd.trimmingCharacters(in: .whitespaces)
        do {
            let r = try await hub.client.importMemoryFiles(device: device, cwd: dir, force: force, dryRun: dry)
            error = nil
            if dry {
                preview = r
                done = nil
            } else {
                preview = nil
                done = MemoryFileWords.imported(r, device: name(device))
            }
        } catch {
            let msg = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            self.error = "Failed. " + msg
        }
    }

    // MARK: export

    private var layoutWords: String {
        layout == "single"
            ? "conclave-memory.md, grouped by profile, facts and sessions."
            : "Basic Memory style notes under conclave-memory/. Write them to their own folder, not your Basic Memory notes."
    }

    private var exportCard: some View {
        CardSection(title: "Export", note: "All memory as markdown, for a backup or a git repo. The order is stable, so a nightly export shows only real changes.") {
            CardRow(label: "Layout", detail: layoutWords, below: true) {
                Segmented(options: [("single", "One file"), ("folder", "Folder of notes")], selection: $layout, id: "exportlayout")
            }
            Toggle(isOn: $includeImported) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Include notes imported from connections").font(.sans(14)).foregroundStyle(Tone.fg)
                    Text("They already live in those stores.").font(.sans(12)).foregroundStyle(Tone.fg3)
                }
            }
            .tint(Tone.signal).padding(.horizontal, 14).padding(.vertical, 8)
            HStack(spacing: 8) {
                Button(busy == "export" ? "Loading" : "Show the export") { Task { await loadExport() } }
                    .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
                    .accessibilityIdentifier("memfiles-export")
                if !shareURLs.isEmpty { shareButton }
                Spacer()
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        .onChange(of: layout) { clearExport() }
        .onChange(of: includeImported) { clearExport() }
    }

    private var shareButton: some View {
        let label = shareURLs.count == 1 ? "Share \(shareURLs[0].lastPathComponent)" : "Share \(shareURLs.count) files"
        return ShareLink(items: shareURLs) { Label(label, systemImage: "square.and.arrow.up") }
            .buttonStyle(CVButton(look: .solid, height: 32))
            .accessibilityIdentifier("memfiles-share")
    }

    @ViewBuilder private func exportPreview(_ e: MemoryExport) -> some View {
        Text(MemoryFileWords.exportCount(e)).font(.sans(12.5)).foregroundStyle(Tone.fg3)
        ForEach(e.files.prefix(3), id: \.path) { f in exportFile(f) }
        if let exportError { Text(exportError).font(.sans(13)).foregroundStyle(Tone.fault) }
    }

    private func exportFile(_ f: MemoryExport.File) -> some View {
        let lines = f.content.split(separator: "\n", omittingEmptySubsequences: false)
        let head = lines.prefix(16).joined(separator: "\n")
        return VStack(alignment: .leading, spacing: 6) {
            Text(f.path).font(.mono(12)).foregroundStyle(Tone.fg2)
            Text(lines.count > 16 ? head + "\n…" : head)
                .font(.mono(12)).foregroundStyle(Tone.fg).frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        }
        .padding(12)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }

    private var writeCard: some View {
        CardSection(title: "Write to a folder on a device", note: written) {
            CardRow(label: "Device") {
                Picker("Device", selection: $exportDevice) {
                    ForEach(online) { d in Text(d.id == "local" ? "The hub" : d.name).tag(d.id) }
                }
                .pickerStyle(.menu)
            }
            CardRow(label: "Folder", below: true) {
                TextField("~/notes/conclave-export", text: $exportDir)
                    .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            HStack {
                Button(busy == "write" ? "Writing" : "Write files") { Task { await writeFiles() } }
                    .buttonStyle(CVButton(look: .outline, height: 32))
                    .disabled(busy != nil || exportDir.trimmingCharacters(in: .whitespaces).isEmpty)
                Spacer()
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    private func clearExport() {
        export = nil
        shareURLs = []
        exportError = nil
        written = nil
    }

    private func loadExport() async {
        busy = "export"
        defer { busy = nil }
        do {
            let e = try await hub.client.exportMemory(layout: layout, includeImported: includeImported)
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("memory-export-\(UUID().uuidString.prefix(8))")
            shareURLs = try MemoryFileWords.writeExport(e, into: dir)
            export = e
            exportError = nil
        } catch {
            exportError = "Could not load the export. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func writeFiles() async {
        busy = "write"
        defer { busy = nil }
        let dir = exportDir.trimmingCharacters(in: .whitespaces)
        do {
            let w = try await hub.client.exportMemoryTo(dir: dir, device: exportDevice, layout: layout, includeImported: includeImported)
            let files = "\(w.files.count) \(w.files.count == 1 ? "file" : "files")"
            written = "Wrote \(w.count) memories in \(files) to \(w.dir) on \(name(exportDevice))."
        } catch {
            written = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
