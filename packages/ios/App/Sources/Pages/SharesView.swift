import ConclaveKit
import SwiftUI

/// Shares (web /shares, Android friends/SharesScreen.kt): what friends sent, waiting first, with Accept and
/// Decline; and what you sent, each friend's state, with Unsend. Nothing a friend sends is fetched before
/// you accept it. A page under Friends.
struct SharesView: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var received: [ReceivedShare]?
    @State private var sent: [SentShare] = []
    @State private var busy: String?
    @State private var line: String?
    @State private var error: String?
    @State private var unsending: SentShare?
    /// An accepted share, opened: read it, fork it, hand it off, keep it, apply its code.
    @State private var opened: ReceivedShare?

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        Page(title: "Shares", sub: "Chats and sessions friends sent you, and the ones you sent them. Nothing a friend sends is fetched before you accept it.") {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let received {
                let inbox = ShareWords.receivedOrder(received)
                let waiting = inbox.filter(ShareWords.waiting).count
                CardSection(title: waiting > 0 ? "From friends, \(waiting) waiting" : "From friends",
                            note: inbox.isEmpty ? "Nothing yet. When a friend sends you a chat or a session, it lands in your Inbox and here." : nil) {
                    ForEach(inbox) { s in receivedRow(s, now) }
                }
                let out = ShareWords.sentOrder(sent)
                CardSection(title: "Sent", note: out.isEmpty ? "You have not sent a share. Send one from the web, a chat's menu, Send to friend." : nil) {
                    ForEach(out) { s in sentRow(s) }
                }
            } else if error == nil {
                LoadingLine(text: "Reading the shares")
            }
        }
        .refreshable { await load() }
        .task { await load() }
        .confirmationDialog("Unsend this share?", isPresented: Binding(get: { unsending != nil }, set: { if !$0 { unsending = nil } }), titleVisibility: .visible, presenting: unsending) { s in
            Button("Unsend", role: .destructive) { Task { await run(s.id, "Unsent. Their hubs are asked to delete their copies.") { _ = try await hub.client.unsendShare(s.id) } } }
        } message: { _ in Text("Each friend's hub is asked to delete its copy. Forks and handoffs they made stay theirs.") }
        .sheet(item: $opened) { s in ReceivedShareSheet(hub: hub, share: s, open: open) }
        .task {
            #if DEBUG
            // CI shots: `-openShare <id>` opens that share once the list is in
            if let id = UserDefaults.standard.string(forKey: "openShare") {
                await load()
                opened = received?.first { $0.id == id }
            }
            #endif
        }
    }

    private func receivedRow(_ s: ReceivedShare, _ now: Int64) -> some View {
        let w = ShareWords.received(s, now: now)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(s.title.isEmpty ? "Untitled" : s.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2)
                Spacer(minLength: 8)
                Text(w.0).font(.sans(12.5)).foregroundStyle(tone(w.1)).fixedSize()
            }
            Text("From \(s.friendName). \(ShareWords.summary(s.kind, s.summary)).").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if let note = s.note, !note.isEmpty { Text("“\(note)”").font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
            if let more = w.2 { Text(more).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true) }
            if s.state == "accepted", !s.updateWaiting {
                Button("Open") { opened = s }.buttonStyle(CVButton(look: .outline, height: 32))
            } else if ShareWords.waiting(s) || s.state == "declined" {
                HStack(spacing: 8) {
                    Button(busy == s.id ? "Fetching" : ShareWords.acceptLabel(s)) {
                        Task { await run(s.id, "Accepted. Open it to read it or continue it.") { _ = try await hub.client.acceptShare(s.id) } }
                    }
                    .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                    if s.state == "accepted" {
                        Button("Open") { opened = s }.buttonStyle(CVButton(look: .outline, height: 32))
                    }
                    if s.state == "offered" {
                        Button("Decline") { Task { await run(s.id, "Declined. \(s.friendName)'s hub is not told.") { _ = try await hub.client.declineShare(s.id) } } }
                            .buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
                    }
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .accessibilityElement(children: .contain)
    }

    private func sentRow(_ s: SentShare) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Button { if hub.session(s.sessionId) != nil { open(s.sessionId) } } label: {
                    Text(s.title.isEmpty ? "Untitled" : s.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2).multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
                Spacer(minLength: 8)
                Text("Revision \(s.revision)").font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3).fixedSize()
            }
            Text(ShareWords.summary(s.kind, s.summary) + ".").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            ForEach(Array(s.recipients.enumerated()), id: \.offset) { _, r in
                let w = ShareWords.recipient(r, s)
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(r.friendName).font(.sans(13)).foregroundStyle(Tone.fg)
                    Text(w.0).font(.sans(12.5)).foregroundStyle(tone(w.1))
                    if let more = w.2 { Text(more).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(2) }
                }
            }
            if s.state == "active" {
                Button(busy == s.id ? "Unsending" : "Unsend") { unsending = s }
                    .buttonStyle(CVButton(look: .quietFault, height: 30)).disabled(busy != nil)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func load() async {
        do {
            async let r = hub.client.receivedShares()
            async let s = hub.client.sentShares()
            (received, sent) = try await (r, s)
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func run(_ id: String, _ done: String, _ op: () async throws -> Void) async {
        busy = id
        defer { busy = nil }
        do {
            try await op()
            line = done
            await load()
        } catch {
            line = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func tone(_ t: Providers.Tone) -> Color {
        switch t {
        case .ok: Tone.ok
        case .live: Tone.signal
        case .dim: Tone.fg3
        case .warn: Tone.warn
        case .fault: Tone.fault
        }
    }
}
