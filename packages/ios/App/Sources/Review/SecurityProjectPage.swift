import ConclaveKit
import SwiftUI

/// One Security project (web features/review/ProjectPage.tsx): one target, and everything its chats
/// recorded on it. On a roomy iPad a list keeps its detail beside it; else the detail is a sheet.
/// Titles, places and evidence come from hostile targets: always Text(verbatim:), never markdown.
struct SecurityProjectPage: View {
    enum Tab: String, CaseIterable, Hashable { case overview, findings, endpoints, weaknesses, bugs, chats, setup }
    enum Pick: Hashable { case finding(String), endpoint(String), bug(String) }

    let hub: HubModel
    let id: String
    let back: () -> Void
    let open: (String) -> Void
    @State private var tab = Tab.overview
    @State private var picked: Pick?
    @State private var closed = false
    @State private var verdict: ReviewState?
    @State private var query = ""
    @State private var endpointFilter = EndpointFilter.all
    @State private var editing: ProjectEditForm.What?
    @State private var refusal: String?
    @State private var starting = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var textSize

    private var store: SecurityProjectStore { hub.securityProjects }
    private var loaded: SecurityProjectStore.Loaded { store.details[id] ?? .init() }
    private var roomy: Bool { sizeClass == .regular }

    var body: some View {
        Group {
            if let d = loaded.detail { content(d) } else { waiting }
        }
        .background(Tone.bg.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Tone.bg, for: .navigationBar)
        .navigationBarBackButtonHidden(!roomy)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: back) {
                    Label("All projects", systemImage: "chevron.left").labelStyle(.iconOnly).font(.system(size: 17, weight: .medium)).foregroundStyle(Tone.fg)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("project-back")
            }
        }
        .task(id: id) { await load() }
        .onChange(of: phase) { _, p in if p == .active { Task { await load() } } }
        .onAppear { tab = store.tabs[id] ?? .overview }
    }

    private func load() async { await store.load(id, incognito: incognito) }
    private func incognito(_ s: String) -> Bool { hub.session(s)?.isIncognito == true }
    private func save(_ p: SecurityProjectPatch) async -> String? { await store.save(id, p, incognito: incognito) }

    private var waiting: some View {
        ScrollView {
            Group {
                switch loaded.status {
                case .unavailable, .gone:
                    VStack(spacing: 0) {
                        EmptyLine(text: "This project is not on the hub.")
                        Button("All projects", action: back).buttonStyle(CVButton(look: .outline, height: 44))
                    }
                case .error(let e): ErrorBox(message: "The project could not be read: \(e).") { Task { await load() } }
                default: LoadingLine()
                }
            }
            .padding(Metrics(sizeClass).gutter)
        }
    }

    // MARK: - Frame

    @ViewBuilder private func content(_ d: SecurityProjectDetail) -> some View {
        // a note saved here is newer than the project's last read
        let rows = ReviewBoard.newest(d.findings.map { hub.review.byId[$0.id] ?? $0 })
        let endpoints = SecurityProjects.endpoints(d.surface, rows, d.tests ?? [])
        let weak = SecurityProjects.weaknesses(rows)
        let split = roomy && [.findings, .endpoints, .weaknesses, .bugs].contains(tab)
        let m = Metrics(sizeClass)
        Group {
            if split {
                VStack(alignment: .leading, spacing: 0) {
                    header(d, rows, endpoints, weak).padding(.horizontal, m.gutter).padding(.top, 20)
                    HStack(spacing: 0) {
                        ScrollView { list(d, rows, endpoints, weak).padding(.leading, m.gutter).padding(.trailing, 24).padding(.vertical, 16) }
                            .frame(minWidth: 280, idealWidth: 380, maxWidth: 400)
                            .refreshable { await load() }
                        Rectangle().fill(Tone.rule).frame(width: 1)
                        ScrollView {
                            detail(d, rows, endpoints).frame(maxWidth: 720, alignment: .leading)
                                .padding(.horizontal, 24).padding(.vertical, 20)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .id(picked)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        header(d, rows, endpoints, weak)
                        list(d, rows, endpoints, weak)
                    }
                    .frame(maxWidth: 1000, alignment: .leading)
                    .padding(.horizontal, m.gutter).padding(.top, m.compact ? 4 : 20).padding(.bottom, 40)
                    .frame(maxWidth: .infinity, alignment: roomy ? .leading : .center)
                }
                .refreshable { await load() }
            }
        }
        .sheet(isPresented: Binding(get: { !roomy && picked != nil }, set: { if !$0 { picked = nil } })) {
            NavigationStack {
                ScrollView { detail(d, rows, endpoints).padding(20) }.id(picked)
                    .background(Tone.bg)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { picked = nil } } }
            }
        }
        .sheet(item: $editing) { what in ProjectEditForm(what: what, project: d.project, save: save, current: { store.details[id]?.detail?.project }) }
    }

    @ViewBuilder private func header(_ d: SecurityProjectDetail, _ rows: [ReviewRow], _ endpoints: [SecurityProjects.Endpoint], _ weak: [SecurityProjects.Weakness]) -> some View {
        let p = d.project
        let device = hub.devices.first { $0.id == p.device }?.name ?? p.device
        let scope = SecurityProjects.scopeWords(d.scope, device: device, today: String(Date().ISO8601Format().prefix(10)))
        let compact = Metrics(sizeClass).compact
        // large text on a phone: the name gets the whole width, the actions go under it
        let top = compact && textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
        VStack(alignment: .leading, spacing: 10) {
            top {
                Text(verbatim: p.name).font(.sans(compact ? 24 : 20, .semibold)).foregroundStyle(Tone.fg)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).accessibilityAddTraits(.isHeader)
                HStack(spacing: 8) {
                    Button(starting ? "Starting…" : "New chat") { Task { await newChat(p, device) } }
                        .buttonStyle(CVButton(look: .solid, height: 44)).disabled(starting)
                        .accessibilityIdentifier("project-new-chat")
                    Menu {
                        Button("Rename", systemImage: "pencil") { editing = .name }
                        Button(p.archived ? "Restore" : "Archive", systemImage: "archivebox") { Task { refusal = await save(.init(archived: !p.archived)) } }
                    } label: {
                        Image(systemName: "ellipsis").font(.system(size: 16)).foregroundStyle(Tone.fg2).frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .accessibilityLabel("Project actions")
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                ProjectPlace(hub: hub, project: p)
                Text(verbatim: scope.text).font(.sans(13)).foregroundStyle(scope.warn ? Tone.warn : Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            if let refusal { Text(verbatim: refusal).font(.sans(13.5)).foregroundStyle(Tone.fault).accessibilityIdentifier("project-refusal") }
            if p.archived {
                notice("This project is archived. Its chats and findings are kept.", Tone.fg2, "Restore") { Task { refusal = await save(.init(archived: false)) } }
            }
            if let e = loaded.stale {
                notice("The last read failed, so this may be old: \(e).", Tone.warn, "Try again") { Task { await load() } }
            }
            LineTabs(options: Tab.allCases.map { ($0, $0.rawValue.capitalized, count($0, d, rows, endpoints, weak)) },
                     selection: Binding(get: { tab }, set: { tab = $0; picked = nil; store.tabs[id] = $0 }), id: "project-tab")
            if d.more, ![.bugs, .chats, .setup].contains(tab) {
                Text("The newest \(rows.count) findings are shown. Older ones are still on the hub, so counts here are partial.").font(.sans(13)).foregroundStyle(Tone.fg3)
            }
        }
    }

    private func count(_ t: Tab, _ d: SecurityProjectDetail, _ rows: [ReviewRow], _ endpoints: [SecurityProjects.Endpoint], _ weak: [SecurityProjects.Weakness]) -> Int {
        switch t {
        case .overview, .setup: 0
        case .findings: rows.count { $0.status == .open }
        case .endpoints: endpoints.count
        case .weaknesses: weak.count { $0.cwe != nil }
        case .bugs: d.bugs.count
        case .chats: d.sessions.count
        }
    }

    private func notice(_ text: String, _ tone: Color, _ action: String, _ run: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Text(verbatim: text).font(.sans(13)).foregroundStyle(tone)
            Spacer(minLength: 0)
            Button(action, action: run).buttonStyle(CVButton(look: .quiet, height: 44))
        }
        .padding(.leading, 12).padding(.trailing, 4).panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }

    // MARK: - Tabs

    @ViewBuilder private func list(_ d: SecurityProjectDetail, _ rows: [ReviewRow], _ endpoints: [SecurityProjects.Endpoint], _ weak: [SecurityProjects.Weakness]) -> some View {
        switch tab {
        case .overview:
            ProjectOverview(hub: hub, d: d, rows: rows, endpoints: endpoints, roomy: roomy, show: show, open: open) { tab = $0; store.tabs[id] = $0 }
        case .findings: findings(rows)
        case .endpoints: ProjectEndpoints(list: endpoints, tested: d.tests != nil, picked: picked, filter: $endpointFilter) { picked = .endpoint($0) }
        case .weaknesses: ProjectWeaknesses(groups: weak, picked: pickedFinding) { picked = .finding($0) }
        case .bugs: ProjectBugs(d: d, picked: picked) { picked = .bug($0) }
        case .chats:
            if d.sessions.isEmpty { EmptyLine(text: "No chats yet. A new one starts in this folder with the project's brief, scope and findings.") }
            else { ProjectChats(hub: hub, chats: d.sessions, open: open) }
        case .setup: ProjectSetup(hub: hub, d: d, editBrief: { editing = .brief }, save: save)
        }
    }

    private var pickedFinding: String? { if case .finding(let f) = picked { f } else { nil } }

    /// A finding tapped outside a list of findings: a roomy page goes to the list it is in, a phone opens it over this one.
    private func show(_ r: ReviewRow) {
        if roomy {
            tab = .findings
            store.tabs[id] = .findings
            closed = r.status != .open
            verdict = nil
            query = ""
        }
        picked = .finding(r.id)
    }

    @ViewBuilder private func findings(_ rows: [ReviewRow]) -> some View {
        if rows.isEmpty { EmptyLine(text: "No findings yet. A chat of this project adds them as it records them.") } else {
            let filter = { var f = ReviewBoard.Filter(); f.query = query; return f }()
            let matching = ReviewBoard.pick(rows, filter)
            let found = matching.filter { ($0.status != .open) == closed }
            let shown = found.filter { verdict == nil || $0.state == verdict }
            let counts = ReviewBoard.counts(found)
            let shut = matching.count { $0.status != .open }
            VStack(alignment: .leading, spacing: 10) {
                SearchBox(prompt: "Search findings, places, notes", text: $query)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { statusPick(matching.count - shut, shut); Spacer(minLength: 0); verdictPick(found.count, counts) }
                    VStack(alignment: .leading, spacing: 0) { statusPick(matching.count - shut, shut); verdictPick(found.count, counts) }
                }
                if shown.isEmpty {
                    EmptyLine(text: "No \(closed ? "closed" : "open") findings\(query.isEmpty && verdict == nil ? "" : " match").")
                } else {
                    LazyVStack(spacing: 0) {
                        ForEach(shown) { r in RuledRow { ReviewRowItem(row: r, selected: r.id == pickedFinding, project: false) { picked = .finding(r.id) } } }
                    }
                }
            }
        }
    }

    private func statusPick(_ open: Int, _ shut: Int) -> some View {
        FilterWords(options: [(false, "Open \(open)"), (true, "Closed \(shut)")], selection: Binding(get: { closed }, set: { closed = $0; picked = nil }), id: "finding-status")
    }

    private func verdictPick(_ all: Int, _ counts: [ReviewState: Int]) -> some View {
        Menu {
            Picker("Verdict", selection: $verdict) {
                Text("Any verdict (\(all))").tag(nil as ReviewState?)
                ForEach(ReviewBoard.states, id: \.self) { s in Text("\(s.rawValue.capitalized) (\(counts[s] ?? 0))").tag(s as ReviewState?) }
            }
        } label: {
            HStack(spacing: 5) {
                Text(verdict?.rawValue.capitalized ?? "Any verdict").font(.sans(13.5, .medium))
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold))
            }
            .foregroundStyle(Tone.fg2).frame(minHeight: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("Filter by verdict")
    }

    // MARK: - Detail

    @ViewBuilder private func detail(_ d: SecurityProjectDetail, _ rows: [ReviewRow], _ endpoints: [SecurityProjects.Endpoint]) -> some View {
        switch picked {
        case .finding(let f):
            if let r = rows.first(where: { $0.id == f }) {
                ReviewRowDetail(hub: hub, row: r, open: { row, w in
                    hub.review.focus[row.sessionId] = (row.id, w)
                    go(row.sessionId)
                }, retests: SecurityProjects.retests(d.retests, of: r.id)).id(r.id)
            }
        case .endpoint(let e):
            if let e = endpoints.first(where: { $0.id == e }) { EndpointDetail(endpoint: e, tested: d.tests != nil, show: show, open: go) }
        case .bug(let b):
            if let b = d.bugs.first(where: { $0.id == b }) { BugDetail(bug: b, retests: SecurityProjects.retests(d.retests, of: b.id)) }
        case nil:
            EmptyLine(text: tab == .endpoints ? "Pick an entry point to read its tests." : tab == .bugs ? "Pick a bug to read it." : "Pick a finding to read it.")
        }
    }

    /// Closes the sheet over the page first, so the chat is not opened under it.
    private func go(_ session: String) {
        picked = nil
        open(session)
    }

    private func newChat(_ p: SecurityProject, _ device: String) async {
        starting = true
        defer { starting = false }
        refusal = nil
        // asked now: the hub would start the chat elsewhere, and it would not be this project's
        let devices = (try? await hub.client.devices()) ?? hub.devices
        guard p.device == "local" || devices.contains(where: { $0.id == p.device && $0.online }) else {
            refusal = "\(device) is offline. A chat of this project can start once it is back."
            return
        }
        if let s = await hub.create(CreateSessionInput(agent: StartMode.securityAgent, cwd: p.cwd, device: p.device)) { open(s) } else { refusal = hub.error }
    }
}

