import ConclaveKit
import SwiftUI

/// The web sidebar (packages/web/src/components/Sidebar.tsx, SPEC 5.3) and Android's side panel:
/// the knot and the mode switch on top; Search, New chat, Inbox, Meetings and More; the chats grouped
/// under bold headings (Drawer.groups); the hub's account row at the foot. Ground --side, rows 32 pt
/// with radius 8, the open one on --side-active.
struct SidebarView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce
    let hub: HubModel
    @Binding var selection: String?
    @Binding var page: SidePage?
    @Binding var canvasFile: CanvasWords.File?
    /// Canvas mode's list: programs and workflows (web SideFiles), read when the mode opens.
    @State private var canvasFiles: [CanvasWords.File]?
    @AppStorage("drawerGroup") private var groupWire = GroupBy.project.rawValue
    /// Chat mode keeps its own choice, Time until changed (the web's chat list is by time).
    @AppStorage("drawerGroupChat") private var chatGroupWire = GroupBy.time.rawValue
    /// Sort order and Show filter, kept per mode the same way (Chat apart from the rest).
    @AppStorage("drawerSort") private var sortWire = SortBy.activity.rawValue
    @AppStorage("drawerSortChat") private var chatSortWire = SortBy.activity.rawValue
    @AppStorage("drawerShow") private var showWire = ShowFilter.all.rawValue
    @AppStorage("drawerShowChat") private var chatShowWire = ShowFilter.all.rawValue
    /// All conversations' Archived switch: the Archived row at the list's end turns it on.
    @AppStorage("listArchived") private var listArchived = false
    @AppStorage("sideMode") private var mode = "chat"
    @State private var query = ""
    @State private var searching = false
    @State private var creating = false
    /// Code and Security: the folder, computer and agent sheet before a new session (web NewSession).
    @State private var picking = false
    /// Where that sheet starts: the hub with no folder, or a project group's computer and folder.
    @State private var pickPlace: (device: String, cwd: String?) = ("local", nil)
    /// Folded groups as "mode:key" lines, kept per mode (web Sidebar.tsx collapsed groups).
    @AppStorage("sideFolded") private var foldedWire = ""
    @State private var sheets = SessionSheets()
    /// The New session sheet (web NewChatSheet): style, jurors, debaters, Loop, place, incognito.
    @State private var newChat: NewChat.Form?
    /// A project group's Share with friends (web ShareProject): the project's id and name.
    @State private var shareProject: SideProject?
    /// The Meetings row's hint (web useMeetingHint): the live and upcoming meetings, read while Meetings is on.
    @State private var meetingList: [Meeting] = []
    @State private var now = Date()
    @FocusState private var searchFocus: Bool

    private var m: Metrics { Metrics(sizeClass) }

    /// The modes this person has: Security and Canvas unless they turned them off (Settings, Modes on the web).
    private var modes: [StartMode] { StartMode.allCases.filter { $0 != .security || hub.me?.modeOn("security") != false } }
    private var canvasOn: Bool { hub.me?.modeOn("canvas") != false }
    /// Canvas is a mode of the switch (web START_MODES) but no StartMode: it starts no conversation,
    /// its list is files and its page is Canvas.
    private var inCanvas: Bool { mode == "canvas" && canvasOn }
    private var start: StartMode { StartMode(rawValue: mode).flatMap { modes.contains($0) ? $0 : nil } ?? .chat }

    var body: some View {
        // web lib/sidebar.ts sideGroups: a mode shows its own conversations grouped by the chosen key
        // (Android: Project, Device or Time in every mode), the Assistant its home then History
        // a chat someone else owns lists under Shared with you, not with your own (web ModeSessions)
        let shared = hub.sharedCards.isEmpty ? hub.sessions : hub.sessions.filter { hub.sharedCards[$0.id] == nil }
        // Next look: a chat in a folder shows under its folder, not in the list
        let next = NextLook.shared.on
        let filed = next ? ChatFolders.filed(hub.folders) : []
        let own = filed.isEmpty ? shared : shared.filter { !filed.contains($0.id) }
        let show = ShowFilter.from(showBinding.wrappedValue)
        let listed = Drawer.groups(
            own, mode: start, by: GroupBy.from(groupBinding.wrappedValue), sort: SortBy.from(sortBinding.wrappedValue),
            show: show, waiting: hub.waiting, projects: hub.projects, devices: hub.devices, query: query
        )
        // Delegated work shows in every mode, after the list (Android SidePanel, web Sidebar)
        let delegated = Drawer.delegated(own, waiting: hub.waiting, devices: hub.devices, query: query, show: show)
        let groups = listed + (delegated.map { [$0] } ?? [])
        VStack(spacing: 0) {
            header
            nav.padding(.horizontal, 8).padding(.top, 4)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 1) {
                    if !inCanvas && start != .assistant { groupByRow }
                    if inCanvas {
                        canvasList
                    } else if hub.loaded && groups.isEmpty {
                        Text(!query.isEmpty ? "Nothing matches \"\(query)\"." : show != .all ? show.emptyWords : start.emptyWords)
                            .font(.sans(m.compact ? 14 : 12.5))
                            .foregroundStyle(Tone.fg3)
                            .padding(.horizontal, 10).padding(.vertical, 8)
                    } else if !hub.loaded {
                        SkeletonRows(m: m)
                    }
                    if next && !inCanvas && start != .assistant {
                        NextFolders(hub: hub, selection: $selection, page: $page, m: m, query: query).padding(.bottom, 8)
                    }
                    ForEach(inCanvas ? [] : groups) { g in
                        groupHeader(g, first: g.id == groups.first?.id)
                        // a search opens folded groups, so a match is never hidden
                        ForEach(folded(g.key) && query.isEmpty ? [] : g.items) { item in
                            SideRow(item: item, on: page == nil && selection == item.id, m: m, topic: NextLook.shared.on ? hub.session(item.id)?.meta?["icon"]?.string : nil) {
                                withAnimation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce)) { selection = item.id }
                            }
                            // iPad: drag a row out to the screen's edge for a window on that chat
                            .modifier(DragOut(id: item.id))
                            .contextMenu {
                                if let s = hub.session(item.id) {
                                    SessionMenu(hub: hub, session: s, sheets: sheets) { id in
                                        if let id { selection = id } else if selection == item.id { selection = nil }
                                    }
                                }
                                if next { MoveToFolderMenu(hub: hub, sessionId: item.id) }
                            }
                        }
                    }
                    // chats someone else owns, and invites to accept (web SharedChatsGroup, Chat mode)
                    if start == .chat && !inCanvas && query.isEmpty { sharedGroup }
                    // web Sidebar: the link to every conversation, the archive and five groupings
                    if !inCanvas && hub.loaded {
                        Button { listArchived = false; page = .conversations } label: {
                            Text("All conversations").font(.sans(m.compact ? 14 : 12.5)).foregroundStyle(Tone.fg3)
                                .padding(.horizontal, 10).frame(height: m.compact ? 40 : 28).contentShape(Rectangle())
                        }
                        .buttonStyle(QuietPress(fill: Tone.sideHover))
                        .hoverEffect(.highlight)
                        .padding(.top, 8)
                        .accessibilityIdentifier("all-conversations")
                        // Android SessionsScreen: the archive ends the list
                        Button { listArchived = true; page = .conversations } label: {
                            Label("Archived", systemImage: "archivebox").font(.sans(m.compact ? 14 : 12.5)).foregroundStyle(Tone.fg3)
                                .padding(.horizontal, 10).frame(height: m.compact ? 40 : 28).contentShape(Rectangle())
                        }
                        .buttonStyle(QuietPress(fill: Tone.sideHover))
                        .hoverEffect(.highlight)
                        .accessibilityIdentifier("side-archived")
                    }
                }
                .padding(.horizontal, 8).padding(.top, 12).padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .refreshable {
                await hub.load()
                if inCanvas { canvasFiles = (try? await CanvasView.files(hub)) ?? canvasFiles }
            }
            .sessionActionSheets(hub: hub, sheets: sheets)
            ConnectionLine(state: hub.connection, error: hub.error) { Task { await hub.load() } }
            AccountRow(hub: hub, m: m, page: $page).padding(.horizontal, 8).padding(.top, 4).padding(.bottom, 8)
        }
        .background(Tone.side.ignoresSafeArea())
        .background { keys(groups.flatMap(\.items).map(\.id)) }
        .modifier(FolderPromptHost(hub: hub))
        // Adaptive accent follows the open mode (Next look)
        .onChange(of: mode, initial: true) { NextLook.shared.follow(mode: mode) }
        .task(id: meetingsOn) { await watchMeetings() }
        // the web's sidebar is 264 px; the system default (320) made it read wide on iPad
        .navigationSplitViewColumnWidth(min: 240, ideal: 272, max: 340)
        .toolbar(.hidden, for: .navigationBar)
        // Canvas mode reads its files when it opens and on pull; on iPad it opens the Canvas page too
        .task(id: inCanvas ? CanvasInventory.keys(CanvasWords.folderSessions(hub.sessions)) : []) {
            guard inCanvas else { return }
            if sizeClass != .compact, page == nil, selection == nil { page = .canvas }
            canvasFiles = (try? await CanvasView.files(hub)) ?? canvasFiles ?? []
        }
        .sheet(isPresented: Binding(get: { newChat != nil }, set: { if !$0 { newChat = nil } })) {
            if let f = newChat {
                NewChatSheet(hub: hub, form: f) { id in
                    selection = id
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                }
            }
        }
        #if DEBUG
        // CI screenshots: `-openNewChat <style>` opens the sheet in that style, `-incognito` with it on
        .task {
            guard let s = UserDefaults.standard.string(forKey: "openNewChat") else { return }
            try? await Task.sleep(for: .seconds(1))
            var f = NewChat.Form()
            f.mode = SessionMode(rawValue: s) ?? .agent
            if ProcessInfo.processInfo.arguments.contains("-incognito") { f.toggleIncognito() }
            newChat = f
        }
        #endif
        .sheet(item: $shareProject) { sp in
            ShareProjectSheet(hub: hub, localProjectId: sp.id, startName: sp.name) { id in
                hub.openSharedProject = id
                page = .friends
            }
        }
        .sheet(isPresented: $picking) {
            NewCodeSessionSheet(hub: hub, mode: start, device: pickPlace.device, cwd: pickPlace.cwd) { id in
                picking = false
                selection = id
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            KnotMark(size: 20, ground: Tone.side)
            Spacer(minLength: 0)
            ModeSwitch(mode: $mode, modes: modes, canvas: canvasOn) { v in
                // Next look: the Assistant is one chat, opened at once; its history stays in this list
                if v == "assistant", NextLook.shared.on { openAssistant() }
            }
        }
        .padding(.leading, 16).padding(.trailing, 8)
        .frame(height: 52)
    }

    @ViewBuilder private var nav: some View {
        VStack(spacing: 1) {
            if searching {
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(Tone.fg3)
                    TextField("Search chats", text: $query)
                        .font(.sans(m.row))
                        .foregroundStyle(Tone.fg)
                        .focused($searchFocus)
                        .submitLabel(.search)
                    Button("Done") { query = ""; searching = false }
                        .font(.sans(12.5)).foregroundStyle(Tone.fg3)
                }
                .padding(.horizontal, 10)
                .frame(height: m.compact ? 44 : 32)
                .panel(Tone.sideActive, radius: Radius.row)
                .transition(.opacity)
            } else {
                // web: Search opens the search page (titles and every message); filtering the list is ⌘F
                NavRow(icon: "magnifyingglass", label: "Search", m: m, hint: m.compact ? nil : "⌘K", on: page == .search) { page = .search }
                    .keyboardShortcut("k", modifiers: .command)
                    .accessibilityIdentifier("nav-search")
            }
            if inCanvas {
                // web: Canvas's New row is "All of Canvas", the list page with New and the run queue
                NavRow(icon: "square.grid.2x2", label: "All of Canvas", m: m, on: page == .canvas && canvasFile == nil) { canvasFile = nil; page = .canvas }
                    .accessibilityIdentifier("nav-new")
            } else {
                NavRow(icon: "square.and.pencil", label: creating ? "Starting…" : start.newWords, m: m) { newSession() }
                    .keyboardShortcut("n", modifiers: .command)
                    .disabled(creating)
                    .accessibilityIdentifier("nav-new")
            }
            NavRow(icon: "tray", label: "Inbox", m: m, count: hub.inboxCount, on: page == .inbox) { page = .inbox }
                .accessibilityIdentifier("nav-inbox")
            // web sidePages: Meetings when it is on, with a live dot or "in 42m" (useMeetingHint)
            if meetingsOn { meetingsRow }
            // web sidePages in Security mode: the Security desk across projects, and the Bug dashboard
            if start == .security, hub.me?.modeOn("security") != false {
                NavRow(icon: "checkmark.shield", label: "Security desk", m: m, on: page == .security) { page = .security }
                    .accessibilityIdentifier("nav-security")
                NavRow(icon: "ladybug", label: "Bug dashboard", m: m, on: page == .bugs) { page = .bugs }
                    .accessibilityIdentifier("nav-bugs")
            }
            // web MODE_PAGES: the Assistant's own rows, Today, Tasks, Goals and Routines
            if start == .assistant {
                NavRow(icon: "sun.max", label: "Today", m: m, on: page == .today) { page = .today }
                    .accessibilityIdentifier("nav-today")
                NavRow(icon: "checklist", label: "Tasks", m: m, on: page == .tasks) { page = .tasks }
                    .accessibilityIdentifier("nav-tasks")
                NavRow(icon: "target", label: "Goals", m: m, on: page == .goals) { page = .goals }
                    .accessibilityIdentifier("nav-goals")
                NavRow(icon: "clock.arrow.circlepath", label: "Routines", m: m, on: page == .routines) { page = .routines }
                    .accessibilityIdentifier("nav-routines")
            }
            // web MORE_PAGES, All conversations, then the Advanced fold (MORE_ADVANCED); the owner's pages left out for a member
            Menu {
                Section {
                    Button("Workflows", systemImage: "point.3.connected.trianglepath.dotted") { page = .workflows }
                    Button("Memory", systemImage: "brain") { page = .memory }
                    Button("Reflect", systemImage: "sparkles") { page = .reflect }
                    if owner { Button("Extensions", systemImage: "puzzlepiece.extension") { page = .extensions } }
                    Button("Usage", systemImage: "chart.bar") { page = .usage }
                    Button("Devices", systemImage: "desktopcomputer") { page = .devices }
                    if owner {
                        Button("Shares", systemImage: "square.and.arrow.up") { page = .shares }
                        // Shared projects are a section of Friends on the iPad
                        Button("Shared projects", systemImage: "folder.badge.person.crop") { page = .friends }
                    }
                }
                Section {
                    Button("All conversations", systemImage: "list.bullet") { page = .conversations }
                }
                Menu {
                    Button("Agents", systemImage: "person.2") { page = .agents }
                    Button("Map", systemImage: "map") { page = .map }
                    Button("Side by side", systemImage: "rectangle.split.3x1") { page = .split }
                } label: {
                    Label("Advanced", systemImage: "chevron.down")
                }
                // the iPad's own: what the web reaches by keys, Search or Settings
                Section {
                    Button("New session…", systemImage: "square.and.pencil") { openNewChat() }
                    Button("Filter this list", systemImage: "line.3.horizontal.decrease") { searching = true; searchFocus = true }
                    if start != .assistant {
                        Button("Tasks", systemImage: "checklist") { page = .tasks }
                        Button("Goals", systemImage: "target") { page = .goals }
                        Button("Routines", systemImage: "clock.arrow.circlepath") { page = .routines }
                    }
                    Button("Files", systemImage: "folder") { page = .files }
                    // also here for someone who turned Canvas mode off, as the web's More
                    Button("Canvas", systemImage: "point.topleft.down.to.point.bottomright.curvepath") { canvasFile = nil; page = .canvas }
                    if owner { Button("Friends", systemImage: "person.2.wave.2") { page = .friends } }
                    Button("Settings", systemImage: "gearshape") { page = .settings }
                }
            } label: {
                NavLabel(icon: "ellipsis", label: "More", m: m)
            }
            .buttonStyle(QuietPress(fill: Tone.sideHover))
            .hoverEffect(.highlight)
            .accessibilityIdentifier("nav-more")
        }
        .animation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce), value: searching)
    }

    private var owner: Bool { Me.isOwner(hub.me) }
    private var meetingsOn: Bool { hub.me?.modeOn("meetings") != false }

    private var meetingsRow: some View {
        let at = Int64(now.timeIntervalSince1970 * 1000)
        let hint = MeetingWords.sideHint(meetingList, now: at)
        let countdown = hint.next?.scheduledAt.map { MeetingWords.sideCountdown($0, now: at) }
        let words = hint.live.map { "Meetings, \($0.title) listening" } ?? hint.next.map { "Meetings, \($0.title) \(countdown ?? "")" } ?? "Meetings"
        return NavRow(icon: "person.3", label: "Meetings", m: m, note: countdown, live: hint.live != nil, on: page == .meetings) { page = .meetings }
            .accessibilityLabel(words)
            .accessibilityIdentifier("nav-meetings")
    }

    /// The Meetings row's list: read when Meetings is on, then each minute, which also moves "in 42m".
    /// shortcut: no meeting.updated listener here, so a new meeting shows within a minute; listen to the hub's events if that is too slow.
    private func watchMeetings() async {
        guard meetingsOn else { meetingList = []; return }
        while !Task.isCancelled {
            if let list = try? await hub.client.meetings() { meetingList = list }
            now = Date()
            try? await Task.sleep(for: .seconds(60))
        }
    }

    private func folded(_ key: String) -> Bool { foldedWire.split(separator: "\n").contains { $0 == "\(mode):\(key)" } }

    private func toggleFold(_ key: String) {
        let k = "\(mode):\(key)"
        var keys = foldedWire.split(separator: "\n").map(String.init)
        if let i = keys.firstIndex(of: k) { keys.remove(at: i) } else { keys.append(k) }
        withAnimation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce)) { foldedWire = keys.joined(separator: "\n") }
    }

    /// A group's heading: a tap folds it (a chevron says so), and a project or folder group in Code
    /// and Security has "+", a new session in that folder on that computer (web New session here).
    private func groupHeader(_ g: DrawerGroup, first: Bool) -> some View {
        let shut = folded(g.key)
        // sidebar.ts: by project, the folderless group is "No folder"
        let title = g.key == Drawer.chats && start.inFolders ? "No folder" : g.title
        let here = start.inFolders && (g.key.hasPrefix("p:") || g.key.hasPrefix("f:")) ? place(of: g) : nil
        return HStack(spacing: 4) {
            Button { toggleFold(g.key) } label: {
                HStack(spacing: 5) {
                    // Next look: dates, Pinned and Delegated as small uppercase labels; a project or device keeps its name (web side.css nx-gh-date)
                    if NextLook.shared.on, !["p:", "f:", "d:"].contains(where: { g.key.hasPrefix($0) }) {
                        Text(title.uppercased()).font(.sans(11, .semibold)).tracking(0.9).foregroundStyle(Tone.fg3).lineLimit(1)
                    } else {
                        Text(title).font(.sans(m.compact ? 14 : 12.5, .semibold)).foregroundStyle(Tone.fg).lineLimit(1)
                    }
                    Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Tone.fg4)
                        .rotationEffect(.degrees(shut ? -90 : 0))
                    if shut { Text("\(g.items.count)").font(.sans(11.5)).monospacedDigit().foregroundStyle(Tone.fg4) }
                    Spacer(minLength: 0)
                }
                .frame(height: m.compact ? 32 : 24, alignment: .bottom).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
            .contextMenu {
                if g.key.hasPrefix("p:"), Me.isOwner(hub.me) {
                    Button { shareProject = SideProject(id: String(g.key.dropFirst(2)), name: title) } label: { Label("Share with friends", systemImage: "person.2") }
                }
            }
            .accessibilityLabel("\(title), \(shut ? "folded, \(g.items.count)" : "open")")
            .accessibilityHint(shut ? "Shows the group" : "Folds the group")
            .accessibilityIdentifier("group-\(g.key)")
            if let here {
                Button {
                    pickPlace = here
                    picking = true
                } label: {
                    Image(systemName: "plus").font(.system(size: 11, weight: .semibold)).foregroundStyle(Tone.fg3)
                        .frame(width: m.compact ? 32 : 24, height: m.compact ? 32 : 24).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(fill: Tone.sideHover))
                .hoverEffect(.highlight)
                .accessibilityLabel("New session in \(title)")
                .accessibilityIdentifier("group-new-\(g.key)")
            }
        }
        .padding(.leading, 10).padding(.top, first ? 0 : 8).padding(.bottom, 2)
    }

    /// A project group's computer and folder: its newest session's computer, and the project's folder
    /// there when the project list has one, else that session's folder.
    private func place(of g: DrawerGroup) -> (device: String, cwd: String?)? {
        guard let s = g.items.first.flatMap({ hub.session($0.id) }) else { return nil }
        let id = g.key.hasPrefix("p:") ? String(g.key.dropFirst(2)) : nil
        let loc = hub.projects.first { $0.id == id }?.locations.first { $0.device == s.device }
        return (s.device, loc?.path ?? (s.cwd.isEmpty ? nil : s.cwd))
    }

    /// "Shared with you": a row per chat someone else owns ("Maya's chat, Participant"), then each
    /// invite with its line and Accept and Decline under it, so a long title never squeezes them.
    @ViewBuilder private var sharedGroup: some View {
        let cards = hub.sharedCards.values.filter { hub.session($0.chatId) != nil }.sorted { $0.title < $1.title }
        if !cards.isEmpty || !hub.invites.isEmpty {
            Text("Shared with you").font(.sans(m.compact ? 14 : 12.5, .semibold)).foregroundStyle(Tone.fg)
                .frame(height: m.compact ? 32 : 24, alignment: .bottom)
                .padding(.leading, 10).padding(.top, 8).padding(.bottom, 2)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("group-shared")
            ForEach(cards) { c in
                let on = page == nil && selection == c.chatId
                Button { selection = c.chatId; page = nil } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(hub.session(c.chatId).map { $0.title.isEmpty ? c.title : $0.title } ?? c.title).font(.sans(m.compact ? 16 : m.row)).foregroundStyle(on || m.compact ? Tone.fg : Tone.fg2).lineLimit(1)
                        Text(SharedChats.cardLine(c)).font(.sans(m.compact ? 13 : 12)).foregroundStyle(Tone.fg3).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 10).padding(.vertical, 5).frame(minHeight: m.compact ? 56 : 44).contentShape(Rectangle())
                }
                .buttonStyle(QuietPress(fill: Tone.sideHover, radius: m.compact ? 10 : Radius.row, selected: on, selectedFill: m.compact ? Tone.surface2 : Tone.sideActive))
                .hoverEffect(.highlight)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("side-shared-\(c.chatId)")
            }
            ForEach(hub.invites) { c in
                VStack(alignment: .leading, spacing: 6) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(c.title).font(.sans(m.compact ? 16 : m.row)).foregroundStyle(Tone.fg2).lineLimit(1)
                        Text(SharedChats.inviteLine(c)).font(.sans(m.compact ? 13 : 12)).foregroundStyle(Tone.fg3)
                    }
                    HStack(spacing: 6) {
                        Button("Accept") { Task { await hub.answerInvite(c.chatId, accept: true) } }
                            .buttonStyle(CVButton(look: .solid, height: m.compact ? 32 : 26, size: 12.5))
                        Button("Decline") { Task { await hub.answerInvite(c.chatId, accept: false) } }
                            .buttonStyle(CVButton(look: .quiet, height: m.compact ? 32 : 26, size: 12.5))
                    }
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("side-invite-\(c.chatId)")
            }
        }
    }

    /// The stored Group by, Sort and Show of the open mode.
    private var groupBinding: Binding<String> { start == .chat ? $chatGroupWire : $groupWire }
    private var sortBinding: Binding<String> { start == .chat ? $chatSortWire : $sortWire }
    private var showBinding: Binding<String> { start == .chat ? $chatShowWire : $showWire }

    /// "Sort and group" by the list heading (web Sidebar.tsx GroupByMenu, Android GroupByRow, plus the
    /// owner's sort and filter): Group by, Sort by and Show in one menu, never hidden in More. The
    /// right side says what is in force ("Time, newest"), and a filter other than All reads in signal.
    private var groupByRow: some View {
        let by = GroupBy.from(groupBinding.wrappedValue)
        let sort = SortBy.from(sortBinding.wrappedValue)
        let show = ShowFilter.from(showBinding.wrappedValue)
        let size: CGFloat = m.compact ? 13 : 12
        return Menu {
            Picker("Group by", selection: groupBinding) {
                ForEach(GroupBy.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
            }
            .pickerStyle(.menu)
            Picker("Sort by", selection: sortBinding) {
                ForEach(SortBy.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
            }
            .pickerStyle(.menu)
            Picker("Show", selection: showBinding) {
                ForEach(ShowFilter.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
            }
            .pickerStyle(.menu)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "arrow.up.arrow.down").font(.system(size: size - 1, weight: .medium))
                Text("Sort and group").font(.sans(size, .medium))
                Spacer(minLength: 4)
                // the sidebar is 240-340 pt wide: a filter in force takes the summary's place
                if show != .all {
                    Text(show.label).font(.sans(size, .medium)).foregroundStyle(Tone.signal).lineLimit(1)
                } else {
                    Text("\(by.label), \(sort.short)").font(.sans(size)).foregroundStyle(Tone.fg4).lineLimit(1)
                }
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(Tone.fg4)
            }
            .foregroundStyle(Tone.fg3)
            .padding(.horizontal, 10).frame(height: m.compact ? 36 : 28).contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(fill: Tone.sideHover))
        .hoverEffect(.highlight)
        .accessibilityLabel("Sort and group, by \(by.label), \(sort.label)\(show == .all ? "" : ", showing \(show.label)")")
        .accessibilityIdentifier("group-by")
        .padding(.bottom, 4)
    }

    /// Canvas mode's list (web features/canvas/files.tsx): programs by folder, workflows, recent runs;
    /// a tap opens the file in the detail column.
    @ViewBuilder private var canvasList: some View {
        if let files = canvasFiles {
            if files.isEmpty {
                Text("No programs or workflows yet.").font(.sans(m.compact ? 14 : 12.5)).foregroundStyle(Tone.fg3)
                    .padding(.horizontal, 10).padding(.vertical, 8)
            }
            ForEach(CanvasWords.groups(files), id: \.0) { group, rows in
                Text(group)
                    .font(.sans(m.compact ? 14 : 12.5, .semibold)).foregroundStyle(Tone.fg)
                    .frame(height: m.compact ? 32 : 24, alignment: .bottom)
                    .padding(.leading, 10).padding(.top, group == files.first?.group ? 0 : 8).padding(.bottom, 2)
                    .accessibilityAddTraits(.isHeader)
                ForEach(rows) { f in
                    let on = page == .canvas && canvasFile?.id == f.id
                    Button { canvasFile = f; page = .canvas } label: {
                        HStack(spacing: 8) {
                            Text(f.title).font(.sans(m.compact ? 16 : m.row)).foregroundStyle(on || m.compact ? Tone.fg : Tone.fg2).lineLimit(1)
                            Spacer(minLength: 0)
                            if f.live { Text("running").font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.signal) }
                            if f.failed { Text("failed").font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.fault) }
                        }
                        .padding(.horizontal, 10).frame(height: m.compact ? 44 : 32).contentShape(Rectangle())
                    }
                    .buttonStyle(QuietPress(fill: Tone.sideHover, radius: m.compact ? 10 : Radius.row, selected: on, selectedFill: m.compact ? Tone.surface2 : Tone.sideActive))
                    .hoverEffect(.highlight)
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("side-canvas-\(f.id)")
                }
            }
        } else {
            SkeletonRows(m: m)
        }
    }

    /// The one Assistant conversation (Next look), opened from the mode switch.
    private func openAssistant() {
        Task {
            guard let id = await hub.assistantHome() else { return }
            page = nil
            withAnimation(Motion.of(Motion.ease(Motion.dur2), reduce: reduce)) { selection = id }
        }
    }

    /// The New session sheet; a chat in Chat mode, else the Agent style.
    private func openNewChat() {
        var f = NewChat.Form()
        if start == .chat { f.mode = .chat }
        newChat = f
    }

    /// New in the open mode, with the person's defaults (HubModel.newSession); the haptic says it started.
    /// `mode` and `incognito`: ⌘⇧O and ⌘⇧N start a chat from any mode (web ShortcutsSheet).
    private func newSession(_ mode: StartMode? = nil, incognito: Bool = false) {
        let mode = mode ?? start
        guard !creating else { return }
        if mode.inFolders { pickPlace = ("local", nil); picking = true; return }
        creating = true
        Task {
            if let id = await hub.newSession(mode, incognito: incognito) {
                selection = id
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            } else {
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            }
            creating = false
        }
    }

    /// iPad keys beside the visible ones (⌘K, ⌘N): ⌘[ and ⌘] step through the list, ⌘, opens
    /// Settings, Esc closes the search or the open page (web ShortcutsSheet).
    private func keys(_ ids: [String]) -> some View {
        Group {
            Button("Previous chat") { step(ids, -1) }.keyboardShortcut("[", modifiers: .command)
            Button("Next chat") { step(ids, 1) }.keyboardShortcut("]", modifiers: .command)
            // IOS-NATIVE.md's keys: ⌘↑ and ⌘↓ step too
            Button("Previous chat ") { step(ids, -1) }.keyboardShortcut(.upArrow, modifiers: .command)
            Button("Next chat ") { step(ids, 1) }.keyboardShortcut(.downArrow, modifiers: .command)
            Button("Settings") { page = .settings }.keyboardShortcut(",", modifiers: .command)
            Button("New session") { openNewChat() }.keyboardShortcut("n", modifiers: [.command, .option])
            Button("New chat") { newSession(.chat) }.keyboardShortcut("o", modifiers: [.command, .shift])
            Button("New incognito chat") { newSession(.chat, incognito: true) }.keyboardShortcut("n", modifiers: [.command, .shift])
            Button("Filter") { searching = true; searchFocus = true }.keyboardShortcut("f", modifiers: .command)
            Button("Close") {
                if searching { query = ""; searching = false } else if page != nil { page = nil }
            }
            .keyboardShortcut(.escape, modifiers: [])
        }
        .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
    }

    private func step(_ ids: [String], _ by: Int) {
        guard !ids.isEmpty else { return }
        let i = selection.flatMap { ids.firstIndex(of: $0) }
        let next = i.map { min(max($0 + by, 0), ids.count - 1) } ?? (by > 0 ? 0 : ids.count - 1)
        page = nil
        selection = ids[next]
    }
}

