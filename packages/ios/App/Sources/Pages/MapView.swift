import ConclaveKit
import SwiftUI

/// The Map (Android MapScreen, web features/map): everything running now, by computer. On iPad the
/// web's map (hub, devices, projects, links) with a List view beside it; on a phone the list. A tap
/// opens the node's details (a column on iPad, a sheet on a phone) with Open chat and Stop.
/// Refreshes every few seconds while open.
struct MapView: View {
    let hub: HubModel
    let open: (String) -> Void
    @State private var snapshot: MapSnapshot?
    @State private var error: String?
    @State private var stopping: MapNode?
    /// Replay (web map Scrubber): the time shown, nil while live; the slider's place while dragged.
    @State private var replay: Int64?
    @State private var drag: Double?
    @State private var selected: String?
    /// iPad: the list instead of the map.
    @State private var listShown = false
    /// Open run on a workflow node: the run page in a sheet.
    @State private var run: String?
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce
    /// Streams on the links (web useStreamMode, Android settings mapStreams): full, quiet or lines.
    @AppStorage("mapStreams") private var streams = "full"

    private var phone: Bool { Metrics(sizeClass).compact }
    private var node: MapNode? { selected.flatMap { id in snapshot?.nodes.first { $0.id == id } } }

    var body: some View {
        polled(pages)
            .sheet(isPresented: Binding(get: { phone && node != nil }, set: { if !$0 { selected = nil } })) {
                if let n = node, let s = snapshot { detail(n, s).presentationDetents([.medium, .large]).presentationDragIndicator(.visible) }
            }
            .sheet(isPresented: Binding(get: { run != nil }, set: { if !$0 { run = nil } })) {
                if let run {
                    NavigationStack { WorkflowRunView(hub: hub, runId: run, open: { id in self.run = nil; open(id) }, back: { self.run = nil }) }
                }
            }
        #if DEBUG
        // CI shots: `-mapSelect <id>` opens that node's details
        .onAppear {
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-mapSelect"), i + 1 < args.count { selected = args[i + 1] }
        }
        #endif
    }

    private var pages: some View {
        HStack(spacing: 0) {
            if phone || listShown { listPage } else { canvasPage }
            if !phone, let n = node, let s = snapshot {
                Rectangle().fill(Tone.rule).frame(width: 1)
                detail(n, s).frame(width: 360)
            }
        }
        .background(Tone.bg.ignoresSafeArea())
    }

    private func detail(_ n: MapNode, _ s: MapSnapshot) -> some View {
        MapNodeDetail(node: n, snap: s, replay: replay != nil, phone: phone,
                      select: { selected = $0 },
                      open: { m in
                          selected = nil
                          guard m.kind == "workflow", let r = m.runId else { return open(m.id) }
                          // a phone's details sheet has to leave before the run's sheet can come up
                          Task { try? await Task.sleep(for: .milliseconds(phone ? 450 : 0)); run = r }
                      },
                      stop: { stopping = $0 },
                      close: { selected = nil })
    }

    private var viewPicker: some View {
        Segmented(options: [(false, "Map"), (true, "List")], selection: $listShown, id: "map-view")
    }

    /// web MapPage streams: Full, Quiet, Lines; Reduce motion leaves only Lines.
    private var streamsPicker: some View {
        HStack(spacing: 8) {
            Text(reduce ? "Streams: Lines, as animations are off" : "Streams").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if !reduce {
                Segmented(options: MapWords.streamModes, selection: Binding(get: { MapWords.streamMode(streams, reduced: false) }, set: { streams = $0 }), id: "map-streams")
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// iPad: the title, the sentence and the replay above the map, which takes the rest.
    private var canvasPage: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Map").font(.sans(20, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                    if let s = snapshot { Text(summary(s)).font(.sans(13)).foregroundStyle(Tone.fg3) }
                }
                Spacer(minLength: 0)
                streamsPicker
                viewPicker
            }
            .padding(.horizontal, 28).padding(.top, 28)
            scrubber.padding(.horizontal, 28)
            if let error { ErrorBox(message: error) { Task { await load() } }.padding(.horizontal, 28) }
            canvas
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Tone.bg, for: .navigationBar)
    }

    @ViewBuilder private var canvas: some View {
        if let s = snapshot, !s.nodes.isEmpty {
            MapCanvasView(places: MapLayout.places(s), narrow: MapLayout.places(s, oneSide: true), conflicts: s.conflicts, streams: MapWords.streamMode(streams, reduced: reduce), selected: selected) { id in
                if s.nodes.contains(where: { $0.id == id }) { selected = id }
            }
        } else if snapshot != nil {
            EmptyLine(text: "Nothing runs now. Chats and sessions show here while they work.")
            Spacer(minLength: 0)
        } else if error == nil {
            LoadingLine()
            Spacer(minLength: 0)
        }
    }

    private var listPage: some View {
        Page(title: "Map", sub: snapshot.map(summary)) {
            if !phone { viewPicker }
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
    }

    /// The polling, the replay and the Stop alert, on whichever page shows.
    private func polled(_ content: some View) -> some View {
        content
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
            Button { selected = n.id } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(n.title.isEmpty ? (n.kind == "workflow" ? "Workflow" : "Untitled") : n.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                    Text([MapWords.line(n), kids > 0 ? "\(kids) \(kids == 1 ? "subagent" : "subagents")" : nil, n.agent].compactMap { $0 }.joined(separator: " · "))
                        .font(.sans(12)).foregroundStyle(n.state == "waiting" ? Tone.warn : Tone.fg3).lineLimit(1).truncationMode(.middle)
                }
                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("map-row-\(n.id)")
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
