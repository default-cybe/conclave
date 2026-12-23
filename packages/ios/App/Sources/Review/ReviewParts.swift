import ConclaveKit
import SwiftUI

/// Shared pieces of the Security desk: state words, the hub notes editor, a hub row's detail and the
/// local tools sheet. Text from the hub or a file is shown as plain text, never run or rendered.

extension ReviewState {
    var tone: Color { self == .confirmed ? Tone.ok : self == .refuted ? Tone.fault : Tone.warn }
}

extension ReviewDesk.Shade {
    var color: Color { switch self { case .ok: Tone.ok; case .warn: Tone.warn; case .fault: Tone.fault; case .dim: Tone.fg4 } }
}

struct StateWord: View {
    let text: String
    let color: Color
    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(text).font(.sans(12.5, .medium)).foregroundStyle(color)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A quiet label over a text field.
struct ReviewField: View {
    let label: String
    @Binding var text: String
    var help: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.sans(13, .medium)).foregroundStyle(Tone.fg2)
            TextField(label, text: $text, axis: .vertical)
                .lineLimit(2...8)
                .font(.sans(14))
                .textInputAutocapitalization(.sentences)
                .padding(8)
                .panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
                .accessibilityIdentifier("review-" + label.lowercased())
            if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg3) }
        }
    }
}

/// Notes and remediation of a hub row, saved with the revision they were typed over. A 409 reads the
/// latest and shows it next to what was typed: nothing is overwritten until the owner chooses.
struct HubNotesEditor: View {
    let store: ReviewStore
    let row: ReviewRow
    @State private var d: ReviewBoard.Draft
    @State private var status: Status = .idle
    enum Status: Equatable { case idle, saving, saved, error(String) }

    init(store: ReviewStore, row: ReviewRow) {
        self.store = store
        self.row = row
        _d = State(initialValue: store.drafts[row.id] ?? ReviewBoard.Draft(row))
    }

    private var live: ReviewRow { store.byId[row.id] ?? row }

    var body: some View {
        let conflict = d.conflict(live)
        VStack(alignment: .leading, spacing: 12) {
            ReviewField(label: "Notes", text: $d.note, help: count(d.note) ?? "Saved on your hub with this finding. Your other devices see it.")
            ReviewField(label: "Remediation", text: $d.fix, help: count(d.fix))
            if conflict {
                VStack(alignment: .leading, spacing: 8) {
                    Text("These notes were saved elsewhere while you typed. Nothing was overwritten.").font(.sans(13)).foregroundStyle(Tone.warn)
                    Text("Saved version, revision \(live.revision)").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2)
                    saved("Notes", live.note)
                    saved("Remediation", live.fix)
                    HStack {
                        Button("Keep mine and save") { d = d.rebased(live); Task { await save() } }.buttonStyle(CVButton(look: .solid))
                        Button("Use the saved version") { d = ReviewBoard.Draft(live); status = .idle }.buttonStyle(CVButton(look: .quiet))
                    }
                    .disabled(status == .saving)
                }
                .padding(12).panel(Tone.card, radius: Radius.r2, border: Tone.rule)
                .accessibilityIdentifier("review-conflict")
            } else {
                HStack(spacing: 10) {
                    Button("Save notes") { Task { await save() } }.buttonStyle(CVButton(look: .solid))
                        .disabled(!d.dirty || status == .saving || over)
                    if d.dirty, status != .saving {
                        Button("Discard changes") { d = ReviewBoard.Draft(live); status = .idle }.buttonStyle(CVButton(look: .quiet))
                    }
                    Text(word).font(.sans(12.5)).foregroundStyle(isError ? Tone.fault : Tone.fg3)
                }
            }
        }
        .onChange(of: d) { _, v in
            store.keepDraft(row.id, v)
            if status != .saving { status = .idle }
        }
        // a newer save from elsewhere: taken while nothing is typed
        // the same goes for a save that left the notes alone (Mark fixed): what is typed goes over it
        .onChange(of: live.revision, initial: true) { _, _ in
            guard live.revision > d.rev else { return }
            if !d.dirty { d = ReviewBoard.Draft(live) } else if live.note == d.fromNote, live.fix == d.fromFix { d = d.rebased(live) }
        }
    }

    private var over: Bool { d.note.utf16.count > ReviewPatch.maxChars || d.fix.utf16.count > ReviewPatch.maxChars }
    private var isError: Bool { if case .error = status { true } else { over } }
    private var word: String {
        if over { return "Each field holds at most \(ReviewPatch.maxChars) characters." }
        switch status {
        case .saving: return "Saving…"
        case .error(let e): return e
        case .saved: return d.dirty ? "Not saved yet." : "Saved on the hub."
        case .idle: return d.dirty ? "Not saved yet." : live.revision > 0 ? "Saved on the hub." : ""
        }
    }

    private func count(_ v: String) -> String? {
        v.utf16.count > ReviewPatch.maxChars - 500 ? "\(v.utf16.count) of \(ReviewPatch.maxChars) characters." : nil
    }

    private func saved(_ label: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.sans(12)).foregroundStyle(Tone.fg3)
            Text(text.isEmpty ? "Empty" : text).font(.mono(12)).foregroundStyle(Tone.fg2).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).padding(8).panel(Tone.sunk, radius: Radius.r1)
        }
    }

    private func save() async {
        let sent = d
        guard sent.dirty, status != .saving, !over else { return }
        status = .saving
        switch await store.save(live, sent) {
        case .ok(let r):
            // text typed while the save was on the way stays, over the new revision
            var next = ReviewBoard.Draft(r)
            next.note = d.note
            next.fix = d.fix
            d = next
            status = .saved
        case .conflict:
            status = (store.byId[row.id]?.revision ?? 0) > sent.rev ? .idle : .error("Someone saved first, and the latest version could not be read. Try again in a moment.")
        case .unavailable: status = .error("This hub cannot keep notes yet.")
        case .failed(let e): status = .error(e)
        }
    }
}