// MARK: - Shared pieces

/// "~/hunts/acme on arch-desktop (offline)"
struct ProjectPlace: View {
    let hub: HubModel
    let project: SecurityProject
    var body: some View {
        let device = hub.devices.first { $0.id == project.device }
        (Text(verbatim: project.cwd).font(.mono(12.5)) + Text(verbatim: " on \(device?.name ?? project.device)\(device?.online == false ? " (offline)" : "")").font(.sans(13)))
            .foregroundStyle(Tone.fg3).lineLimit(2).multilineTextAlignment(.leading)
    }
}

/// The web's line tabs: words with a count, the picked one underlined. Scrolls sideways when they do not fit.
struct LineTabs<T: Hashable>: View {
    let options: [(T, String, Int)]
    @Binding var selection: T
    let id: String

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                HStack(spacing: 22) {
                    ForEach(options, id: \.0) { value, label, count in
                        let on = value == selection
                        Button { selection = value } label: {
                            HStack(spacing: 5) {
                                Text(label).foregroundStyle(on ? Tone.fg : Tone.fg3)
                                if count > 0 { Text(verbatim: "\(count)").monospacedDigit().foregroundStyle(on ? Tone.fg3 : Tone.fg4) }
                            }
                            .font(.sans(14, .medium)).frame(minHeight: 44)
                            .overlay(alignment: .bottom) { Rectangle().fill(on ? Tone.fg : .clear).frame(height: 2) }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .accessibilityIdentifier("\(id)-\(label)")
                        .id(value)
                    }
                }
            }
            .scrollIndicators(.hidden)
            .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1).allowsHitTesting(false) }
            .onChange(of: selection, initial: true) { _, v in proxy.scrollTo(v, anchor: .center) }
        }
    }
}

