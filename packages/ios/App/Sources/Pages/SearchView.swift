import ConclaveKit
import SwiftUI

/// Search, as the web's command palette (CommandPalette.tsx): Actions, Chats, Sessions, Pages, Agents,
/// Models and Memory as you type (">" only actions, "@" only chats and sessions, "#" only memory),
/// the commands used lately first. From three letters the hub's message search follows, a moment after
/// typing stops, each session's hits under its title with the matched words in fg.
struct SearchView: View {
    let hub: HubModel
    /// Words to start with (Return in All conversations' filter).
    var seed = ""
    var page: (SidePage) -> Void = { _ in }
    let open: (String) -> Void
    @State private var query = ""
    @State private var messages = MessageState.idle
    @State private var memory: [MemoryEntry] = []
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
        // the message search runs only without a limit, as the web's
        let q = parsed.prefix == nil ? parsed.query : ""
        let groups = Palette.shown(paletteItems, query, recent: recent)
        Page(title: "Search") {
            field(m)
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
        .task(id: parsed.prefix == nil || parsed.prefix == "#" ? parsed.query : "") {
            let w = parsed.query
            guard w.count >= 2, parsed.prefix == nil || parsed.prefix == "#" else { memory = []; return }
            try? await Task.sleep(for: .milliseconds(250))
            if Task.isCancelled { return }
            memory = (try? await hub.client.searchMemory(w, limit: 10)) ?? memory
        }
        .task {
            await hub.loadAgents()
            await hub.loadModels()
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
            Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(Tone.fg3)
            TextField("Search, or > actions, @ chats, # memory", text: $query)
                .font(.sans(m.compact ? 16 : 14))
                .foregroundStyle(Tone.fg)
                .focused($focused)
                .submitLabel(.search)
                // Return runs the first row, as Enter in the web's palette
                .onSubmit { if let first = Palette.shown(paletteItems, query, recent: recent).first?.items.first { choose(first) } }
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
        default: return "command"
        }
    }

    // MARK: the palette

    private var recent: [String] { recentRaw.split(separator: "\n").map(String.init) }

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
        let convos = hub.sessions.filter { !$0.archived && $0.incognito != true && $0.parentId == nil }.sorted { $0.updatedAt > $1.updatedAt }
        for (n, s) in convos.filter(\.isChat).enumerated() {
            list.append(.init(id: "c:" + s.id, group: .chats, label: Panel.title(s), detail: ModelRefs.displayName(s.model), text: "\(Panel.title(s)) chat \(ModelRefs.displayName(s.model))", top: n < 3))
        }
        for (n, s) in convos.filter({ !$0.isChat }).enumerated() {
            let place = s.cwd.isEmpty ? s.agent : FolderWords.baseName(s.cwd)
            list.append(.init(id: "s:" + s.id, group: .sessions, label: Panel.title(s), detail: place, text: "\(Panel.title(s)) \(s.agent) \(place) \(ModelRefs.displayName(s.model))", top: n < 6))
        }
        // a member's Search has no owner pages (web nav.ts OWNER_PAGES)
        for p in Palette.pages(member: hub.me?.isMember == true, meetings: hub.me?.modeOn("meetings") != false) where SidePage(rawValue: p.page) != nil {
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
        if kind != "c" && kind != "s" { recentRaw = Palette.pushRecent(recent, i.id).joined(separator: "\n") }
        switch kind {
        case "c", "s": open(rest)
        case "go": if let p = SidePage(rawValue: rest) { page(p) }
        case "mem": page(.memory)
        case "style":
            if let mode = SessionMode(rawValue: rest) { start { await hub.create(CreateSessionInput(mode: mode)) } }
        case "theme": theme = scheme == .dark ? "light" : "dark"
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
