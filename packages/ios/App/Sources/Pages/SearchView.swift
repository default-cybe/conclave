import ConclaveKit
import SwiftUI

/// Search, as the web's command palette (CommandPalette.tsx): Actions, Chats, Sessions, Pages, Agents,
/// Models and Memory as you type (">" only actions, "@" only chats and sessions, "#" only memory),
/// the commands used lately first. From three letters the hub's message search follows, a moment after
/// typing stops, each session's hits under its title with the matched words in fg. Switch model, agent
/// or style for the open conversation (`current`), Run a routine now and Run a workflow open a list of
/// their own in place of the commands; the back chevron returns to all commands.
struct SearchView: View {
    let hub: HubModel
    /// Words to start with (Return in All conversations' filter).
    var seed = ""
    /// The conversation open before Search: the switch commands act on it.
    var current: String? = nil
    var page: (SidePage) -> Void = { _ in }
    let open: (String) -> Void
    @State private var query = ""
    @State private var messages = MessageState.idle
    @State private var memory: [MemoryEntry] = []
    /// nil: all commands; else a sub list: model, agent, mode (style), routine, workflow.
    @State private var sub: String?
    @State private var routines: [Routine] = []
    @State private var workflows: [WorkflowSummary] = []
    /// A workflow picked under Run a workflow: its launch form, as the library's.
    @State private var launching: WorkflowSummary?
    /// "Started <routine>." or the hub's words, under the field.
    @State private var notice: String?
    @AppStorage("palette.recent") private var recentRaw = ""
    @AppStorage("theme") private var theme = "system"
    @FocusState private var focused: Bool
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.colorScheme) private var scheme

    private enum MessageState: Equatable {
        case idle, loading
        case done([SearchHit])
        case failed(String)
    }

    var body: some View {
        let m = Metrics(sizeClass)
        let parsed = Palette.parse(query.trimmingCharacters(in: .whitespacesAndNewlines))
        // the message search runs only without a limit and outside a sub list, as the web's
        let q = parsed.prefix == nil && sub == nil ? parsed.query : ""
        let groups = shownGroups
        Page(title: "Search") {
            field(m)
            if let notice { EmptyLine(text: notice) }
            if groups.isEmpty && q.isEmpty {
                EmptyLine(text: parsed.prefix == nil ? "Search chat titles and every message." : "Nothing matches.")
            }
            ForEach(groups.indices, id: \.self) { n in
                CardSection(title: groups[n].group.rawValue) {
                    ForEach(groups[n].items) { i in itemRow(i, m) }
                }
            }
            if !q.isEmpty {
                switch messages {
                case .idle:
                    if groups.isEmpty { EmptyLine(text: q.count < SearchWords.minMessageQuery ? "Type a few more letters to search messages." : "No matches for \"\(q)\".") }
                case .loading:
                    LoadingLine(text: "Searching messages")
                case .failed(let e):
                    ErrorBox(message: e) { Task { await run(q) } }
                case .done(let hits):
                    if hits.isEmpty {
                        if groups.isEmpty { EmptyLine(text: "No matches for \"\(q)\".") } else { EmptyLine(text: "No message matches \"\(q)\".") }
                    } else {
                        CardSection(title: "Messages") {
                            ForEach(SearchWords.groups(hits, titles: titleMap(hits))) { g in hitRow(g, m) }
                        }
                    }
                }
            }
        }
        // a moment after typing stops; a new letter cancels the wait
        .task(id: q) {
            guard q.count >= SearchWords.minMessageQuery else { messages = .idle; return }
            messages = .loading
            try? await Task.sleep(for: .milliseconds(350))
            if Task.isCancelled { return }
            await run(q)
        }
        // memory matches from two letters ("#" alone lists nothing until words follow)
        .task(id: sub == nil && (parsed.prefix == nil || parsed.prefix == "#") ? parsed.query : "") {
            let w = parsed.query
            guard sub == nil, w.count >= 2, parsed.prefix == nil || parsed.prefix == "#" else { memory = []; return }
            try? await Task.sleep(for: .milliseconds(250))
            if Task.isCancelled { return }
            memory = (try? await hub.client.searchMemory(w, limit: 10)) ?? memory
        }
        .task {
            await hub.loadAgents()
            await hub.loadModels()
        }
        // a sub list's rows, fetched when it opens
        .task(id: sub) {
            switch sub {
            case "routine": routines = (try? await hub.client.routines()) ?? []
            case "workflow": workflows = ((try? await hub.client.workflows()) ?? []).filter(\.runnable)
            default: break
            }
        }
        .sheet(item: $launching) { w in
            LaunchSheet(hub: hub, workflow: w) { _ in
                launching = nil
                page(.workflows)
            }
        }
        .task {
            if query.isEmpty { query = seed }
            // focus once the push has settled: set at once it can be dropped
            try? await Task.sleep(for: .milliseconds(150))
            focused = true
        }
    }

    private func field(_ m: Metrics) -> some View {
        HStack(spacing: 10) {
            if sub != nil {
                Button { leaveSub() } label: {
                    Image(systemName: "chevron.left").font(.system(size: 14, weight: .medium)).foregroundStyle(Tone.fg3)
                        .frame(width: 28, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to all commands")
                .keyboardShortcut(.escape, modifiers: [])
            } else {
                Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(Tone.fg3)
            }
            TextField(placeholder, text: $query)
                .font(.sans(m.compact ? 16 : 14))
                .foregroundStyle(Tone.fg)
                .focused($focused)
                .submitLabel(.search)
                // Return runs the first row, as Enter in the web's palette
                .onSubmit { if let first = shownGroups.first?.items.first { choose(first) } }
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .accessibilityIdentifier("search-field")
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 15)).foregroundStyle(Tone.fg4)
                        .frame(width: 28, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 12)
        .frame(height: m.compact ? 46 : 38)
        .panel(Tone.raise, radius: m.compact ? Radius.tile : Radius.r3, border: Tone.rule2)
    }

    private func itemRow(_ i: Palette.Item, _ m: Metrics) -> some View {
        Button { choose(i) } label: {
            HStack(spacing: 10) {
                Image(systemName: icon(i)).font(.system(size: 13)).foregroundStyle(Tone.fg3).frame(width: 18)
                Text(i.label).font(.sans(m.compact ? 15 : 14)).foregroundStyle(Tone.fg).lineLimit(1)
                Spacer(minLength: 8)
                if let d = i.detail { Text(d).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(1) }
            }
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityIdentifier("search-\(i.id)")
    }

    private func icon(_ i: Palette.Item) -> String {
        let kind = i.id.split(separator: ":").first.map(String.init) ?? i.id
        switch kind {
        case "c": return "bubble.left"
        case "s": return "chevron.left.forwardslash.chevron.right"
        case "go": return "arrow.right.square"
        case "agent": return "person.crop.circle"
        case "model": return "cpu"
        case "mem": return "brain"
        case "routine": return "clock"
        case "workflow": return "point.3.connected.trianglepath.dotted"
        case "style": return "slider.horizontal.3"
        default: return "command"
        }
    }

    // MARK: the palette

    private var recent: [String] { recentRaw.split(separator: "\n").map(String.init) }

    private var shownGroups: [(group: Palette.Group, items: [Palette.Item])] {
        Palette.shown(sub == nil ? paletteItems : subItems, query, recent: recent, sub: sub != nil)
    }

    private var placeholder: String {
        switch sub {
        case "model": "Pick a model"
        case "agent": "Pick an agent"
        case "mode": "Pick a style"
        case "routine": "Run a routine"
        case "workflow": "Run a workflow"
        default: "Search, or > actions, @ chats, # memory"
        }
    }

    private var currentSession: Session? { current.flatMap { hub.session($0) } }

    private func leaveSub() {
        sub = nil
        query = ""
    }

    /// A sub list's rows (web CommandPalette paletteMode): ids "to:<model>", "use:<agent>", "style-set:<mode>",
    /// "routine:<id>", "workflow:<id>", so a pick acts on the open conversation, not a new one.
    private var subItems: [Palette.Item] {
        let chat = currentSession?.isChat ?? true
        switch sub {
        case "model":
            return hub.models.filter(\.enabled).flatMap { g in
                // a chat runs on the hub: coding agents are for sessions, as in the composer's picker
                g.models.filter { !(chat && ModelRefs.isHarness($0.ref)) }.map { mi in
                    let name = ModelRefs.displayName(mi.ref)
                    return Palette.Item(id: "to:" + mi.ref, group: .models, label: name, detail: g.name, text: "\(name) \(mi.name) \(mi.ref) \(g.name)")
                }
            }
        case "agent":
            return hub.agents.filter { $0.primary != false }.map { a in
                Palette.Item(id: "use:" + a.name, group: .agents, label: a.name, detail: a.description.isEmpty ? nil : a.description, text: "\(a.name) \(a.description)")
            }
        case "mode":
            return SessionModes.styles.map { s in
                Palette.Item(id: "style-set:" + s.mode.rawValue, group: .style, label: s.label, detail: s.line, text: "\(s.label) \(s.line) style mode")
            }
        case "routine":
            return routines.map { r in Palette.Item(id: "routine:" + r.id, group: .runRoutine, label: r.name.isEmpty ? r.id : r.name, detail: r.agent.isEmpty ? nil : r.agent) }
        case "workflow":
            return workflows.map { w in
                Palette.Item(id: "workflow:" + w.id, group: .runWorkflow, label: w.name.isEmpty ? w.id : w.name, detail: w.description.isEmpty ? nil : w.description, text: "\(w.name) \(w.description)")
            }
        default:
            return []
        }
    }

    private var paletteItems: [Palette.Item] {
        var list: [Palette.Item] = [
            .init(id: "new:chat", group: .actions, label: "New chat", top: true),
            .init(id: "new:code", group: .actions, label: "New session", text: "New session code", top: true),
            .init(id: "new:assistant", group: .actions, label: "Message assistant", text: "Message assistant new"),
            .init(id: "theme", group: .actions, label: scheme == .dark ? "Switch to light theme" : "Switch to dark theme", top: true),
            .init(id: "go:inbox", group: .actions, label: "Open inbox", text: "Open inbox approvals", top: true),
            .init(id: "go:devices", group: .actions, label: "Pair a device", top: true),
            .init(id: "go:today", group: .actions, label: "Open Today, the day plan"),
            .init(id: "go:split", group: .actions, label: "Sessions side by side"),
        ]
        if hub.me?.modeOn("security") != false { list.append(.init(id: "new:security", group: .actions, label: "New hunt", text: "New hunt security")) }
        for s in Palette.styles {
            list.append(.init(id: "style:" + s.mode, group: .actions, label: "New \(s.label.lowercased()) session", text: "New \(s.label) session mode style"))
        }
        // extensions are the hub owner's (docs/design/ACCOUNTS.md 10)
        if hub.me?.isMember != true {
            for e in Palette.extensionActions { list.append(.init(id: "ext:" + e.tab, group: .actions, label: e.label, text: "\(e.label) extensions")) }
        }
        list.append(.init(id: "run", group: .actions, label: "Run a routine now"))
        list.append(.init(id: "workflow", group: .actions, label: "Run a workflow"))
        if let cur = currentSession {
            list.append(.init(id: "model", group: .actions, label: cur.isChat ? "Switch model for this chat" : "Switch model for this session", top: true))
            if !cur.isChat {
                list.append(.init(id: "agent", group: .actions, label: "Switch agent for this session"))
                // the composer calls it Style; "mode" still finds it
                list.append(.init(id: "mode", group: .actions, label: "Switch style for this session", text: "Switch style mode for this session"))
            }
        }
        let convos = hub.sessions.filter { !$0.archived && $0.incognito != true && $0.parentId == nil }.sorted { $0.updatedAt > $1.updatedAt }
        for (n, s) in convos.filter(\.isChat).enumerated() {
            list.append(.init(id: "c:" + s.id, group: .chats, label: Panel.title(s), detail: ModelRefs.displayName(s.model), text: "\(Panel.title(s)) chat \(ModelRefs.displayName(s.model))", top: n < 3))
        }
        for (n, s) in convos.filter({ !$0.isChat }).enumerated() {
            let place = s.cwd.isEmpty ? s.agent : FolderWords.baseName(s.cwd)
            list.append(.init(id: "s:" + s.id, group: .sessions, label: Panel.title(s), detail: place, text: "\(Panel.title(s)) \(s.agent) \(place) \(ModelRefs.displayName(s.model))", top: n < 6))
        }
        // a member's Search has no owner pages (web nav.ts OWNER_PAGES)
        for p in Palette.pages(member: hub.me?.isMember == true, meetings: hub.me?.modeOn("meetings") != false, security: hub.me?.modeOn("security") != false) where SidePage(rawValue: p.page) != nil {
            list.append(.init(id: "go:" + p.page, group: .pages, label: p.label, text: "\(p.label) page \(p.words)"))
        }
        for a in hub.agents where a.primary != false {
            list.append(.init(id: "agent:" + a.name, group: .agents, label: a.name, detail: a.description.isEmpty ? nil : a.description, text: "\(a.name) \(a.description)"))
        }
        for g in hub.models where g.enabled {
            for mi in g.models {
                let name = ModelRefs.displayName(mi.ref)
                let detail = ModelRefs.isHarness(mi.ref) ? "New session with it" : "New chat with it"
                list.append(.init(id: "model:" + mi.ref, group: .models, label: name, detail: detail, text: "\(name) \(mi.name) \(mi.ref) \(g.name)"))
            }
        }
        for e in memory { list.append(.init(id: "mem:" + e.id, group: .memory, label: e.content, detail: e.kind.rawValue, text: e.content)) }
        return list
    }

    private func choose(_ i: Palette.Item) {
        let parts = i.id.split(separator: ":", maxSplits: 1).map(String.init)
        let kind = parts[0], rest = parts.count > 1 ? parts[1] : ""
        // conversations are recent by their own time; commands, pages, agents and models are remembered
        if kind != "c" && kind != "s" && sub == nil { recentRaw = Palette.pushRecent(recent, i.id).joined(separator: "\n") }
        // a sub list opens in place of the commands
        if sub == nil, let list = Palette.subLists[i.id] {
            sub = list
            query = ""
            return
        }
        switch kind {
        case "c", "s": open(rest)
        case "go": if let p = SidePage(rawValue: rest) { page(p) }
        case "mem": page(.memory)
        case "style":
            if let mode = SessionMode(rawValue: rest) { start { await hub.create(CreateSessionInput(mode: mode)) } }
        case "theme": theme = scheme == .dark ? "light" : "dark"
        case "ext":
            // ExtensionsView opens on the tab it last showed
            UserDefaults.standard.set(rest, forKey: "extTab")
            page(.extensions)
        case "to":
            if let id = current { Task { await hub.pickModel(id, rest) }; open(id) }
        case "use":
            if let id = current {
                var p = SessionPatch()
                p.agent = rest
                let patch = p
                Task { await hub.update(id, patch) }
                open(id)
            }
        case "style-set":
            if let id = current, let mode = SessionMode(rawValue: rest) {
                Task { await hub.update(id, SessionModes.modePatch(mode, currentSession?.modeConfig)) }
                open(id)
            }
        case "routine":
            Task {
                do {
                    _ = try await hub.client.runRoutine(rest)
                    notice = "Started \(i.label)."
                } catch {
                    notice = error.localizedDescription
                }
            }
            leaveSub()
        case "workflow": if let w = workflows.first(where: { $0.id == rest }) { launching = w }
        case "new": start { await hub.newSession(StartMode(rawValue: rest) ?? .chat) }
        case "agent": start { await hub.create(CreateSessionInput(agent: rest)) }
        case "model":
            let input = ModelRefs.isHarness(rest) ? CreateSessionInput(agent: StartMode.codeAgent, model: rest, device: "local")
                : CreateSessionInput(model: rest, kind: .chat)
            start { await hub.create(input) }
        default: break
        }
    }

    private func start(_ make: @escaping () async -> String?) {
        Task { if let id = await make() { open(id) } }
    }

    /// A session's title, then up to three of its hits. The title opens the session; a hit opens it at
    /// that message (the chat pages back to it).
    private func hitRow(_ g: HitGroup, _ m: Metrics) -> some View {
        Button { open(g.sessionId) } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(g.title).font(.sans(m.compact ? 15 : 14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                ForEach(g.hits.prefix(3)) { h in
                    Button {
                        if !h.messageId.isEmpty { hub.chat(g.sessionId).focus = h.messageId }
                        open(g.sessionId)
                    } label: {
                        snippet(h.snippet).font(.sans(m.compact ? 13.5 : 12.5)).foregroundStyle(Tone.fg3).lineLimit(2)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the chat at this message")
                }
                if g.hits.count > 3 {
                    Text("\(g.hits.count - 3) more in this session").font(.sans(12)).foregroundStyle(Tone.fg4)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(QuietPress(radius: 0))
        .accessibilityIdentifier("search-hit-\(g.sessionId)")
    }

    private func snippet(_ raw: String) -> Text {
        SearchWords.snippet(raw).reduce(Text(verbatim: "")) { text, part in
            text + (part.match ? Text(verbatim: part.text).foregroundStyle(Tone.fg).fontWeight(.semibold) : Text(verbatim: part.text))
        }
    }

    private func titleMap(_ hits: [SearchHit]) -> [String: String] {
        var out: [String: String] = [:]
        for h in hits where h.title.isEmpty { if let s = hub.session(h.sessionId) { out[h.sessionId] = Panel.title(s) } }
        return out
    }

    private func run(_ q: String) async {
        messages = .loading
        do {
            let hits = try await hub.client.search(q)
            if !Task.isCancelled { messages = .done(hits) }
        } catch is CancellationError {
        } catch {
            if (error as? URLError)?.code == .cancelled || Task.isCancelled { return }
            messages = .failed(error.localizedDescription)
        }
    }
}
