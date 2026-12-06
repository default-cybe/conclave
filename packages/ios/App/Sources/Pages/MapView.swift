import ConclaveKit
import SwiftUI

/// The Map (Android MapScreen, web features/map): everything running now, by computer. Each row is
/// a chat, session or workflow with what it does this second and how many subagents work under it;
/// a tap opens the chat, Stop stops it. Refreshes every few seconds while open.
struct MapView: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var snapshot: MapSnapshot?
    @State private var error: String?
    @State private var stopping: MapNode?
    /// Replay (web map Scrubber): the time shown, nil while live; the slider's place while dragged.
    @State private var replay: Int64?
    @State private var drag: Double?

    var body: some View {
        Page(title: "Map", sub: snapshot.map(summary)) {
            EmptyView()
        } content: {
            scrubber
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let s = snapshot {
                let groups = MapWords.byDevice(s)
                if groups.isEmpty { EmptyLine(text: "Nothing runs now. Chats and sessions show here while they work.") }
                ForEach(groups, id: \.1) { device, name, rows in
                    CardSection(title: name + (device?.online == false ? "  offline" : "")) {
                        ForEach(rows) { n in row(n, s) }
                    }
                }
            } else if error == nil {
                LoadingLine()
            }
        }
        .refreshable { await load() }
        #if DEBUG
        // CI shots: `-mapReplay` shows the hub three hours ago
        .onAppear { if ProcessInfo.processInfo.arguments.contains("-mapReplay"), replay == nil { replay = Int64(Date().timeIntervalSince1970 * 1000) - 10_800_000 } }
        #endif
        .task(id: replay) {
            // the web keeps a live socket; a few seconds is close enough here. A replay loads once.
            while !Task.isCancelled {
                await load()
                if replay != nil { return }
                try? await Task.sleep(for: .seconds(4))
            }
        }
        .alert("Stop \(stopping?.title ?? "")?", isPresented: Binding(get: { stopping != nil }, set: { if !$0 { stopping = nil } }), presenting: stopping) { n in
            Button("Stop", role: .destructive) { Task { await stop(n) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("The turn ends now; what it already did stays.") }
    }

    /// The last 24 hours in 5-minute steps; the right end is live, "Back to live" returns.
    private var scrubber: some View {
        let now = Double(Date().timeIntervalSince1970 * 1000)
        let from = now - 86_400_000
        let shown = drag ?? replay.map(Double.init) ?? now
        let live = replay == nil && drag == nil
        return HStack(spacing: 12) {
            Slider(value: Binding(get: { shown }, set: { drag = $0 }), in: from...now, step: 300_000) { editing in
                guard !editing, let d = drag else { return }
                drag = nil
                // near the right end is live
                replay = now - d < 86_400_000 * 0.01 ? nil : Int64(d)
            }
            .tint(live ? Tone.signal : Tone.fg)
            .accessibilityLabel("Replay the last 24 hours")
            .accessibilityValue(live ? "Live" : MapWords.clock(Int64(shown), now: Int64(now)))
            .accessibilityIdentifier("map-replay")
            Group {
                if live {
                    Text("Live").font(.sans(13, .medium)).foregroundStyle(Tone.signal)
                } else {
                    Button("Back to live") { replay = nil }.buttonStyle(CVButton(look: .quiet, height: 30)).accessibilityIdentifier("map-live")
                }
            }
            .frame(width: 110, alignment: .trailing)
        }
    }

    private func summary(_ s: MapSnapshot) -> String {
        let running = s.nodes.filter { $0.state == "running" }.count
        let waiting = s.nodes.filter { $0.state == "waiting" }.count
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        if let replay { return "Replay of \(MapWords.clock(replay, now: now)): \(running) running, \(waiting) waiting" }
        return [running > 0 ? "\(running) running" : nil, waiting > 0 ? "\(waiting) waiting on you" : nil].compactMap { $0 }.joined(separator: ", ").nilIfEmpty ?? "Nothing runs now"
    }

    private func row(_ n: MapNode, _ s: MapSnapshot) -> some View {
        let kids = MapWords.children(s, of: n.id)
        let live = n.state == "running"
        return HStack(spacing: 10) {
            Circle().fill(dot(n.state)).frame(width: 8, height: 8)
            Button { if n.kind != "workflow" { open(n.id) } } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(n.title.isEmpty ? (n.kind == "workflow" ? "Workflow" : "Untitled") : n.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text([MapWords.line(n), kids > 0 ? "\(kids) \(kids == 1 ? "subagent" : "subagents")" : nil, n.agent].compactMap { $0 }.joined(separator: " · "))
                        .font(.sans(12)).foregroundStyle(n.state == "waiting" ? Tone.warn : Tone.fg3).lineLimit(1).truncationMode(.middle)
                }
                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if live, replay == nil { Button("Stop") { stopping = n }.buttonStyle(CVButton(look: .quietFault, height: 30)) }
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
    }

    private func dot(_ state: String) -> Color {
        switch state {
        case "running": Tone.signal
        case "waiting": Tone.warn
        case "failed": Tone.fault
        default: Tone.fg4
        }
    }

    private func load() async {
        do {
            snapshot = try await hub.client.map(at: replay)
            error = nil
        } catch {
            if error is CancellationError { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    private func stop(_ n: MapNode) async {
        do {
            if n.kind == "workflow", let run = n.runId { _ = try await hub.client.stopWorkflow(run) } else { try await hub.client.abort(n.id) }
            await load()
        } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
    }
}
