import ConclaveKit
import SwiftUI

/// Findings across Security sessions (web features/review/ProjectViews.tsx): every finding with project,
/// session and state filters, assets by documented location, a comparison of two sessions of one
/// project, and the evidence map. Read from the hub only; incognito sessions' rows never show.
struct ReviewBoardView: View {
    enum Tab: String, CaseIterable, Hashable {
        case inbox, assets, compare, graph
        var label: String { switch self { case .inbox: "All findings"; case .assets: "Assets"; case .compare: "Compare"; case .graph: "Graph" } }
    }

    let hub: HubModel
    let tab: Tab
    let open: (ReviewRow, ReviewStore.Where) -> Void
    @State private var filter = ReviewBoard.Filter()
    @State private var picked: String?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var store: ReviewStore { hub.review }
    /// Loaded rows, newest first, without an incognito session's.
    private var rows: [ReviewRow] {
        ReviewBoard.visible(store.rows(store.inbox.ids)) { id in hub.session(id)?.isIncognito == true }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            switch store.inbox.status {
            case .idle, .loading: LoadingLine()
            case .unavailable:
                EmptyLine(text: "This hub does not list findings across sessions yet. Update the hub to use All findings, Assets, Compare and the graph, and to keep notes on the hub. Each session's own desk still works.")
            case .error(let e): ErrorBox(message: "The findings could not be read: \(e).") { Task { await store.loadInbox() } }
            case .ready:
                if rows.isEmpty {
                    EmptyLine(text: "No findings from Security sessions yet. When a hunt posts one, it shows here with its project, session and evidence.")
                } else {
                    loadedLine
                    content
                }
            }
        }
        .task { if store.inbox.status == .idle { await store.loadInbox() } }
        .onChange(of: tab) { _, _ in picked = nil }
    }

    private var loadedLine: some View {
        HStack(spacing: 10) {
            Text(store.inbox.next != nil ? "The newest \(rows.count) findings are loaded. Older ones are still on the hub, so counts here are partial." : "\(rows.count) \(rows.count == 1 ? "finding" : "findings") from the hub, all loaded.")
                .font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if store.inbox.next != nil {
                Button(store.inbox.more ? "Loading…" : "Load more") { Task { await store.loadInbox(more: true) } }
                    .buttonStyle(CVButton(look: .outline)).disabled(store.inbox.more)
            }
            Button("Refresh") { Task { await store.loadInbox() } }.buttonStyle(CVButton(look: .quiet))
            if let e = store.inbox.moreError { Text("Loading more failed: \(e).").font(.sans(12.5)).foregroundStyle(Tone.fault) }
        }
    }

    @ViewBuilder private var content: some View {
        let shown = ReviewBoard.pick(rows, filter)
        let chosen = picked.flatMap { store.byId[$0] }
        switch tab {
        case .inbox, .assets:
            filters(withState: true)
            listAndDetail(chosen) {
                if shown.isEmpty { clearLine } else if tab == .inbox { rowList(shown) } else { assets(shown) }
            }
        case .compare:
            ReviewCompareView(hub: hub, rows: rows, picked: picked) { picked = $0.id }
            detailBelow(chosen)
        case .graph:
            filters(withState: false)
            // the map filters state and words itself; project and session scope it here
            ReviewGraphView(rows: ReviewBoard.pick(rows, scopeOnly)) { picked = $0.id }
            detailBelow(chosen)
        }
    }

    private var clearLine: some View {
        VStack(alignment: .leading, spacing: 8) {
            EmptyLine(text: "No findings match these filters.")
            Button("Clear filters") { filter = .init() }.buttonStyle(CVButton(look: .quiet))
        }
    }

    // MARK: - Filters

    private var scopeOnly: ReviewBoard.Filter {
        var f = filter
        f.state = nil
        f.query = ""
        return f
    }

    private func filters(withState: Bool) -> some View {
        let projects = ReviewBoard.projects(rows)
        let scoped = ReviewBoard.pick(rows, scopeOnly)
        let sessions = ReviewBoard.sessions(rows.filter { filter.project == "all" || $0.projectKey == filter.project })
        let counts = ReviewBoard.counts(scoped)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Picker("Project", selection: Binding(get: { filter.project }, set: { filter.project = $0; filter.session = "all" })) {
                    Text("All projects").tag("all")
                    ForEach(projects) { p in Text("\(p.name) on \(deviceName(p.device)) (\(p.count))").tag(p.key) }
                }
                .accessibilityIdentifier("review-project")
                Picker("Session", selection: $filter.session) {
                    Text("All sessions").tag("all")
                    ForEach(sessions) { s in Text(s.title.isEmpty ? "Untitled session" : s.title).tag(s.id) }
                }
                .accessibilityIdentifier("review-session")
            }
            .pickerStyle(.menu).tint(Tone.fg)
            if withState {
                Segmented(options: [(nil as ReviewState?, "All \(scoped.count)")] + ReviewBoard.states.map { (Optional($0), "\($0.rawValue.capitalized) \(counts[$0] ?? 0)") },
                          selection: $filter.state, id: "review-state")
                // the graph has its own state and word filters
                TextField("Filter by words", text: $filter.query).font(.sans(14)).autocorrectionDisabled().textInputAutocapitalization(.never)
                    .padding(8).panel(Tone.raise, radius: Radius.r2, border: Tone.rule)
            }
        }
    }

    private func deviceName(_ id: String) -> String {
        id.isEmpty ? "unknown device" : hub.devices.first { $0.id == id }?.name ?? id
    }

    // MARK: - Lists

    @ViewBuilder private func listAndDetail<L: View>(_ chosen: ReviewRow?, @ViewBuilder list: () -> L) -> some View {
        if Metrics(sizeClass).compact {
            if let chosen {
                Button("Back to the list") { picked = nil }.buttonStyle(CVButton(look: .quiet))
                ReviewRowDetail(hub: hub, row: chosen, open: open).id(chosen.id)
            } else { list() }
        } else {
            HStack(alignment: .top, spacing: 20) {
                list().frame(maxWidth: 380)
                Group { if let chosen { ReviewRowDetail(hub: hub, row: chosen, open: open).id(chosen.id) } else { EmptyLine(text: "Pick a finding to read it.") } }
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    @ViewBuilder private func detailBelow(_ chosen: ReviewRow?) -> some View {
        if let chosen {
            Divider().overlay(Tone.rule)
            Button("Close") { picked = nil }.buttonStyle(CVButton(look: .quiet))
            ReviewRowDetail(hub: hub, row: chosen, open: open).id(chosen.id)
        }
    }

    private func rowList(_ rows: [ReviewRow]) -> some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { r in ReviewRowItem(row: r, selected: r.id == picked, project: true) { picked = r.id } }
        }
    }

    private func assets(_ rows: [ReviewRow]) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(ReviewBoard.assetGroups(rows)) { g in
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(g.project.name) on \(deviceName(g.project.device))").font(.sans(14, .semibold)).foregroundStyle(Tone.fg)
                    if !g.project.cwd.isEmpty { Text(g.project.cwd).font(.mono(11.5)).foregroundStyle(Tone.fg3) }
                    ForEach(g.assets) { a in
                        DisclosureGroup {
                            ForEach(a.rows) { r in ReviewRowItem(row: r, selected: r.id == picked, project: false) { picked = r.id } }
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(a.resource).font(.mono(12.5)).foregroundStyle(Tone.fg).lineLimit(2)
                                Text("\(ReviewBoard.stateWords(a.rows)) · \(a.sessions) \(a.sessions == 1 ? "session" : "sessions")")
                                    .font(.sans(12)).foregroundStyle(Tone.fg3)
                            }
                        }
                        .tint(Tone.fg3)
                    }
                    // each unknown location is its own row, never one merged "unknown" asset
                    if !g.unknown.isEmpty {
                        Text("No location recorded (\(g.unknown.count)): each finding stands alone.").font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2)
                        ForEach(g.unknown) { r in ReviewRowItem(row: r, selected: r.id == picked, project: false) { picked = r.id } }
                    }
                }
                .padding(12).panel(Tone.card, radius: Radius.r3, border: Tone.rule)
            }
        }
    }
}

