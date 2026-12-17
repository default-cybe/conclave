import ConclaveKit
import SwiftUI

/// One meeting (web MeetingPage.tsx): status, folder and time; Edit meeting or Reschedule; "The calendar
/// event moved"; "<device> is offline"; the live part; the notes as sections (summary, my and others'
/// action items, decisions, open questions, the notes file); Answers with timings; Transcript (Me/Them);
/// Files; Brief; the prep. A page on iPad (`back`), a sheet's content on a phone.
struct MeetingDetail: View {
    let hub: HubModel
    @Binding var meeting: Meeting
    let open: (String) -> Void
    let changed: () -> Void
    /// iPad: back to the list. Nil in the phone's sheet (its Done closes it).
    var back: (() -> Void)? = nil
    let close: () -> Void
    @State private var detail: MeetingLive?
    @State private var notes: MeetingNotesDoc?
    /// The notes did not load: Try again instead of a spinner for ever.
    @State private var notesFailed = false
    /// The meeting session's words by message id: the answers and the brief.
    @State private var words: [String: String] = [:]
    @State private var moved: Int64?
    @State private var line: String?
    @State private var deleting = false
    @State private var adding = false
    @State private var editing = false

    private var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    private var ahead: Bool { meeting.startedAt == nil && ["scheduled", "ready", "preparing"].contains(meeting.status) && !MeetingWords.notHeld(meeting, now: now) }
    private var running: Bool { meeting.status == "live" || meeting.status == "paused" }

