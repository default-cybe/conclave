import ConclaveKit
import SwiftUI

/// The location banner (web LocationBanner.tsx, Android chat/LocationBanner.kt): one line above the
/// composer, only when the session's folder needs the owner (device offline, folder missing, a copy
/// that is behind, another history), with its actions, the main one first.
struct LocationBanner: View {
    let hub: HubModel
    let session: Session
    @State private var location: SessionLocation?
    @State private var busy: String?
    @State private var pressed: Locations.Action?
    @State private var note: String?
    @State private var picking = false
    /// Choose folder: browse the device; clone: the folder picked is where the copy goes.
    @State private var choice: FolderChoice?
    /// States set aside (Wait, Continue, Hide), kept while the app runs.
    @AppStorage("location.hidden") private var hiddenRaw = ""

    private var hidden: Set<String> { Set(hiddenRaw.split(separator: "\n").map(String.init)) }

    var body: some View {
        // chats have no folder; a subagent runs where its parent runs
        if !session.isChat, session.parentId == nil {
            content
                .task(id: "\(session.id) \(session.device) \(session.cwd) \(session.status.rawValue) \(hub.devices.first { $0.id == session.device }?.online ?? false)") { await load() }
                .confirmationDialog("Run on another device", isPresented: $picking, titleVisibility: .visible) {
                    ForEach(Locations.moveTargets(hub.devices, current: session.device)) { d in
                        Button(d.name.isEmpty ? (d.id == "local" ? "The hub" : d.id) : d.name) { Task { await move(["device": .string(d.id)], .runOnOther) } }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: { Text("Conclave looks for this session's folder there: the same path, a pinned folder, Syncthing, a learned path pair, then a search.") }
                .sheet(item: $choice) { c in
                    FolderBrowser(client: hub.client, device: c.device, start: c.browseFrom, choose: { _ in }, choice: c) { r in
                        if let s = r.session { hub.apply(.sessionUpdated(s)) }
                        note = r.line.isEmpty ? "Moved." : r.line
                        Task { await load() }
                    }
                }
        }
    }

    @ViewBuilder private var content: some View {
        if let l = location, Locations.shows(l, sessionId: session.id, hidden: hidden) {
            let actions = Locations.actions(l, otherComputers: Locations.moveTargets(hub.devices, current: session.device).count)
            VStack(alignment: .leading, spacing: 8) {
                Text(Locations.line(l)).font(.sans(13.5)).foregroundStyle(Tone.fg).fixedSize(horizontal: false, vertical: true)
                if let note { Text(note).font(.sans(12.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true) }
                // the buttons sit in a row, then two rows, and stack on a phone too narrow for that
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { buttons(actions, l) }
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) { buttons(Array(actions.prefix(2)), l) }
                        HStack(spacing: 8) { buttons(Array(actions.dropFirst(2)), l, from: 2) }
                    }
                    VStack(alignment: .leading, spacing: 6) { buttons(actions, l) }
                }
            }
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .top) { Rectangle().fill(Tone.rule).frame(height: 1) }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("location-banner")
        } else {
            // something to hang .task on: a view that renders nothing never runs its task, so the banner never loaded
            Color.clear.frame(height: 0).accessibilityHidden(true)
        }
    }

    @ViewBuilder private func buttons(_ actions: [Locations.Action], _ l: SessionLocation, from: Int = 0) -> some View {
        ForEach(Array(actions.enumerated()), id: \.element) { i, a in
            Button(busy != nil && pressed == a ? (busy ?? "") : Locations.label(a, l)) { act(a, l) }
                .buttonStyle(CVButton(look: i + from == 0 ? .solid : a.hides ? .quiet : .outline, height: 32))
                .disabled(busy != nil && !a.hides)
        }
    }

    private func act(_ a: Locations.Action, _ l: SessionLocation) {
        pressed = a
        switch a {
        case .runOnSuggestion: if let s = l.suggestion { Task { await move(["device": .string(s.device)], a) } }
        case .runOnOther: picking = true
        case .wait, .proceed, .hide: hiddenRaw = (Array(hidden) + [Locations.hiddenKey(l)]).suffix(100).joined(separator: "\n")
        case .chooseFolder: choice = FolderChoice(l, clone: false)
        case .cloneHere: choice = FolderChoice(l, clone: true)
        case .continueWithoutFiles: Task { await move(["device": .string(session.device), "withoutFiles": .bool(true)], a) }
        case .lookAgain: Task { await move(["device": .string(session.device)], a, label: "Looking") }
        case .checkAgain: Task { busy = "Checking"; await load(refresh: true); busy = nil }
        }
    }

    private func load(refresh: Bool = false) async {
        // an older hub has no location route: the banner just stays away
        location = try? await hub.client.sessionLocation(session.id, refresh: refresh)
    }

    private func move(_ input: JSONObject, _ a: Locations.Action, label: String = "Moving") async {
        pressed = a
        busy = label
        defer { busy = nil }
        do {
            let r = try await hub.client.moveSession(session.id, input)
            if r.resolved, let s = r.session { hub.apply(.sessionUpdated(s)) }
            // no folder found there: Choose folder opens with what the move found (web moveSessionTo)
            let device = input["device"]?.string ?? session.device
            let name = hub.devices.first { $0.id == device }?.name ?? device
            choice = FolderChoice.after(r, sessionId: session.id, device: device, deviceName: name, cwd: session.cwd)
            note = r.resolved ? (r.line.isEmpty ? "Moved." : r.line)
                : r.reason == "offline" ? [r.line, "Moving needs the device online, to find the folder there."].filter { !$0.isEmpty }.joined(separator: " ")
                : r.line.isEmpty ? "No folder found there. Choose one." : r.line
            await load()
        } catch {
            note = "Failed. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