/// One row in a list: title, state, place and (across projects) project and session.
struct ReviewRowItem: View {
    let row: ReviewRow
    let selected: Bool
    let project: Bool
    let tap: () -> Void
    var body: some View {
        Button(action: tap) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(row.title.isEmpty ? "Untitled finding" : row.title).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 6)
                    StateWord(text: row.state.rawValue, color: row.state.tone)
                }
                Text(row.location.isEmpty ? "no location recorded" : row.location).font(.mono(11.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                if project {
                    Text("\(ReviewBoard.projectName(row.cwd)) · \(row.sessionTitle.isEmpty ? "Untitled session" : row.sessionTitle)\(row.note.isEmpty && row.fix.isEmpty ? "" : " · noted")")
                        .font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(selected ? Tone.sideActive : .clear, in: RoundedRectangle(cornerRadius: Radius.r2))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("review-row-" + row.id)
    }
}

/// Two sessions of one project (same device and folder), matched on title and recorded location.
struct ReviewCompareView: View {
    let hub: HubModel
    let rows: [ReviewRow]
    let picked: String?
    let pick: (ReviewRow) -> Void
    @State private var project = ""
    @State private var earlierId = ""
    @State private var laterId = ""

    private var store: ReviewStore { hub.review }

    var body: some View {
        // listed Security sessions with no row yet can be picked too; never an incognito one
        let hunts = hub.sessions.filter { StartMode.of($0) == .security && !$0.isIncognito && !$0.cwd.isEmpty }
        let all = ReviewBoard.sessions(rows, extra: hunts)
        let projects = Dictionary(grouping: all, by: \.projectKey).filter { $0.value.count >= 2 }
        let keys = projects.keys.sorted { (projects[$0]!.first?.at ?? 0) > (projects[$1]!.first?.at ?? 0) }
        let key = projects[project] != nil ? project : keys.first
        let list = key.flatMap { projects[$0] }?.sorted { $0.at > $1.at } ?? []
        let later = list.first { $0.id == laterId } ?? list.first
        let earlier = list.first { $0.id == earlierId } ?? list.first { $0.id != later?.id }
        VStack(alignment: .leading, spacing: 12) {
            if keys.isEmpty {
                EmptyLine(text: "A comparison needs two Security sessions in the same folder on the same device. None of the loaded projects has two yet.")
            } else {
                Picker("Project", selection: Binding(get: { key ?? "" }, set: { project = $0; earlierId = ""; laterId = "" })) {
                    ForEach(keys, id: \.self) { k in Text(label(projects[k]!.first!)).tag(k) }
                }
                Picker("Earlier session", selection: Binding(get: { earlier?.id ?? "" }, set: { earlierId = $0 })) {
                    ForEach(list) { s in Text(title(s)).tag(s.id) }
                }
                Picker("Later session", selection: Binding(get: { later?.id ?? "" }, set: { laterId = $0 })) {
                    ForEach(list) { s in Text(title(s)).tag(s.id) }
                }
                Text("Findings match on their title and recorded location. Each session is read whole from the hub.").font(.sans(12.5)).foregroundStyle(Tone.fg3)
                if let earlier, let later { result(earlier, later) }
            }
        }
        .pickerStyle(.menu).tint(Tone.fg)
    }

    private func label(_ s: ReviewBoard.SessionInfo) -> String {
        "\(ReviewBoard.projectName(s.cwd)) on \(hub.devices.first { $0.id == s.device }?.name ?? (s.device.isEmpty ? "unknown device" : s.device))"
    }

    private func title(_ s: ReviewBoard.SessionInfo) -> String {
        (s.title.isEmpty ? "Untitled session" : s.title) + (s.at > 0 ? ", " + Date(timeIntervalSince1970: Double(s.at) / 1000).formatted(date: .abbreviated, time: .shortened) : "")
    }

    @ViewBuilder private func result(_ a: ReviewBoard.SessionInfo, _ b: ReviewBoard.SessionInfo) -> some View {
        let la = store.sessions[a.id], lb = store.sessions[b.id]
        Group {
            if a.id == b.id {
                Text("Pick two different sessions.").font(.sans(13)).foregroundStyle(Tone.warn)
            } else if let failed = [la, lb].compactMap({ $0 }).first(where: Self.failed) {
                Text(failed.status == .unavailable ? "This hub cannot read one session at a time yet, so no comparison is shown." : "A session could not be read. No comparison is shown.")
                    .font(.sans(13)).foregroundStyle(Tone.fault)
                Button("Try again") { Task { await store.loadSession(a.id, force: true); await store.loadSession(b.id, force: true) } }
                    .buttonStyle(CVButton(look: .outline))
            } else if let la, let lb, la.status == .ready, lb.status == .ready {
                let res = ReviewBoard.compare(store.rows(la.ids), store.rows(lb.ids), completeA: la.complete, completeB: lb.complete)
                VStack(alignment: .leading, spacing: 14) {
                    if res.partial {
                        Text("Partial: a session has more findings than were read. \"New\" and \"Not seen\" cover the loaded rows only and may be wrong.")
                            .font(.sans(13)).foregroundStyle(Tone.warn)
                    }
                    Text("\(res.both.count) in both, \(res.added.count) new in the later session, \(res.notSeen.count) not seen in it.").font(.sans(13)).foregroundStyle(Tone.fg2)
                    section(res.partial ? "New in the loaded rows of the later session" : "New in the later session", "Recorded in the later session only.", res.added, later: true)
                    section(res.partial ? "Not seen in the loaded rows of the later session" : "Not seen in the later session",
                            "Recorded earlier, not recorded in the later session. Not seen does not mean fixed: the later session may not have looked.", res.notSeen, later: false)
                    section("In both", "Recorded in both sessions; a state change shows as from → to.", res.both, later: true)
                }
            } else {
                LoadingLine()
            }
        }
        .task(id: a.id + "|" + b.id) {
            guard a.id != b.id else { return }
            async let x = store.loadSession(a.id)
            async let y = store.loadSession(b.id)
            _ = await (x, y)
        }
    }

    private static func failed(_ l: ReviewStore.SessionLoad) -> Bool {
        if case .error = l.status { return true }
        return l.status == .unavailable
    }

    private func section(_ title: String, _ help: String, _ matches: [ReviewBoard.Match], later: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("\(title) (\(matches.count))").font(.sans(14, .semibold)).foregroundStyle(Tone.fg)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3)
            ForEach(matches) { x in
                let row = (later ? x.b.first : nil) ?? x.a.first ?? x.b.first
                Button { if let row { pick(row) } } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(x.title.isEmpty ? "Untitled finding" : x.title).font(.sans(13.5, .medium)).foregroundStyle(Tone.fg)
                        Text([x.location.isEmpty ? "no location recorded" : x.location,
                              x.moved ? "\(x.from!.rawValue) → \(x.to!.rawValue)" : (x.to ?? x.from)?.rawValue,
                              x.a.count > 1 || x.b.count > 1 ? "recorded \(max(x.a.count, x.b.count)) times" : nil].compactMap { $0 }.joined(separator: " · "))
                            .font(.sans(12)).foregroundStyle(x.moved ? Tone.warn : Tone.fg3)
                    }
                    .padding(6).frame(maxWidth: .infinity, alignment: .leading)
                    .background(row?.id == picked ? Tone.sideActive : .clear, in: RoundedRectangle(cornerRadius: Radius.r2))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }
}