/// The account row at the sidebar's foot and its menu (web components/AccountMenu.tsx): the person's
/// initial, their name, "Owner, <hub>" under it, the hub's state as a dot. The menu: the hub's
/// address, Settings, Devices, Appearance, the hub's and the app's versions, Get help, What's new, Sign out.
private struct AccountRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let hub: HubModel
    let m: Metrics
    @Binding var page: SidePage?
    @AppStorage("theme") private var theme = "system"
    @State private var confirmSignOut = false

    var body: some View {
        let a = AccountLabel.of(hub.me, uiName: hub.uiName, hubName: hub.info?.name ?? model.pairing?.hubName ?? "")
        let state = hub.connection == .open ? "online" : hub.connection == .closed ? "offline" : "reconnecting"
        Menu {
            Section(model.pairing?.addresses.first.map { $0.replacingOccurrences(of: #"^https?://"#, with: "", options: .regularExpression) } ?? a.name) {
                Button("Settings", systemImage: "gearshape") { page = .settings }
                Button("Usage", systemImage: "chart.bar") { page = .usage }
                Button("Devices", systemImage: "desktopcomputer") { page = .devices }
                Picker(selection: $theme) {
                    Text("System").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                } label: {
                    Label("Appearance", systemImage: "circle.lefthalf.filled")
                }
                .pickerStyle(.menu)
            }
            Section {
                Link(destination: URL(string: "https://conclave.dymnitguys.com/details.html")!) { Label("Get help", systemImage: "questionmark.circle") }
                Link(destination: URL(string: "https://github.com/default-cybe/conclave/releases")!) { Label("What's new", systemImage: "sparkles") }
                // the hub's logs are the owner's (web AccountMenu): Settings > Logs has Download logs
                if Me.isOwner(hub.me) {
                    Button { page = .logs } label: { Label("Report a problem", systemImage: "exclamationmark.bubble") }
                }
            }
            AccountsMenuSection()
            Section("Hub \(hub.info?.version ?? "…") · App \(AppLogs.version)") {
                Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { confirmSignOut = true }
            }
        } label: {
            HStack(spacing: 10) {
                Text(a.initial)
                    .font(.sans(m.compact ? 15.5 : 13.5, .semibold))
                    .foregroundStyle(Tone.fg2)
                    .frame(width: m.compact ? 34 : 30, height: m.compact ? 34 : 30)
                    .background(Tone.surface2, in: Circle())
                    .overlay(Circle().strokeBorder(Tone.rule))
                VStack(alignment: .leading, spacing: 1) {
                    Text(a.name).font(.sans(m.compact ? 15.5 : 13.5, .medium)).foregroundStyle(Tone.fg)
                    Text(a.sub).font(.sans(m.compact ? 13 : 12)).foregroundStyle(Tone.fg3)
                }
                Spacer(minLength: 0)
                Circle()
                    .fill(hub.connection == .open ? Tone.ok : hub.connection == .closed ? Tone.fault : Tone.warn)
                    .frame(width: 7, height: 7)
                    .frame(width: 20, height: 20)
            }
            .lineLimit(1)
            .padding(.horizontal, 8)
            .frame(height: m.compact ? 52 : 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(fill: Tone.sideHover, radius: m.compact ? 12 : 10))
        .hoverEffect(.highlight)
        .accessibilityLabel("Account: \(a.name), hub \(hub.info?.name ?? "") \(state)")
        .accessibilityIdentifier("account")
        .confirmationDialog("Sign out of \(hub.info?.name ?? model.pairing?.hubName ?? "this hub")?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) { Task { await model.signOut() } }
        } message: {
            Text("This iPad's token stops working on the hub. Pair again or sign in with your password to come back.")
        }
        .addAccountSheet()
    }
}

/// Grey bars where the list will be while it loads, as the web's skeleton rows.
private struct SkeletonRows: View {
    let m: Metrics
    @State private var dim = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RoundedRectangle(cornerRadius: 4).fill(Tone.hover).frame(width: 64, height: 10).padding(.bottom, 4)
            ForEach([0.82, 0.64, 0.9, 0.55, 0.72, 0.6], id: \.self) { w in
                GeometryReader { g in RoundedRectangle(cornerRadius: 4).fill(Tone.hover).frame(width: g.size.width * w, height: 10) }
                    .frame(height: m.compact ? 30 : 20)
            }
        }
        .padding(.horizontal, 10).padding(.top, 6)
        .opacity(dim ? 0.5 : 1)
        .animation(.easeInOut(duration: 0.9).repeatForever(), value: dim)
        .onAppear { dim = true }
        .accessibilityLabel("Loading")
    }
}