/// Notes kept in memory for an import or an incognito session, with why they stay here.
struct LocalNotesEditor: View {
    let store: ReviewStore
    let sessionId: String
    let key: String
    let why: String
    @State private var n = ReviewDesk.Note()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ReviewField(label: "Notes", text: $n.note, help: why)
            ReviewField(label: "Remediation", text: $n.fix)
        }
        .onAppear { n = store.localNotes(sessionId)[key] ?? .init() }
        // never sent, so no hub cap to keep
        .onChange(of: n) { _, v in store.setLocal(sessionId, key, v) }
    }
}

/// Whether a finding is still open: the owner marks it fixed, dismisses it with a reason, or opens it
/// again. Not the hunt's verdict, which stays as it is.
struct FindingStatusView: View {
    let store: ReviewStore
    let row: ReviewRow
    @State private var asking = false
    @State private var reason = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { word; Spacer(minLength: 8); actions }
                VStack(alignment: .leading, spacing: 0) { word; HStack(spacing: 8) { actions } }
            }
            if row.status != .open, !row.statusReason.isEmpty {
                Text(verbatim: row.statusReason).font(.sans(14)).foregroundStyle(Tone.fg2).textSelection(.enabled).padding(.bottom, 8)
            }
            if let error, !asking { Text(verbatim: error).font(.sans(13)).foregroundStyle(Tone.fault).padding(.bottom, 8) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
        .sheet(isPresented: $asking, onDismiss: { error = nil }) { dismissForm }
    }

    private var word: some View {
        (Text("Status: ").foregroundStyle(Tone.fg3) + Text(row.status.rawValue).foregroundStyle(Tone.fg)).font(.sans(14)).frame(minHeight: 44)
    }

    @ViewBuilder private var actions: some View {
        Group {
            if row.status == .open {
                Button("Mark fixed") { Task { await save(.fixed) } }.accessibilityIdentifier("finding-fixed")
                Button("Dismiss") { error = nil; asking = true }.accessibilityIdentifier("finding-dismiss")
            } else {
                Button("Reopen") { Task { await save(.open) } }.accessibilityIdentifier("finding-reopen")
            }
        }
        .buttonStyle(CVButton(look: .quiet, height: 44)).disabled(busy)
    }

    private var dismissForm: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Reason").font(.sans(13, .medium)).foregroundStyle(Tone.fg2)
                    TextField("Reason", text: $reason, prompt: Text("Intended behaviour, out of scope, a duplicate."), axis: .vertical)
                        .lineLimit(4...8).font(.sans(15)).padding(10).panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
                        .accessibilityIdentifier("dismiss-reason")
                    if let error { Text(verbatim: error).font(.sans(13)).foregroundStyle(Tone.fault) }
                    Text("Chats of this project read it, so they do not report the finding again.").font(.sans(13)).foregroundStyle(Tone.fg3)
                }
                .padding(20)
            }
            .background(Tone.bg)
            .navigationTitle("Dismiss finding").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { asking = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? "Saving" : "Dismiss") {
                        let why = ReviewImports.trim(reason)
                        if why.isEmpty { error = "Say why, so no chat reports it again." }
                        else if why.utf16.count > ReviewPatch.maxReason { error = "At most \(ReviewPatch.maxReason) characters." }
                        else { Task { await save(.dismissed, why) } }
                    }
                    .disabled(busy)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func save(_ status: ReviewStatus, _ why: String? = nil) async {
        guard !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        // the saved notes go along unchanged: text typed below stays a draft
        let live = store.byId[row.id] ?? row
        switch await store.save(live, ReviewBoard.Draft(live), status: status, reason: why) {
        case .ok(let r) where r.status != status: error = "This hub cannot close findings yet. Update the hub."
        case .ok:
            asking = false
            reason = ""
        case .conflict:
            error = (store.byId[row.id]?.revision ?? 0) > live.revision
                ? "This finding was saved elsewhere first. The latest version is shown now. Try again to change it."
                : "Someone saved first, and the latest version could not be read. Try again in a moment."
        case .unavailable: error = "This hub cannot close findings yet. Update the hub."
        case .failed(let e): error = e
        }
    }
}

