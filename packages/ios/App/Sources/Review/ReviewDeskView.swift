import ConclaveKit
import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers

/// One Security session's review desk (web features/review/ReviewDesk.tsx): its finding notices as
/// read-only rows with their evidence, an imported SARIF, garak or KTAP file beside them, notes and
/// remediation, and the Markdown draft. An imported file is read on this device only, never sent to
/// the hub or the model, and goes when the session changes. Tabs above open this session's evidence
/// map and the views across projects.
struct ReviewDeskView: View {
    let hub: HubModel
    let chat: ChatModel
    let session: Session
    /// Show a finding (or just the chat) in the chat.
    let showInChat: (String?) -> Void
    /// Open another session (a row from the views across projects).
    let openSession: (String) -> Void

    enum DeskView: Hashable { case session, map, board(ReviewBoardView.Tab) }
    @State private var view = DeskView.session
    @State private var source = ReviewDesk.Source.session
    @State private var imported: ReviewDesk.Imported?
    @State private var importId = 0
    @State private var importError: String?
    @State private var importing = false
    @State private var group = "all"
    @State private var query = ""
    @State private var picked: String?
    @State private var tools = false
    /// Its own position: the chat's scroll position and bottom anchor must not reach the desk.
    @State private var position = ScrollPosition(edge: .top)
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var store: ReviewStore { hub.review }
    private var findings: [ReviewDesk.Item] { ReviewDesk.findingItems(chat.transcript.messages) }
    private var project: String { session.cwd.isEmpty ? session.title : ReviewBoard.projectName(session.cwd) }

