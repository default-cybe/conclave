import ConclaveKit
import SwiftUI
import UniformTypeIdentifiers

/// Meetings (Android MeetingsScreen, web features/meeting): Now, Upcoming and Past with the
/// countdown, status and prep words. A meeting opens its notes once it ended, with Save to memory
/// and Open as chat; New schedules one (or prepares it now). A meeting can listen on this device
/// (MeetingLivePanel), and a live one shows its answers wherever it listens.
struct MeetingsView: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var list: [Meeting]?
    @State private var error: String?
    /// The last Past page was full: Older reads the one before it.
    @State private var morePast = false
    @State private var loadingOlder = false
    @State private var shown: Meeting?
    @State private var adding = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        // iPad: a meeting is a page in place of the list, as the web's /meetings/:id; a phone: a sheet
        if sizeClass != .compact, let m = shown {
            MeetingDetail(hub: hub, meeting: Binding(get: { shown ?? m }, set: { shown = $0 }), open: open,
                          changed: { Task { await load() } }, back: { shown = nil }, close: { shown = nil })
                .id(m.id)
        } else {
            listPage
        }
    }

    private var listPage: some View {
        Page(title: "Meetings", sub: "The hub prepares each one from your chats and code, and writes the notes after") {
            Button("New") { adding = true }.buttonStyle(CVButton(look: .solid, height: 32)).accessibilityIdentifier("new-meeting")
        } content: {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let list {
                TimelineView(.periodic(from: .now, by: 60)) { ctx in
                    let now = Int64(ctx.date.timeIntervalSince1970 * 1000)
                    let s = MeetingWords.sections(list, now: now)
                    if s.isEmpty { EmptyLine(text: "No meetings yet. New schedules one; the hub prepares it before it starts.") }
                    section("Now", s.now, now)
                    section("Upcoming", s.upcoming, now)
                    section("Past", s.past, now)
                    if morePast, let last = s.past.last {
                        Button(loadingOlder ? "Loading" : "Older") { Task { await older(before: MeetingWords.pastKey(last)) } }
                            .buttonStyle(CVButton(look: .outline, height: 32)).disabled(loadingOlder)
                            .accessibilityIdentifier("meetings-older")
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .sheet(item: Binding(get: { sizeClass == .compact ? shown : nil }, set: { shown = $0 })) { m in
            MeetingSheet(hub: hub, meeting: m, open: open) { Task { await load() } }
        }
        .sheet(isPresented: $adding) { NewMeetingSheet(hub: hub) { Task { await load() } } }
    }

    @ViewBuilder private func section(_ title: String, _ items: [Meeting], _ now: Int64) -> some View {
        if !items.isEmpty {
            CardSection(title: title) {
                ForEach(items) { m in
                    Button { shown = m } label: { row(m, now).contentShape(Rectangle()) }.buttonStyle(QuietPress(radius: 0))
                }
            }
        }
    }

    private func row(_ m: Meeting, _ now: Int64) -> some View {
        let zone = MeetingWords.zone(m)
        let st = MeetingWords.status(m, now: now)
        let meta = [m.scheduledAt.map { MeetingWords.when($0, durationMin: m.durationMin, zone: zone) }, m.cwd.isEmpty ? nil : MeetingWords.folderName(m.cwd)]
            .compactMap { $0 }.joined(separator: " · ")
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(m.title.isEmpty ? "Meeting" : m.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2)
                // wraps: on a phone one line cut the folder ("fse-pa...")
                if !meta.isEmpty { Text(meta).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2).fixedSize(horizontal: false, vertical: true) }
                if m.status == "scheduled" || m.status == "ready" {
                    let p = MeetingWords.prep(m)
                    Text(p.0).font(.sans(12)).foregroundStyle(meetingTone(p.1))
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(st.0).font(.sans(12.5, .medium)).foregroundStyle(meetingTone(st.1))
                if let at = m.scheduledAt, m.status == "scheduled" || m.status == "ready" {
                    Text(MeetingWords.countdown(at - now, start: at, zone: MeetingWords.zone(m))).font(.sans(12)).foregroundStyle(Tone.fg3)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    /// Every Now and Upcoming meeting, and Past a page at a time (web MeetingsList), not the 100 newest created.
    private func load() async {
        do {
            async let now = hub.client.meetings(view: "now", limit: 200)
            async let upcoming = hub.client.meetings(view: "upcoming", limit: 200)
            async let past = hub.client.meetings(view: "past", limit: MeetingWords.pastPage)
            let p = try await past
            list = try await now + upcoming + p
            morePast = p.count == MeetingWords.pastPage
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func older(before: Int64) async {
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let p = try await hub.client.meetings(view: "past", limit: MeetingWords.pastPage, before: before)
            list = (list ?? []) + p
            morePast = p.count == MeetingWords.pastPage
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

func meetingTone(_ t: String) -> Color {
    switch t {
    case "ok": Tone.ok
    case "warn": Tone.warn
    case "fault": Tone.fault
    case "live": Tone.signal
    case "dim": Tone.fg3
    default: Tone.fg2
    }
}

/// A phone's meeting sheet: the page with Done.
private struct MeetingSheet: View {
    let hub: HubModel
    @State var meeting: Meeting
    let open: (String) -> Void
    let changed: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            MeetingDetail(hub: hub, meeting: $meeting, open: open, changed: changed, close: { dismiss() })
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// New meeting: a title, what it is for, and when; without a time the hub prepares it now.
/// The session menu's Schedule a meeting here fills in the session's device and folder.
struct NewMeetingSheet: View {
    let hub: HubModel
    var device: String? = nil
    var cwd: String? = nil
    /// Edit meeting / Reschedule: the form filled in, Save patches it (web MeetingForm edit).
    var editing: Meeting? = nil
    /// The meeting's files when editing (its detail's).
    var files: [MeetingLive.MeetingFile] = []
    let created: () -> Void
    @State private var title = ""
    @State private var agenda = ""
    @State private var scheduled = true
    @State private var at = Date().addingTimeInterval(3600)
    @State private var minutes = 30
    @State private var steering = ""
    @State private var preset: String?
    @State private var long = false
    @State private var model = ""
    @State private var error: String?
    /// Add files (web MeetingForm): picked here, uploaded once the meeting is saved.
    @State private var pending: [PickedFile] = []
    @State private var saved: [MeetingLive.MeetingFile]?
    @State private var picking = false
    /// Made, but a file did not upload: Save again uploads the rest, not a second meeting.
    @State private var madeId: String?
    /// Save runs once at a time, and the file list holds still until it is done.
    @State private var saving = false
    @Environment(\.dismiss) private var dismiss

    private struct PickedFile: Identifiable {
        let id = UUID()
        var name: String
        var type: String
        var data: Data
    }

    var body: some View {
        NavigationStack {
            Form {
                TextField("Title", text: $title)
                TextField("What it's for", text: $agenda, axis: .vertical).lineLimit(2...5)
                Toggle("At a set time", isOn: $scheduled).tint(Tone.signal)
                if scheduled {
                    DatePicker("Starts", selection: $at, in: Date()...)
                    Stepper("\(minutes) minutes", value: $minutes, in: 15...240, step: 15)
                }
                if let cwd = cwd ?? editing?.cwd, !cwd.isEmpty {
                    LabeledContent("Folder", value: MeetingWords.folderName(cwd))
                }
                Section {
                    ForEach(saved ?? files) { f in
                        fileRow(f.name, note: f.note) { Task { await removeSaved(f) } }
                    }
                    ForEach(pending) { f in
                        fileRow(f.name, note: nil) { pending.removeAll { $0.id == f.id } }
                    }
                    Button("Add files") { picking = true }.disabled(saving).accessibilityIdentifier("meeting-add-files")
                } header: {
                    Text("Files")
                } footer: {
                    Text("Prep and the live answers read these. Text is taken out of documents.")
                }
                // editing: how it answers is the prep's Steering tab
                if editing == nil {
                    Section("How it answers") {
                        SteeringFields(hub: hub, steering: $steering, preset: $preset, long: $long)
                        AnswerModelMenu(hub: hub, model: $model)
                    }
                }
                if let error { Text(error).foregroundStyle(Tone.fault) }
            }
            .navigationTitle(editing == nil ? "New meeting" : "Edit meeting").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(editing != nil ? "Save" : scheduled ? "Schedule" : "Prepare now") { Task { await create() } }
                        .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty || saving)
                        .accessibilityIdentifier("meeting-form-save")
                }
            }
            .onAppear(perform: fill)
            .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
                switch r {
                case .success(let urls):
                    // a file that cannot be read is said, not skipped
                    var bad: [String] = []
                    for u in urls {
                        do { pending.append(try Self.read(u)) } catch {
                            bad.append((error as? ConclaveAPIError)?.message ?? "\(u.lastPathComponent) could not be read. \(error.localizedDescription)")
                        }
                    }
                    error = bad.isEmpty ? nil : bad.joined(separator: "\n")
                case .failure(let e):
                    error = e.localizedDescription
                }
            }
        }
    }

    private func fileRow(_ name: String, note: String?, remove: @escaping () -> Void) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(name).lineLimit(1)
                if let note { Text(note).font(.sans(12)).foregroundStyle(Tone.warn) }
            }
            Spacer(minLength: 8)
            Button(role: .destructive, action: remove) { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.borderless).disabled(saving).accessibilityLabel("Remove \(name)")
        }
    }

    /// A file from the Files picker: it lies outside the sandbox until we ask for it.
    private static func read(_ url: URL) throws -> PickedFile {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        // the hub's limit, before the whole file is read into memory
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, let why = MeetingFileForm.refuse(name: url.lastPathComponent, size: size) {
            throw ConclaveAPIError(status: 413, message: why)
        }
        let data = try Data(contentsOf: url)
        let type = Attach.mediaTypeOf(UTType(filenameExtension: url.pathExtension)?.preferredMIMEType, url.lastPathComponent)
        return PickedFile(name: url.lastPathComponent, type: type, data: data)
    }

    private func removeSaved(_ f: MeetingLive.MeetingFile) async {
        guard let id = editing?.id ?? madeId else { return }
        do {
            try await hub.client.deleteMeetingFile(id, fileId: f.id)
            saved = (saved ?? files).filter { $0.id != f.id }
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// The picked files, one request each; one that fails stays picked for Save again. A saved file
    /// joins the list with its note (web fileNotes): false keeps the sheet open to show what went wrong.
    private func upload(to id: String) async -> Bool {
        var noted = false
        while let f = pending.first {
            do {
                let added = try await hub.client.addMeetingFile(id, name: f.name, type: f.type, data: f.data)
                pending.removeAll { $0.id == f.id }
                saved = (saved ?? files) + [added]
                if added.note != nil { noted = true }
            } catch {
                self.error = "The meeting is saved, but \(f.name) did not upload. \((error as? ConclaveAPIError)?.message ?? error.localizedDescription) Save again to retry."
                return false
            }
        }
        if noted { self.error = "The meeting is saved. Some file text could not be read: the note under each file says why." }
        return !noted
    }

    private func fill() {
        guard let m = editing, title.isEmpty else { return }
        title = m.title
        agenda = m.agenda ?? ""
        if let s = m.scheduledAt { at = max(Date(timeIntervalSince1970: TimeInterval(s) / 1000), Date().addingTimeInterval(300)) }
        minutes = m.durationMin ?? 30
    }

    private func create() async {
        // a second tap before the first returns would make a second meeting
        guard !saving else { return }
        saving = true
        defer { saving = false }
        if let m = editing {
            do {
                try await hub.client.editMeeting(m.id, title: title.trimmingCharacters(in: .whitespaces), agenda: agenda,
                                                 scheduledAt: scheduled ? Int64(at.timeIntervalSince1970 * 1000) : nil, durationMin: scheduled ? minutes : nil)
                let ok = await upload(to: m.id)
                created()
                if ok { dismiss() }
            } catch {
                self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            }
            return
        }
        do {
            let id: String
            if let madeId { id = madeId } else {
                id = try await hub.client.createMeeting(title: title.trimmingCharacters(in: .whitespaces), agenda: agenda, device: device, cwd: cwd,
                                                        scheduledAt: scheduled ? Int64(at.timeIntervalSince1970 * 1000) : nil, durationMin: scheduled ? minutes : nil,
                                                        steering: steering, preset: preset, answerLength: long ? "long" : "short", answerModel: model).id
                madeId = id
            }
            let ok = await upload(to: id)
            created()
            if ok { dismiss() }
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