/// The retests of a finding or a bug, newest first, as given.
struct RetestList: View {
    let list: [SecurityRetest]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Retests").font(.sans(14, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
            ForEach(list) { r in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        StateWord(text: r.result.words, color: r.result == .still ? Tone.fault : r.result == .fixed ? Tone.ok : Tone.fg3)
                        Spacer(minLength: 8)
                        Text(verbatim: Ago.short(r.at, now: Int64(Date().timeIntervalSince1970 * 1000))).font(.sans(12.5)).foregroundStyle(Tone.fg3)
                    }
                    if !r.evidence.isEmpty { Text(verbatim: r.evidence).font(.sans(14)).foregroundStyle(Tone.fg2).textSelection(.enabled) }
                }
                .padding(.vertical, 10)
            }
        }
    }
}

/// One hub row: its state, place, project and summary, the evidence from its session when that is
/// loaded, the ways to its session, and the notes.
struct ReviewRowDetail: View {
    let hub: HubModel
    let row: ReviewRow
    let open: (ReviewRow, ReviewStore.Where) -> Void
    var retests: [SecurityRetest] = []
    @State private var asked = false

    var body: some View {
        let live = hub.review.byId[row.id] ?? row
        let chat = hub.chat(live.sessionId)
        let message = chat.transcript.messages.first { $0.id == live.id }
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: live.title.isEmpty ? "Untitled finding" : live.title).font(.sans(17, .semibold)).foregroundStyle(Tone.fg)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                StateWord(text: live.state.rawValue, color: live.state.tone)
            }
            Text(verbatim: live.location.isEmpty ? "no location recorded" : live.location).font(.mono(12.5)).foregroundStyle(Tone.fg2).textSelection(.enabled)
            Text([ReviewBoard.projectName(live.cwd), deviceName(live.device), live.sessionTitle.isEmpty ? nil : "“\(live.sessionTitle)”", when(live.createdAt)]
                .compactMap { $0 }.joined(separator: " · ")).font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if !live.summary.isEmpty { Text(verbatim: live.summary).font(.sans(14.5)).foregroundStyle(Tone.fg2).textSelection(.enabled) }
            HStack(spacing: 8) {
                Button("Open in its session") { open(live, .review) }.buttonStyle(CVButton(look: .outline, height: 44))
                    .accessibilityIdentifier("review-open-session")
                Button("Show in chat") { open(live, .chat) }.buttonStyle(CVButton(look: .quiet, height: 44))
            }
            FindingStatusView(store: hub.review, row: live).id(live.id)
            if !retests.isEmpty { RetestList(list: retests) }
            if let meta = message?.meta, ReviewDesk.isFinding(message!) {
                FindingCardView(meta: meta)
            } else if chat.loaded || asked {
                Text(chat.loaded ? "The evidence is further back in the session. Show in chat to read it there." : "Loading the evidence…")
                    .font(.sans(13)).foregroundStyle(Tone.fg3)
            } else {
                Button("Load the evidence") { asked = true; Task { await chat.loadIfNeeded() } }.buttonStyle(CVButton(look: .outline, height: 44))
            }
            HubNotesEditor(store: hub.review, row: live).id(live.id)
        }
    }

    private func deviceName(_ id: String) -> String? {
        id.isEmpty ? nil : hub.devices.first { $0.id == id }?.name ?? id
    }

    private func when(_ ms: Int64) -> String? {
        ms > 0 ? Date(timeIntervalSince1970: Double(ms) / 1000).formatted(date: .abbreviated, time: .shortened) : nil
    }
}