/// The web's FilterLinks: plain words, the picked one in ink.
struct FilterWords<T: Hashable>: View {
    let options: [(T, String)]
    @Binding var selection: T
    let id: String
    var body: some View {
        HStack(spacing: 18) {
            ForEach(options, id: \.0) { value, label in
                let on = value == selection
                Button { selection = value } label: {
                    Text(label).font(.sans(13.5, on ? .semibold : .medium)).foregroundStyle(on ? Tone.fg : Tone.fg3).frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("\(id)-\(label.prefix { !$0.isNumber }.trimmingCharacters(in: .whitespaces))")
            }
        }
    }
}

struct SearchBox: View {
    let prompt: String
    @Binding var text: String
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Tone.fg3)
            TextField(prompt, text: $text).font(.sans(14)).autocorrectionDisabled().textInputAutocapitalization(.never)
        }
        .padding(.horizontal, 12).frame(minHeight: 44)
        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
    }
}

/// A list row over a hairline. The row's own 8 pt go outside, so its words line up with the page.
struct RuledRow<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View {
        content().padding(.vertical, 3).overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1).padding(.horizontal, 8) }
            .padding(.horizontal, -8)
    }
}

/// A heading with a count, a quiet action at its right, and the content under a hairline.
struct DeskSection<Content: View>: View {
    let title: String
    var count = 0
    var action: (String, () -> Void)?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text(verbatim: title).font(.sans(15, .semibold)).foregroundStyle(Tone.fg).accessibilityAddTraits(.isHeader)
                if count > 0 { Text(verbatim: "\(count)").font(.sans(14)).monospacedDigit().foregroundStyle(Tone.fg3) }
                Spacer(minLength: 8)
                if let action { Button(action.0, action: action.1).buttonStyle(CVButton(look: .quiet, height: 44)).padding(.trailing, -8) }
            }
            .frame(minHeight: 44)
            Rectangle().fill(Tone.rule).frame(height: 1)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

func plural(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }

func ago(_ ms: Int64) -> String { ms > 0 ? Ago.short(ms, now: Int64(Date().timeIntervalSince1970 * 1000)) : "" }