    var body: some View {
        let m = Metrics(sizeClass)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                Segmented(options: [(DeskView.session, "This session"), (DeskView.map, "Map")] + ReviewBoardView.Tab.allCases.map { (DeskView.board($0), $0.label) },
                          selection: $view, id: "desk-view")
                switch view {
                case .session: sessionDesk(m)
                case .map: huntMap
                case .board(let tab): ReviewBoardView(hub: hub, tab: tab, open: open)
                }
            }
            .frame(maxWidth: 980, alignment: .leading)
            .padding(.horizontal, m.gutter)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.top)
        .scrollDismissesKeyboard(.interactively)
        .background(Tone.bg)
        .sheet(isPresented: $tools) { LocalToolsSheet() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json, .plainText, .data]) { readFile($0) }
        .task(id: "\(chat.loaded)|\(findings.count)|\(view == .map)") { await loadHubRows() }
        .task(id: chat.loaded) {
            await chat.loadIfNeeded()
            takeFocus()
        }
        .onChange(of: store.focus[session.id]?.messageId) { _, _ in takeFocus() }
    }

    // MARK: - Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Review desk").font(.sans(18, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
            Text([project, hub.devices.first { $0.id == session.device }?.name, session.cwd.isEmpty ? nil : session.cwd, "read-only"].compactMap { $0 }.joined(separator: " · "))
                .font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
            HStack(spacing: 8) {
                if view == .session {
                    Button("Import report") { importing = true }.buttonStyle(CVButton(look: .outline)).accessibilityIdentifier("review-import")
                }
                Button("Local tools", systemImage: "wrench.and.screwdriver") { tools = true }.buttonStyle(CVButton(look: .quiet))
                if view == .session, !findings.isEmpty || imported != nil {
                    Menu("Draft") {
                        Button("Copy draft", systemImage: "doc.on.doc") { UIPasteboard.general.string = draft() }
                        ShareLink(item: ReviewDraftFile(name: ReviewDesk.draftName(project), text: draft()),
                                  preview: SharePreview(ReviewDesk.draftName(project))) { Label("Save or send draft", systemImage: "square.and.arrow.up") }
                    }
                    .buttonStyle(CVButton(look: .outline))
                    .accessibilityIdentifier("review-draft")
                }
            }
            if let importError { Text(importError).font(.sans(13)).foregroundStyle(Tone.fault) }
        }
    }

    // MARK: - This session

    @ViewBuilder private func sessionDesk(_ m: Metrics) -> some View {
        let src: ReviewDesk.Source = source == .imported && imported != nil ? .imported : .session
        let items = src == .imported ? imported!.items : findings
        if !chat.loaded {
            LoadingLine()
        } else if findings.isEmpty, imported == nil {
            EmptyLine(text: "No findings in this session yet. When the hunt posts one, it shows here with its evidence. You can also import a SARIF, garak or KTAP file; it stays on this device.")
        } else {
            if let imported {
                Segmented(options: [(ReviewDesk.Source.session, "This session (\(findings.count))"), (.imported, "\(imported.report.format.rawValue) file (\(imported.items.count))")],
                          selection: Binding(get: { src }, set: { source = $0; group = "all"; picked = nil }), id: "desk-source")
                if src == .imported { importLine(imported) }
            }
            breakdown(ReviewDesk.breakdown(items, src, report: imported?.report))
            filters(src)
            let shown = ReviewDesk.filter(items, group: group, query: query)
            let chosen = items.first { $0.key == picked }
            if m.compact {
                if let chosen {
                    Button("Back to the list") { picked = nil }.buttonStyle(CVButton(look: .quiet))
                    detail(chosen)
                } else { list(shown) }
            } else {
                HStack(alignment: .top, spacing: 20) {
                    list(shown).frame(width: 320)
                    Group { if let chosen { detail(chosen) } else { EmptyLine(text: "Pick a finding to read its evidence.") } }
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    private func importLine(_ d: ReviewDesk.Imported) -> some View {
        HStack(spacing: 10) {
            Text("\(d.name): read on this device only, never sent to the hub or the model.\(d.report.omitted > 0 ? " \(d.report.omitted) more results not listed." : "")")
                .font(.sans(12.5)).foregroundStyle(Tone.fg3)
            Button("Remove") {
                store.dropLocal(session.id, prefix: "i\(importId):")
                imported = nil
                source = .session
                picked = nil
            }
            .buttonStyle(CVButton(look: .quietFault))
        }
    }

    private func breakdown(_ slices: [ReviewDesk.Slice]) -> some View {
        let total = max(1, slices.map(\.count).reduce(0, +))
        return VStack(alignment: .leading, spacing: 6) {
            GeometryReader { g in
                HStack(spacing: 2) {
                    ForEach(slices.filter { $0.count > 0 }, id: \.label) { s in
                        Rectangle().fill(s.tone.color).frame(width: max(4, g.size.width * Double(s.count) / Double(total) - 2))
                    }
                }
            }
            .frame(height: 6).clipShape(Capsule())
            Text(slices.map { "\($0.count) \($0.label)" }.joined(separator: " · ")).font(.sans(12.5)).foregroundStyle(Tone.fg3)
        }
        .accessibilityElement(children: .combine)
    }

    private func filters(_ src: ReviewDesk.Source) -> some View {
        let groups = src == .session ? ReviewDesk.sessionGroups : ReviewDesk.importGroups
        return VStack(alignment: .leading, spacing: 8) {
            Segmented(options: [("all", "All")] + groups.map { ($0, $0.capitalized) }, selection: $group, id: "desk-group")
            TextField("Filter findings", text: $query).font(.sans(14)).autocorrectionDisabled().textInputAutocapitalization(.never)
                .padding(8).panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
        }
    }

    private func list(_ items: [ReviewDesk.Item]) -> some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            if items.isEmpty { EmptyLine(text: "Nothing matches.") }
            ForEach(items) { i in
                Button { picked = i.key } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(i.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2).multilineTextAlignment(.leading)
                            Spacer(minLength: 6)
                            StateWord(text: i.state, color: i.tone.color)
                        }
                        Text([i.location, i.severity].compactMap { $0 }.joined(separator: " · ")).font(.mono(11.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    .padding(.vertical, 8).padding(.horizontal, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(picked == i.key ? Tone.sideActive : .clear, in: RoundedRectangle(cornerRadius: Radius.r2))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("desk-item-" + i.key)
                Divider().overlay(Tone.rule)
            }
        }
    }

    // MARK: - Map

    /// The findings this session recorded, never another session's (web HuntMap.tsx).
    @ViewBuilder private var huntMap: some View {
        let load = store.sessions[session.id]
        let rows = store.rows(load?.ids ?? [])
        if session.isIncognito {
            EmptyLine(text: "An incognito session is not kept on the hub, so it has no map.")
        } else {
            switch load?.status ?? .idle {
            case .unavailable:
                EmptyLine(text: "This hub cannot read one session at a time yet, so no map is shown.")
            case .error(let e):
                ErrorBox(message: "The findings could not be read: \(e).") { Task { await store.loadSession(session.id, force: true) } }
            case .idle, .loading, .ready:
                // a later read keeps the map on screen
                if !rows.isEmpty {
                    ReviewGraphView(rows: rows) { open($0, .review) }
                } else if load?.status == .ready {
                    EmptyLine(text: "No findings in this session yet. When the hunt posts one, it shows here with its evidence.")
                } else {
                    LoadingLine()
                }
            }
        }
    }

    // MARK: - One row

    @ViewBuilder private func detail(_ i: ReviewDesk.Item) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(i.title).font(.sans(17, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                StateWord(text: i.state, color: i.tone.color)
            }
            if let l = i.location { Text(l).font(.mono(12.5)).foregroundStyle(Tone.fg2).textSelection(.enabled) }
            if let s = i.severity { Text("Severity: \(s)").font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            if !i.detail.isEmpty { Text(i.detail).font(.sans(14.5)).foregroundStyle(Tone.fg2).textSelection(.enabled) }
            if let id = i.messageId {
                Button("Show in chat") { showInChat(id) }.buttonStyle(CVButton(look: .outline))
            }
            if let meta = i.meta { FindingCardView(meta: meta) }
            notes(i)
        }
    }

    @ViewBuilder private func notes(_ i: ReviewDesk.Item) -> some View {
        if let id = i.messageId, !session.isIncognito, let row = store.byId[id], row.sessionId == session.id {
            HubNotesEditor(store: store, row: row).id(row.id)
        } else if i.messageId != nil, !session.isIncognito, store.sessions[session.id].map({ $0.status == .loading || $0.status == .idle }) ?? true {
            LoadingLine(text: "Reading saved notes")
        } else {
            LocalNotesEditor(store: store, sessionId: session.id, key: i.key, why: localWhy(i)).id(i.key)
        }
    }

    private func localWhy(_ i: ReviewDesk.Item) -> String {
        if i.messageId == nil { return "Local only: kept on this device for the imported file, never sent to the hub or the model. Gone when you leave this session." }
        if session.isIncognito { return "Incognito: kept on this device only, never synced to the hub." }
        switch store.sessions[session.id]?.status {
        case .unavailable: return "This hub cannot keep notes yet: kept on this device for this session only. Never sent to the model."
        case .error(let e): return "Saved notes could not be read (\(e)): kept on this device only for now."
        default: return "Not on the hub yet: kept on this device for this session only."
        }
    }

    // MARK: - Actions

    /// The notes on screen and in the draft: the hub's for its rows, this device's for the rest.
    private func draft() -> String {
        var notes = store.localNotes(session.id)
        if !session.isIncognito {
            for f in findings {
                if let id = f.messageId, let r = store.byId[id], r.sessionId == session.id {
                    notes[f.key] = r.note.isEmpty && r.fix.isEmpty ? nil : ReviewDesk.Note(note: r.note, fix: r.fix)
                }
            }
        }
        return ReviewDesk.draft(project: project, findings: findings, imported: imported, notes: notes)
    }

    private func loadHubRows() async {
        // an incognito session never syncs: its notes stay on this device
        // the map needs the hub's rows even when the transcript shows no finding
        guard chat.loaded, !session.isIncognito, !findings.isEmpty || view == .map else { return }
        let missing = findings.contains { $0.messageId.map { store.byId[$0] == nil } ?? false }
        await store.loadSession(session.id, force: store.sessions[session.id]?.status == .ready && missing)
    }

    private func open(_ row: ReviewRow, _ to: ReviewStore.Where) {
        if row.sessionId == session.id {
            if to == .chat { return showInChat(row.id) }
            view = .session
            source = .session
            query = ""
            group = "all"
            picked = "f:\(row.id)"
        } else {
            store.focus[row.sessionId] = (row.id, to)
            openSession(row.sessionId)
        }
    }

    /// A finding opened from the Security page or another session's desk.
    private func takeFocus() {
        guard chat.loaded, let f = store.focus[session.id] else { return }
        store.focus[session.id] = nil
        if f.to == .chat { showInChat(f.messageId) } else {
            view = .session
            source = .session
            picked = "f:\(f.messageId)"
        }
    }

    private func readFile(_ r: Result<URL, Error>) {
        importError = nil
        guard case .success(let url) = r else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            // the size first: a big file is refused before it is read
            if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > ReviewImports.Limits.bytes {
                throw ReviewImportError(message: "Report is larger than 2 MiB")
            }
            let h = try FileHandle(forReadingFrom: url)
            defer { try? h.close() }
            let data = try h.read(upToCount: ReviewImports.Limits.bytes + 1) ?? Data()
            let report = try ReviewImports.parse(data: data)
            if imported != nil { store.dropLocal(session.id, prefix: "i\(importId):") }
            importId += 1
            imported = .init(name: ReviewImports.clean(url.lastPathComponent, 200), report: report, items: ReviewDesk.importItems(report, importId: importId))
            source = .imported
            group = "all"
            picked = nil
        } catch {
            importError = "Could not read \(url.lastPathComponent): \((error as? ReviewImportError)?.message ?? error.localizedDescription)"
        }
    }
}

/// The Markdown draft as a file to save or send; written to a temporary file only when shared.
struct ReviewDraftFile: Transferable {
    let name: String
    let text: String
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: UTType(filenameExtension: "md") ?? .plainText) { f in
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(f.name)
            try Data(f.text.utf8).write(to: url, options: .atomic)
            return SentTransferredFile(url)
        }
    }
}