/// JSON, time and diff tools that run on this device only. Inputs go on close.
struct LocalToolsSheet: View {
    enum Tool: Hashable { case json, time, diff }
    @State private var tool = Tool.json
    @State private var json = ""
    @State private var jsonOut: Result<String, ReviewImportError>?
    @State private var time = ""
    @State private var a = ""
    @State private var b = ""
    @State private var diff: Result<[ReviewTools.DiffRow], ReviewImportError>?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Runs only on this device. Nothing is sent or saved, and it clears on close.").font(.sans(13)).foregroundStyle(Tone.fg3)
                    Segmented(options: [(Tool.json, "JSON"), (.time, "Time"), (.diff, "Diff")], selection: $tool, id: "tool")
                    switch tool {
                    case .json: jsonTool
                    case .time: timeTool
                    case .diff: diffTool
                    }
                }
                .padding(16)
            }
            .background(Tone.bg)
            .navigationTitle("Local tools")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func box(_ label: String, _ text: Binding<String>) -> some View {
        TextField(label, text: text, axis: .vertical).lineLimit(3...10).font(.mono(12.5))
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .padding(8).panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
            .accessibilityLabel(label)
    }

    private func failure(_ e: ReviewImportError) -> some View { Text(e.message).font(.sans(13)).foregroundStyle(Tone.fault) }

    private var jsonTool: some View {
        VStack(alignment: .leading, spacing: 8) {
            box("JSON input", $json)
            HStack {
                Button("Format") { jsonOut = ReviewTools.formatJson(json, indent: 2) }.buttonStyle(CVButton(look: .solid))
                Button("Minify") { jsonOut = ReviewTools.formatJson(json, indent: 0) }.buttonStyle(CVButton(look: .quiet))
            }
            switch jsonOut {
            case .success(let s): Text(s).font(.mono(12)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(8).panel(Tone.sunk, radius: Radius.r1)
            case .failure(let e): failure(e)
            case nil: EmptyView()
            }
        }
    }

    private var timeTool: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                TextField("1700000000 or 2026-01-31T12:00:00Z", text: $time).font(.mono(13)).autocorrectionDisabled().textInputAutocapitalization(.never)
                    .padding(8).panel(Tone.raise, radius: Radius.r2, border: Tone.rule).accessibilityLabel("Time input")
                Button("Now") { time = String(Int(Date().timeIntervalSince1970)) }.buttonStyle(CVButton(look: .quiet))
            }
            if !ReviewImports.trim(time).isEmpty {
                switch ReviewTools.convertTime(time) {
                case .success(let v):
                    Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 4) {
                        ForEach([("UTC", v.iso), ("Local", v.local), ("Seconds", String(v.seconds)), ("Millis", String(v.millis))], id: \.0) { k, val in
                            GridRow {
                                Text(k).foregroundStyle(Tone.fg3)
                                Text(val).foregroundStyle(Tone.fg).textSelection(.enabled)
                            }
                        }
                    }
                    .font(.mono(12.5))
                case .failure(let e): failure(e)
                }
            }
        }
    }

    private var diffTool: some View {
        VStack(alignment: .leading, spacing: 8) {
            box("Original text", $a)
            box("Changed text", $b)
            Button("Compare") { diff = ReviewTools.sideBySide(a, b) }.buttonStyle(CVButton(look: .solid))
            switch diff {
            case .success(let rows) where rows.allSatisfy({ $0.kind == .same }): Text("No differences.").font(.sans(13)).foregroundStyle(Tone.fg3)
            case .success(let rows):
                ScrollView(.horizontal) {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                            HStack(alignment: .top, spacing: 0) {
                                cell(r.left, r.kind == .changed || r.kind == .removed ? Tone.fault.opacity(0.12) : .clear)
                                cell(r.right, r.kind == .changed || r.kind == .added ? Tone.ok.opacity(0.12) : .clear)
                            }
                        }
                    }
                }
                .panel(.clear, radius: Radius.r1, border: Tone.rule)
            case .failure(let e): failure(e)
            case nil: EmptyView()
            }
        }
    }

    private func cell(_ c: ReviewTools.Cell?, _ bg: Color) -> some View {
        HStack(alignment: .top, spacing: 6) {
            Text(c.map { String($0.no) } ?? "").foregroundStyle(Tone.fg4).frame(width: 30, alignment: .trailing)
            Text(c?.text ?? "").foregroundStyle(Tone.fg).frame(width: 260, alignment: .leading)
        }
        .font(.mono(12)).padding(.vertical, 1).background(bg)
    }
}