/// The web's compact mode switch (features/home/ModeSwitch.tsx): icon buttons on a hover tint, the open one raised.
private struct ModeSwitch: View {
    @Binding var mode: String
    let modes: [StartMode]
    /// Canvas last, as the web's START_MODES.
    let canvas: Bool
    /// A tap on a mode, even the open one (the Next look opens the Assistant's chat).
    var picked: (String) -> Void = { _ in }
    @Namespace private var ns
    @Environment(\.accessibilityReduceMotion) private var reduce
    private static let looks: [String: (String, String)] = [
        "chat": ("bubble.left", "Chat"), "assistant": ("calendar", "Assistant"),
        "code": ("chevron.left.forwardslash.chevron.right", "Code"), "security": ("checkmark.shield", "Security"),
        "canvas": ("point.topleft.down.to.point.bottomright.curvepath", "Canvas"),
    ]

    private var values: [String] { modes.map(\.rawValue) + (canvas ? ["canvas"] : []) }

    var body: some View {
        HStack(spacing: 2) {
            ForEach(values, id: \.self) { value in
                let (icon, label) = Self.looks[value] ?? ("circle", value)
                let on = value == mode || (value == "chat" && !values.contains(mode))
                // no withAnimation here: it animated the whole sidebar list swapping out; only the switch moves
                Button { mode = value; picked(value) } label: {
                    Image(systemName: icon)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(on ? Tone.fg : Tone.fg3)
                        .frame(width: 26, height: 26)
                        .background {
                            if on {
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(Tone.raise)
                                    .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Tone.rule))
                                    .matchedGeometryEffect(id: "on", in: ns)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .hoverEffect(.highlight)
                .help(label)
                .accessibilityLabel(label)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("mode-" + value)
            }
        }
        .padding(2)
        .background(Tone.hover.opacity(0.6), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .animation(Motion.of(.spring(response: 0.3, dampingFraction: 0.85), reduce: reduce), value: mode)
    }
}

private struct NavLabel: View {
    let icon: String
    let label: String
    let m: Metrics
    var hint: String?
    var count = 0
    /// Words at the right edge in fg-3, as the Meetings row's "in 42m".
    var note: String?
    /// A red dot at the right edge: a meeting is listening.
    var live = false

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: m.compact ? 14 : 13)).frame(width: 16)
            // phone: Android's PanelRow strong, 16 semibold in ink
            Text(label).font(.sans(m.compact ? 16 : m.row, m.compact ? .semibold : .regular)).lineLimit(1)
            Spacer(minLength: 0)
            if count > 0 {
                Text(count > 99 ? "99+" : "\(count)").font(.sans(12.5, .medium)).monospacedDigit().foregroundStyle(Tone.warn)
                    .accessibilityLabel("\(count) waiting on you")
            }
            if let hint { Text(hint).font(.sans(12)).foregroundStyle(Tone.fg4) }
            if live {
                Circle().fill(Tone.fault).frame(width: 7, height: 7).padding(.trailing, 4)
            } else if let note {
                Text(note).font(.sans(12.5)).monospacedDigit().foregroundStyle(Tone.fg3)
            }
        }
        .foregroundStyle(m.compact ? Tone.fg : Tone.fg2)
        .padding(.horizontal, 10)
        .frame(height: m.compact ? 44 : 32)
        .contentShape(Rectangle())
    }
}