    var body: some View {
        Page(title: meeting.title.isEmpty ? "Meeting" : meeting.title, sub: sub) {
            if let back {
                Button("All meetings", action: back).buttonStyle(CVButton(look: .quiet, height: 32)).accessibilityIdentifier("meeting-back")
            }
        } content: {
            actions
            notices
            if meeting.status == "ended" {
                endedButtons
            } else if meeting.status != "failed", meeting.status != "ending" {
                MeetingLivePanel(hub: hub, meeting: $meeting)
            }
            if meeting.status == "failed", let e = meeting.error { Text(e).font(.sans(14)).foregroundStyle(Tone.fault) }
            if meeting.status == "ending" { Text("Writing the notes. This page fills in when they are done.").font(.sans(14)).foregroundStyle(Tone.fg2) }
            if let notes {
                MeetingNotesView(meeting: meeting, notes: notes)
            } else if meeting.status == "ended" {
                if notesFailed {
                    Button("Try again") { Task { await loadNotes() } }.buttonStyle(CVButton(look: .outline, height: 32))
                } else {
                    LoadingLine()
                }
            }
            if !ahead { after }
            MeetingPrepPanel(hub: hub, meeting: meeting, ahead: ahead)
        }
        .task(id: meeting.id) { await load() }
        .task(id: meeting.status) {
            if meeting.status == "ended" {
                // it ended while open (the page's own load has not run yet when it opens ended): the transcript and answers read once more
                if detail != nil { await load() }
                if notes == nil { await loadNotes() }
            }
            // the live part (and its poll) goes at ending: read again slowly until the notes are written
            while meeting.status == "ending", !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                if !Task.isCancelled, let d = try? await hub.client.meetingLive(meeting.id) { detail = d; meeting = d.meeting }
            }
        }
        .alert("Delete this meeting?", isPresented: $deleting) {
            Button("Delete", role: .destructive) { Task { await delete() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The transcript, answers, session and its memory entry go. The notes file in the project and its tasks stay.") }
        .sheet(isPresented: $adding) { MeetingAddToChat(hub: hub) { id in Task { await addTo(id) } } }
        .sheet(isPresented: $editing) {
            NewMeetingSheet(hub: hub, editing: meeting, files: detail?.files ?? []) { Task { await load(); changed() } }
        }
    }

    /// "Ended, capstone, Tue 3 Dec 14:00 to 14:30" (web PageHeader sub).
    private var sub: String {
        let held = MeetingWords.notHeld(meeting, now: now)
        let word = held ? "Not held" : MeetingWords.status(meeting, now: now).0
        var parts = [word, meeting.cwd.isEmpty ? "files only" : MeetingWords.folderName(meeting.cwd)]
        let zone = MeetingWords.zone(meeting)
        if let at = meeting.scheduledAt, meeting.startedAt == nil {
            parts.append(MeetingWords.when(at, durationMin: meeting.durationMin, zone: zone))
        } else if let s = meeting.startedAt {
            parts.append(Date(timeIntervalSince1970: TimeInterval(s) / 1000).formatted(date: .abbreviated, time: .shortened))
        }
        return parts.joined(separator: ", ")
    }

    @ViewBuilder private var actions: some View {
        HStack(spacing: 8) {
            if let word = MeetingPageWords.editWord(meeting, now: now) {
                Button(word) { editing = true }
                    .buttonStyle(CVButton(look: word == "Reschedule" ? .solid : .outline, height: 34))
                    .accessibilityIdentifier("meeting-edit")
            }
            Spacer(minLength: 0)
            if !running, meeting.status != "ending" {
                Menu {
                    Button("Delete", role: .destructive) { deleting = true }
                } label: {
                    Image(systemName: "ellipsis").frame(width: 34, height: 34)
                }
                .accessibilityLabel("Meeting actions").accessibilityIdentifier("meeting-actions")
            }
        }
    }

    @ViewBuilder private var notices: some View {
        if let moved, meeting.status == "scheduled" {
            let at = MeetingWords.when(moved, durationMin: nil, zone: MeetingWords.zone(meeting))
            VStack(alignment: .leading, spacing: 10) {
                Text("The calendar event moved to \(at). Move this meeting too?").font(.sans(14)).foregroundStyle(Tone.fg)
                HStack(spacing: 8) {
                    Button("Move") { Task { await move(to: moved) } }.buttonStyle(CVButton(look: .solid, height: 32))
                    Button("Keep") { self.moved = nil }.buttonStyle(CVButton(look: .quiet, height: 32))
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .panel(Tone.sunk, radius: Radius.r2)
            .accessibilityElement(children: .contain).accessibilityIdentifier("meeting-moved")
        }
        if ahead, let d = hub.devices.first(where: { $0.id == meeting.device }), !d.online {
            Text("\(d.name.isEmpty ? meeting.device : d.name) is offline. Prep reads your chats now, and the code and git history only once it is online.")
                .font(.sans(13)).foregroundStyle(Tone.warn)
        }
        if let note = detail?.liveNote, meeting.status != "ended" { Text(note).font(.sans(13)).foregroundStyle(Tone.warn) }
        if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
    }

    private var endedButtons: some View {
        HStack(spacing: 8) {
            Button(meeting.memoryId == nil ? "Save to memory" : "Saved to memory") { Task { await save() } }
                .buttonStyle(CVButton(look: .outline, height: 34)).disabled(meeting.memoryId != nil)
            Menu("Open as chat") {
                Button("Open in chat") { Task { await asChat() } }
                if !meeting.cwd.isEmpty { Button("Open in Code") { Task { await asChat(to: "code") } } }
                Button("Add to chat…") { adding = true }
            }
            .buttonStyle(CVButton(look: .outline, height: 34)).accessibilityIdentifier("meeting-open-chat")
        }
    }

    /// Answers (once it ended: while live the live part shows them), Transcript, Files, Brief.
    @ViewBuilder private var after: some View {
        if let d = detail {
            if meeting.status == "ended" || meeting.status == "failed", !d.answers.isEmpty { answers(d.answers) }
            transcript(d.segments)
            if !d.files.isEmpty {
                CardSection(title: "Files (\(d.files.count))") {
                    ForEach(d.files) { f in
                        HStack {
                            Text(f.name).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(1)
                            Spacer(minLength: 8)
                            Text(MeetingPageWords.bytes(f.size)).font(.sans(12)).foregroundStyle(Tone.fg3)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            }
        }
        if let id = meeting.briefMessageId, let brief = words[id], !brief.isEmpty {
            CardSection(title: "Brief") {
                MarkdownView(blocks: MarkdownBlocks.parse(brief)).padding(14)
            }
        }
    }

    private func answers(_ list: [MeetingAnswer]) -> some View {
        CardSection(title: "Answers (\(list.count))") {
            ForEach(list.reversed()) { a in
                VStack(alignment: .leading, spacing: 4) {
                    let state = a.state == "done" ? "" : ", " + (a.state == "streaming" ? "writing" : a.state)
                    Text((a.question.isEmpty ? "Answer now" : a.question) + state).font(.sans(13)).foregroundStyle(Tone.fg3)
                    if let t = words[a.messageId], !t.isEmpty { Text(t).font(.sans(15)).foregroundStyle(Tone.fg).textSelection(.enabled) }
                    if let t = MeetingPageWords.timings(a) { Text(t).font(.sans(12)).foregroundStyle(Tone.fg3) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
    }

    private func transcript(_ lines: [MeetingLive.Heard]) -> some View {
        CardSection(title: lines.isEmpty ? "Transcript" : "Transcript (\(lines.count))") {
            VStack(alignment: .leading, spacing: 6) {
                if lines.isEmpty { Text("Nothing said yet.").font(.sans(14)).foregroundStyle(Tone.fg3) }
                ForEach(lines, id: \.self) { l in
                    let who = l.channel == "me" ? "Me:" : "Them:"
                    (Text(who + " ").foregroundStyle(Tone.fg3) + Text(l.text).foregroundStyle(l.channel == "me" ? Tone.fg2 : Tone.fg))
                        .font(.sans(14)).textSelection(.enabled)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .accessibilityIdentifier("meeting-transcript")
        }
    }

    private func load() async {
        guard let d = try? await hub.client.meetingLive(meeting.id) else { return }
        detail = d
        meeting = d.meeting
        if !meeting.sessionId.isEmpty, let msgs = try? await hub.client.messages(meeting.sessionId, limit: 500) {
            words = Dictionary(msgs.map { ($0.id, $0.content.plainText) }, uniquingKeysWith: { a, _ in a })
        }
        if let w = MeetingPageWords.calendarWindow(meeting), let events = try? await hub.client.meetingCalendar(from: w.from, to: w.to) {
            moved = MeetingPageWords.movedTo(meeting, events: events, now: now)
        }
    }

    private func loadNotes() async {
        notesFailed = false
        if let n = try? await hub.client.meetingNotesDoc(meeting.id) { notes = n; line = nil } else { line = "No notes were written."; notesFailed = true }
    }

    private func move(to at: Int64) async {
        do {
            try await hub.client.editMeeting(meeting.id, scheduledAt: at)
            moved = nil
            await load()
            changed()
        } catch { line = "Could not move it. " + error.localizedDescription }
    }

    private func addTo(_ sessionId: String) async {
        do { let s = try await hub.client.addMeetingToChat(meeting.id, sessionId: sessionId); close(); open(s.id) } catch { line = "Could not add it. " + error.localizedDescription }
    }

    private func save() async {
        do { meeting = try await hub.client.saveMeetingToMemory(meeting.id); line = "Saved to memory."; changed() } catch { line = "Could not save. " + error.localizedDescription }
    }

    private func asChat(to: String = "chat") async {
        do { let s = try await hub.client.meetingToChat(meeting.id, to: to); close(); open(s.id) } catch { line = "Could not open it. " + error.localizedDescription }
    }

    private func delete() async {
        do { try await hub.client.deleteMeeting(meeting.id); changed(); close() } catch { line = "Could not delete. " + error.localizedDescription }
    }
}

/// The wrap-up as sections (web NotesPage): summary, my and others' action items, decisions, open
/// questions, the notes file. An older hub's Markdown-only notes show as Markdown.
struct MeetingNotesView: View {
    let meeting: Meeting
    let notes: MeetingNotesDoc

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            if notes.hasSections {
                if !notes.summary.isEmpty { Text(notes.summary).font(.sans(15)).foregroundStyle(Tone.fg).textSelection(.enabled) }
                mine
                theirs
                list("Decisions", notes.decisions)
                list("Open questions", notes.openQuestions)
            } else {
                MarkdownView(blocks: MarkdownBlocks.parse(notes.markdown.isEmpty ? "No notes were written." : notes.markdown))
            }
            if let p = meeting.notesPath {
                Text("Notes file: ").font(.sans(13)).foregroundStyle(Tone.fg3) + Text(p).font(.mono(12.5)).foregroundStyle(Tone.fg2)
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("meeting-notes")
    }

    @ViewBuilder private var mine: some View {
        if !notes.mine.isEmpty {
            CardSection(title: "My action items (\(notes.mine.count))") {
                ForEach(Array(notes.mine.enumerated()), id: \.offset) { _, a in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(a.what).font(.sans(14)).foregroundStyle(Tone.fg)
                        Spacer(minLength: 8)
                        if let due = a.due { Text(due).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
                        if a.taskId != nil { Text("Task").font(.sans(12.5, .medium)).foregroundStyle(Tone.signal) }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
        }
    }

    @ViewBuilder private var theirs: some View {
        if !notes.theirs.isEmpty {
            CardSection(title: "Others' action items (\(notes.theirs.count))") {
                ForEach(Array(notes.theirs.enumerated()), id: \.offset) { _, a in
                    let due = a.due.map { ", by " + $0 } ?? ""
                    (Text(a.who).foregroundStyle(Tone.fg) + Text(": " + a.what + due).foregroundStyle(Tone.fg2))
                        .font(.sans(14)).frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
        }
    }

    @ViewBuilder private func list(_ title: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            CardSection(title: "\(title) (\(items.count))") {
                ForEach(Array(items.enumerated()), id: \.offset) { _, s in
                    Text(s).font(.sans(14)).foregroundStyle(Tone.fg).frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
        }
    }
}
