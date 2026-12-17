import ConclaveKit
import SwiftUI

/// A meeting's live part (desktop overlay, web MeetingPage): Listen on this device, the words heard,
/// Pause, Resume and End, Answer now, and the answers as they stream. While another app listens,
/// the answers still show here.
struct MeetingLivePanel: View {
    let hub: HubModel
    @Binding var meeting: Meeting
    @State private var listener: MeetingListener?
    @State private var live: MeetingLive?
    @State private var question = ""
    @State private var line: String?
    @Environment(\.scenePhase) private var scene

    private var phase: MeetingListener.Phase { listener?.phase ?? .idle }
    private var holder: String? { live?.audioClientId }
    private var ending: Bool { listener?.ending == true }
    private var running: Bool { meeting.status == "live" || meeting.status == "paused" }

    var body: some View {
        CardSection(title: "Live") {
            VStack(alignment: .leading, spacing: 12) {
                controls
                if let e = listener?.error ?? line { Text(e).font(.sans(12.5)).foregroundStyle(Tone.fault) }
                if running || phase == .listening { askRow }
                answers
            }
            .padding(14)
        }
        .task(id: meeting.id) {
            // a reopen takes the meeting's listener back, with its waiting lines and its Retry
            listener = MeetingListener.of(meeting.id, client: hub.client)
            await poll()
        }
        // the answers stream into the meeting session's chat: its live text comes while this shows
        .showsLive(hub, meeting.sessionId.isEmpty ? nil : meeting.sessionId)
        // a start still waiting on a permission or the hub stops too: the mic never opens off screen
        .onDisappear { if phase == .listening || phase == .starting { Task { await listener?.leave() } } }
        // the app has no background audio: iOS cuts the mic, so it pauses and Resume starts it again
        .onChange(of: scene) { _, s in if s == .background { Task { await listener?.leave() } } }
    }

    @ViewBuilder private var controls: some View {
        if phase == .idle, let holder, !ListenWords.canListen(meeting, holder: holder, me: MeetingListener.clientId) {
            Text("Another app is listening (\(holder)). Answers show here as they come.").font(.sans(13)).foregroundStyle(Tone.fg3)
        } else {
            switch phase {
            case .idle, .starting:
                Text(meeting.status == "paused" ? "Paused." : "Conclave hears this device's microphone until you end the meeting. Keep the app open.")
                    .font(.sans(13)).foregroundStyle(Tone.fg3)
                HStack(spacing: 8) {
                    Button(meeting.status == "paused" ? "Resume" : "Listen on this device") { Task { await listen() } }
                        .buttonStyle(CVButton(look: .solid, height: 34)).disabled(phase == .starting || ending)
                        .accessibilityIdentifier("meeting-listen")
                    if running { Button("End meeting") { Task { await end() } }.buttonStyle(CVButton(look: .quietFault, height: 34)).disabled(ending) }
                }
            case .listening, .paused:
                heard
                HStack(spacing: 8) {
                    if phase == .listening {
                        Button("Pause") { Task { await listener?.pause() } }.buttonStyle(CVButton(look: .outline, height: 34))
                    } else {
                        Button("Resume") { Task { await listen() } }.buttonStyle(CVButton(look: .solid, height: 34)).disabled(ending)
                    }
                    Button((listener?.unsent ?? 0) > 0 ? "Retry" : "End meeting") { Task { await end() } }.buttonStyle(CVButton(look: .quietFault, height: 34)).disabled(ending)
                    if (listener?.unsent ?? 0) > 0 {
                        Button("End without them") { Task { await end(force: true) } }.buttonStyle(CVButton(look: .quiet, height: 34)).disabled(ending)
                    }
                }
            }
        }
    }

    private var heard: some View {
        VStack(alignment: .leading, spacing: 4) {
            let how = listener?.onDevice == true ? "Listening, speech to text on this device" : "Listening"
            Label(phase == .paused ? "Paused" : how, systemImage: phase == .paused ? "pause.circle" : "waveform")
                .font(.sans(12.5, .medium)).foregroundStyle(phase == .paused ? Tone.warn : Tone.fault)
            Text(listener?.caption.isEmpty == false ? listener!.caption : "Waiting for speech…")
                .font(.sans(14)).foregroundStyle(Tone.fg2).lineLimit(3)
        }
    }

    private var askRow: some View {
        HStack(spacing: 8) {
            TextField("A question, or empty for what was said last", text: $question)
                .font(.sans(14)).textFieldStyle(.roundedBorder).submitLabel(.send)
                .onSubmit { Task { await ask() } }
            Button("Answer now") { Task { await ask() } }.buttonStyle(CVButton(look: .outline, height: 34))
                .accessibilityIdentifier("meeting-answer-now")
        }
    }

    @ViewBuilder private var answers: some View {
        let list = (live?.answers ?? []).reversed()
        if list.isEmpty {
            if running { Text("No answers yet. A question from the room gets one.").font(.sans(13)).foregroundStyle(Tone.fg3) }
        } else {
            ForEach(Array(list)) { a in answerRow(a) }
        }
    }

    private func answerRow(_ a: MeetingAnswer) -> some View {
        let text = hub.chat(meeting.sessionId).transcript.messages.first { $0.id == a.messageId }?.content.plainText ?? ""
        return VStack(alignment: .leading, spacing: 4) {
            if !a.question.isEmpty { Text(a.question).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            if !text.isEmpty { Text(text).font(.sans(15)).foregroundStyle(Tone.fg).textSelection(.enabled) }
            HStack(spacing: 8) {
                switch a.state {
                case "streaming":
                    Text(text.isEmpty ? "Answering…" : "Still answering").font(.sans(12)).foregroundStyle(Tone.signal)
                    Button("Stop") { Task { try? await hub.client.cancelAnswer(meeting.id, answerId: a.id) } }.buttonStyle(CVButton(look: .quiet, height: 26, size: 12))
                case "failed": Text(a.error ?? "The answer failed.").font(.sans(12)).foregroundStyle(Tone.fault)
                case "cancelled": Text("Stopped").font(.sans(12)).foregroundStyle(Tone.fg3)
                default: EmptyView()
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain).accessibilityIdentifier("meeting-answer-" + a.id)
    }

    /// The meeting and its answers every 2 s while the sheet is open; the answers' text streams
    /// into the meeting session's chat model from the hub's events.
    private func poll() async {
        let chat = hub.chat(meeting.sessionId)
        while !Task.isCancelled, meeting.status != "ended", meeting.status != "failed" {
            if let l = try? await hub.client.meetingLive(meeting.id) {
                live = l
                meeting = l.meeting
                if !l.answers.isEmpty, !meeting.sessionId.isEmpty {
                    await chat.loadIfNeeded()
                    let held = Set(chat.transcript.messages.map(\.id))
                    if l.answers.contains(where: { !held.contains($0.messageId) }) { await chat.catchUp() }
                }
            }
            try? await Task.sleep(for: .seconds(2))
        }
    }

    private func listen() async {
        let l = listener ?? MeetingListener.of(meeting.id, client: hub.client)
        listener = l
        await l.start(meeting)
    }

    private func end(force: Bool = false) async {
        if let listener { await listener.end(force: force) } else {
            do { try await hub.client.endMeeting(meeting.id) } catch { line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
        }
        if let l = try? await hub.client.meetingLive(meeting.id) { live = l; meeting = l.meeting }
    }

    private func ask() async {
        do {
            try await hub.client.answerNow(meeting.id, question: question)
            question = ""
            line = nil
        } catch {
            line = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}
