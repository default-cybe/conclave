import ConclaveKit
import SwiftUI

/// The pages the sidebar opens besides chats.
enum SidePage: String { case inbox, devices, settings, search, memory, usage, tasks, workflows, agents, today, routines, providers, subscriptions, secrets, accounts, people, remote, reflect, meetings, friends, shares, map, files, canvas, maps, websearch, apps, calmail, meetingsettings, sitelogins, updates, gateway, backup, memberdefaults, assistant, goals, extensions, conversations, split, audit, limitfallback, refusalfallback, logs, security, bugs }

/// The iPad layout: sidebar, transcript and an inspector. On iPhone and in a narrow window it
/// collapses to a stack. Each window keeps its own selection.
struct MainSplitView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var selection: String?
    /// A page in the detail column instead of a chat; picking a chat closes it.
    @State private var page: SidePage?
    @State private var showInspector = false
    /// The Canvas file open in the detail column (Canvas page, or the sidebar in Canvas mode).
    @State private var canvasFile: CanvasWords.File?
    /// Collapsed (iPhone, a narrow window) the sidebar is not a List, so a pick pushes the chat through this.
    @State private var column = NavigationSplitViewColumn.sidebar
    /// The sidebar's mode: on iPad, Canvas mode with nothing picked shows the Canvas page, as the web does.
    @AppStorage("sideMode") private var sideMode = "chat"
    /// Return in All conversations' filter: the Search page starts with those words.
    @State private var searchSeed = ""
    /// ⌘\ shows or hides the sidebar on iPad.
    @State private var visibility = NavigationSplitViewVisibility.automatic
    @AppStorage("theme") private var theme = "system"
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    /// This window's banner route (DeviceNotices.route).
    @State private var routeId = UUID()

    /// `chat`: the one a new window opens on.
    init(chat: String? = nil) { _selection = State(initialValue: chat) }

    var body: some View {
        if let hub = model.hub {
            NavigationSplitView(columnVisibility: $visibility, preferredCompactColumn: $column) {
                SidebarView(hub: hub, selection: $selection, page: $page, canvasFile: $canvasFile)
            } detail: {
              HStack(spacing: 0) {
                Group {
                    if let page {
                        switch page {
                        case .inbox: InboxView(hub: hub, page: { self.page = $0 }) { open($0) }
                        case .devices: DevicesView(hub: hub) { open($0) }
                        case .settings: SettingsView(hub: hub) { self.page = $0 }
                        case .providers: ProvidersView(hub: hub) { self.page = .settings }
                        case .subscriptions: SubscriptionsView(hub: hub) { self.page = .settings }
                        case .meetings: MeetingsView(hub: hub) { open($0) }
                        case .friends: FriendsView(hub: hub, shares: { self.page = .shares }, remote: { self.page = .remote }) { open($0) }
                        case .shares: SharesView(hub: hub) { open($0) }
                        case .map: MapView(hub: hub) { open($0) }
                        case .maps: MapsSettingsView(hub: hub)
                        case .websearch: WebSearchSettingsView(hub: hub)
                        case .apps: ConnectedAppsView(hub: hub)
                        case .calmail: CalMailView(hub: hub)
                        case .meetingsettings: MeetingSettingsView(hub: hub)
                        case .sitelogins: SiteLoginsView(hub: hub)
                        case .updates: UpdatesView(hub: hub)
                        case .gateway: GatewayView(hub: hub)
                        case .backup: BackupView(hub: hub)
                        case .audit: AuditView(hub: hub)
                        case .limitfallback: LimitFallbackView(hub: hub)
                        case .refusalfallback: LimitFallbackView(hub: hub, refusal: true)
                        case .logs: LogsView(hub: hub)
                        case .memberdefaults: MemberDefaultsView(hub: hub)
                        case .files: FilesView(hub: hub)
                        case .canvas: CanvasView(hub: hub, open: $canvasFile, openSession: { open($0) })
                        case .reflect: ReflectView(hub: hub, back: { self.page = .settings }, open: { open($0) })
                        case .assistant: AssistantSettingsView(hub: hub) { self.page = .reflect }
                        case .remote: RemoteView(hub: hub) { self.page = .settings }
                        case .people: PeopleView(hub: hub) { self.page = .settings }
                        case .accounts: AccountsView(hub: hub) { self.page = .settings }
                        case .secrets: SecretsView(hub: hub, member: hub.me?.isMember ?? false) { self.page = .settings }
                        case .search: SearchView(hub: hub, seed: searchSeed, current: selection, page: { self.page = $0 }) { open($0) }
                        case .conversations: ConversationsView(hub: hub, open: { open($0) }) { searchSeed = $0; self.page = .search }
                        case .memory: MemoryView(hub: hub) { open($0) }
                        case .usage: UsageView(hub: hub) { open($0) }
                        case .tasks: TasksView(hub: hub) { open($0) }
                        case .workflows: WorkflowsView(hub: hub) { open($0) }
                        case .agents: AgentsView(hub: hub) { open($0) }
                        case .today: TodayView(hub: hub, page: { self.page = $0 }) { open($0) }
                        case .routines: RoutinesView(hub: hub) { open($0) }
                        case .goals: GoalsView(hub: hub)
                        case .extensions: ExtensionsView(hub: hub)
                        case .split: SplitPage(hub: hub) { open($0) }
                        case .security: SecurityDeskPage(hub: hub) { open($0) }
                        case .bugs: BugDashboardPage(hub: hub)
                        }
                    } else if let id = selection {
                        // a Security session with the mode on opens on its review desk, the chat a tab away
                        if let s = hub.session(id), StartMode.of(s) == .security, hub.me?.modeOn("security") != false {
                            ReviewSwitchView(hub: hub, chat: hub.chat(id), session: s, openSession: { open($0) }) {
                                ChatView(chat: hub.chat(id), hub: hub, title: Panel.title(s)) { selection = $0 }
                            }
                            .id(id)
                        } else {
                            ChatView(chat: hub.chat(id), hub: hub, title: hub.session(id).map(Panel.title) ?? "") { selection = $0 }
                                .id(id)
                        }
                    } else if sideMode == "canvas", hub.me?.modeOn("canvas") != false {
                        CanvasView(hub: hub, open: $canvasFile, openSession: { open($0) })
                    } else {
                        // web Home: the greeting and a box in the sidebar's mode
                        HomeStart(hub: hub, open: { open($0) }, inbox: { page = .inbox }, page: { page = $0 })
                    }
                }
                .frame(maxWidth: .infinity)
                // iPad: the inspector as the web's right column beside the chat. SwiftUI's .inspector
                // laid itself over a dimmed chat at this width, the chat's cards running under it
                if sizeClass != .compact, inspectorShown, let id = selection {
                    Rectangle().fill(Tone.rule).frame(width: 1).ignoresSafeArea(edges: .bottom)
                    InspectorView(sessionId: id, hub: hub) { page = $0 }.frame(width: 320)
                }
                // iPad: a Code session's Preview as the web's right column (PREVIEW_W 600, less beside a narrow chat)
                if sizeClass != .compact, page == nil, let id = selection, hub.chat(id).previewOpen {
                    let chat = hub.chat(id)
                    Rectangle().fill(Tone.rule).frame(width: 1).ignoresSafeArea(edges: .bottom)
                    AppPreviewSheet(chat: chat, close: { chat.previewOpen = false })
                        .frame(minWidth: 380, idealWidth: 600, maxWidth: 600)
                        .id("preview-" + id)
                }
              }
                .background(Tone.bg.ignoresSafeArea())
                .toolbar {
                    if page == nil, selection != nil {
                        Button {
                            showInspector.toggle()
                        } label: {
                            Label("Session details", systemImage: "sidebar.right")
                        }
                        .keyboardShortcut("i", modifiers: [.command, .option])
                        .accessibilityIdentifier("inspector-toggle")
                    }
                }
                // iPhone: a sheet, as .inspector gave it
                .sheet(isPresented: Binding(get: { sizeClass == .compact && inspectorShown }, set: { showInspector = $0 })) {
                    if let id = selection {
                        InspectorView(sessionId: id, hub: hub) { p in showInspector = false; page = p }.presentationDetents([.medium, .large])
                    }
                }
                // a model switch in a big chat: its price, Full history or Short handover, Ask once
                .sheet(item: Binding(get: { hub.switchStep }, set: { hub.switchStep = $0 })) { step in
                    SwitchChoiceSheet(hub: hub, step: step).presentationDetents([.medium, .large])
                }
            }
            #if DEBUG
            // CI screenshots open a chat with `-openChat <id>`, a page with `-openPage inbox|devices|settings`,
            // and the inspector with `-inspectorTab files|tasks`
            .onAppear {
                let d = UserDefaults.standard
                selection = selection ?? d.string(forKey: "openChat")
                page = page ?? d.string(forKey: "openPage").flatMap(SidePage.init)
                if d.string(forKey: "inspectorTab") != nil { showInspector = true }
                // `-emptyComposer`: shots that type into the box start it empty
                let args = ProcessInfo.processInfo.arguments
                if args.contains("-mockHub"), !args.contains("-emptyComposer"), let id = selection { MockHub.fillComposer(hub.chat(id)) }
                // `-lineComments`: two comments on s1's diff waiting in the tray
                if args.contains("-lineComments"), let id = selection, hub.chat(id).comments.isEmpty {
                    hub.chat(id).addComment(LineComment(path: "packages/web/src/auth/session.ts", line: 42, quote: "+  const ttl = 3600", text: "Read this from config, not a literal."))
                    hub.chat(id).addComment(LineComment(path: "packages/web/src/auth/session.ts", line: 40, removed: true, quote: "-  if (!token) return", text: "Keep this guard."))
                }
                // `-liveSpeed`: 168 characters a second into the open chat's estimate, "· 42 tok/s" on its live line
                if args.contains("-liveSpeed"), let id = selection {
                    let c = hub.chat(id)
                    Task { for _ in 0..<480 { c.feedSpeed(42); try? await Task.sleep(for: .milliseconds(250)) } }
                }
                // `-switchTo <ref>`: pick that model for the open chat, as the picker does (the price step)
                if let ref = d.string(forKey: "switchTo"), let id = selection {
                    Task { try? await Task.sleep(for: .seconds(2)); await hub.pickModel(id, ref) }
                }
            }
            #endif
            .background { keys }
            // chrome icons in fg-2 as the web's (no accent on the sidebar toggles); content sets signal where it means focus
            .tint(Tone.fg2)
            // the session menu's Side by side opens the page in this window
            .environment(\.showSplit) { page = .split }
            .onChange(of: selection, initial: true) { _, s in
                if s != nil { page = nil; column = .detail }
            }
            // a tapped banner opens its chat in the window in front, not the one that appeared last
            // and none in a window gone to the background or closed
            .onChange(of: phase, initial: true) { _, p in
                if p == .background { DeviceNotices.shared.unroute(routeId) }
                guard p == .active else { return }
                // a banner's Allow or Deny answers without opening the app (Android's notification actions);
                // one the hub did not take opens its chat instead
                DeviceNotices.shared.route(routeId, open: { open($0) }, resolve: { id, r in (try? await hub.client.resolveApproval(id, r)) != nil })
            }
            .onDisappear { DeviceNotices.shared.unroute(routeId) }
            .onChange(of: page, initial: true) { _, p in
                if p != nil { column = .detail }
                if p != .search { searchSeed = "" }
            }
            // back to the list: forget the pick, so tapping the same chat or page opens it again
            .onChange(of: column) { _, c in if c == .sidebar { selection = nil; page = nil } }
            .onChange(of: hub.sessions.map(\.id)) { _, ids in
                if let s = selection, !ids.contains(s) { selection = nil }
            }
        }
    }

    private var inspectorShown: Bool { showInspector && page == nil && selection != nil }

    /// Web ShortcutsSheet keys of the frame: ⌘\ sidebar, ⌘⇧\ session panel, ⌘. theme. ⌘. is the
    /// composer's Stop while a chat is open, so the theme key works on pages and Home only.
    private var keys: some View {
        Group {
            Button("Show or hide the sidebar") {
                visibility = visibility == .detailOnly ? .all : .detailOnly
            }
            .keyboardShortcut("\\", modifiers: .command)
            Button("Session panel") { if selection != nil, page == nil { showInspector.toggle() } }
                .keyboardShortcut("\\", modifiers: [.command, .shift])
            if selection == nil || (page != nil && page != .split) {
                Button("Toggle theme") { theme = scheme == .dark ? "light" : "dark" }
                    .keyboardShortcut(".", modifiers: .command)
            }
        }
        .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
    }

    private func open(_ id: String) {
        page = nil
        selection = id
    }
}