private struct NavRow: View {
    let icon: String
    let label: String
    let m: Metrics
    var hint: String?
    var count = 0
    var note: String?
    var live = false
    /// Its page is open: the row sits on the active tint, as a picked chat's.
    var on = false
    let action: () -> Void

    var body: some View {
        Button(action: action) { NavLabel(icon: icon, label: label, m: m, hint: hint, count: count, note: note, live: live) }
            .buttonStyle(QuietPress(fill: Tone.sideHover))
            .hoverEffect(.highlight)
            .background(on ? Tone.sideActive : .clear, in: RoundedRectangle(cornerRadius: Radius.row, style: .continuous))
            .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A chat's row: its title, and "running" in signal or "waiting" in amber as words (SPEC 0.4 rule 2).
/// An imported chat adds its source and date; delegated work adds who and where, and its origin below.
struct SideRow: View {
    let item: Recent
    let on: Bool
    let m: Metrics
    /// Next look: the chat's topic icon name (session meta.icon, core session/topic-icons.ts); nil or unknown shows none.
    var topic: String? = nil
    let action: () -> Void

    /// The topic names as SF Symbols; a name missing here shows nothing.
    static let topicSymbols: [String: String] = [
        "code": "chevron.left.forwardslash.chevron.right", "terminal": "terminal", "bug": "ladybug", "shield": "shield",
        "file-text": "doc.text", "table": "tablecells", "image": "photo", "video": "video", "music": "music.note",
        "gift": "gift", "calendar": "calendar", "mail": "envelope", "money": "banknote", "home-server": "server.rack",
        "globe": "globe", "book": "book", "graduation": "graduationcap", "briefcase": "briefcase", "message": "message",
        "wrench": "wrench.adjustable", "chart": "chart.xyaxis.line", "map": "map", "cpu": "cpu", "sparkles": "sparkles",
    ]

    var body: some View {
        let next = NextLook.shared.on
        return Button(action: action) {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 8) {
                    if next, let symbol = topic.flatMap({ Self.topicSymbols[$0] }) {
                        Image(systemName: symbol).font(.system(size: m.compact ? 14 : 12)).foregroundStyle(Tone.fg3).frame(width: 16).accessibilityHidden(true)
                    }
                    // unread (finished since last opened) is semibold in ink; the Next look keeps read rows in fg2 at regular weight, even on a phone
                    Text(item.title)
                        .font(.sans(m.compact ? 16 : m.row, item.unread ? .semibold : .regular))
                        .foregroundStyle(on || item.unread || (m.compact && !next) ? Tone.fg : Tone.fg2)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if next, item.unread {
                        Circle().fill(Tone.signal).frame(width: 6, height: 6).accessibilityHidden(true)
                    }
                    if let note = item.note {
                        Text(note).font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.fg3).lineLimit(1).layoutPriority(-1)
                    }
                    if let s = state {
                        Text(s.0).font(.sans(m.compact ? 13 : 11.5)).monospacedDigit().foregroundStyle(s.1)
                    }
                }
                if let sub = item.sub {
                    Text(sub).font(.sans(m.compact ? 13 : 11.5)).foregroundStyle(Tone.fg4).lineLimit(1)
                }
            }
            .padding(.horizontal, 10)
            .frame(minHeight: m.compact ? 44 : 32)
            .padding(.vertical, item.sub == nil ? 0 : 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(QuietPress(fill: Tone.sideHover, radius: m.compact ? 10 : Radius.row, selected: on, selectedFill: m.compact ? Tone.surface2 : Tone.sideActive))
        .hoverEffect(.highlight)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityValue(item.unread ? "unread" : "")
    }

    /// The web SessionRow's state word and its tone.
    private var state: (String, Color)? {
        switch item.dot {
        case .approve: ("approve", Tone.warn)
        case .answer: ("answer", Tone.warn)
        case .waiting: ("waiting", Tone.warn)
        case .failed: ("failed", Tone.fault)
        case .running: ("running", Tone.signal)
        case .resumes(let at): (resumesWord(at), Tone.fg3)
        case .none: nil
        }
    }
}

/// "resumes 3:59 AM" today, "resumes Thu 3:59 AM" on another day.
func resumesWord(_ ms: Int64?) -> String {
    guard let ms else { return "waiting for reset" }
    let d = Date(timeIntervalSince1970: Double(ms) / 1000)
    let time = d.formatted(date: .omitted, time: .shortened)
    return "resumes " + (Calendar.current.isDateInToday(d) ? time : d.formatted(.dateTime.weekday(.abbreviated)) + " " + time)
}

/// Shown only while the socket is not open or a load failed; an error has Retry beside it.
private struct ConnectionLine: View {
    let state: ConnectionState
    let error: String?
    let retry: () -> Void

    var body: some View {
        if state != .open || error != nil {
            HStack(spacing: 8) {
                Text(error ?? (state == .connecting ? "Connecting" : "Offline, retrying"))
                    .font(.sans(12.5))
                    .foregroundStyle(error != nil ? Tone.fault : Tone.fg3)
                    .lineLimit(2)
                Spacer(minLength: 0)
                if error != nil { Button("Retry", action: retry).buttonStyle(CVButton(look: .quiet, height: 24, size: 12)) }
            }
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 6)
        }
    }
}

/// A project group the Share with friends sheet starts from.
struct SideProject: Identifiable {
    let id: String
    let name: String
}

/// iPad only: a row dragged to the screen's edge opens a window on that chat. A phone keeps the
/// long press for the session menu.
struct DragOut: ViewModifier {
    let id: String
    func body(content: Content) -> some View {
        if UIDevice.current.userInterfaceIdiom == .pad {
            content.onDrag { ChatWindow.provider(id) }
        } else {
            content
        }
    }
}
