import ConclaveKit
import Foundation
import Observation
import SwiftUI

/// One paired hub: its sessions, the live socket and the open chats (Android HubRepository, trimmed
/// to what reading needs). The socket runs while the app is on screen and tells the hub so (presence).
@MainActor @Observable
final class HubModel {
    let client: ConclaveClient
    /// Canvas's file list, one read shared by the Canvas page and the sidebar.
    let canvasInventory = CanvasInventory()
    /// The Security review rows, drafts and local notes of this hub and account only: a switch drops them.
    let review: ReviewStore
    let securityProjects: SecurityProjectStore
    private(set) var sessions: [Session] = []
    private(set) var connection: ConnectionState = .connecting
    private(set) var loaded = false
    private(set) var error: String?
    /// Sessions an open approval or question shows in: their row gets the waiting dot.
    private(set) var waiting: Set<String> = []
    /// What waits on you across sessions, for the Inbox.
    private(set) var approvals: [ApprovalRequest] = []
    private(set) var questions: [QuestionRequest] = []
    /// A stuck turn, two chats on one file (GET /api/alerts).
    private(set) var alerts: [AlertItem] = []
    /// Friends' requests, notes, shares and project invites, and import offers: the Inbox's rows and count (owner only).
    private(set) var friendRows: [FriendInboxRow] = []
    private(set) var offers: [ImportOffer] = []
    /// The sidebar's Inbox count, as the web's useInboxCount.
    var inboxCount: Int { InboxFilter.waiting(approvals: approvals.count, questions: questions.count, alerts: alerts.count, offers: offers.count, friends: friendRows) }
    /// Bumps per parent when a session under it changes (a subagent starts, runs, ends): that chat's Tasks pane reads again.
    private(set) var childTicks: [String: Int] = [:]
    /// Bumps per session on a workflow.* event of a run it started: that chat's runs read again.
    private(set) var runTicks: [String: Int] = [:]
    /// Bumps on a workflow.* event of a run not known yet: every open chat's runs read again.
    private(set) var unscopedRunTick = 0
    /// Bumps on a resync: the hub could not replay what was missed, so every open subagent and run list reads again.
    private(set) var syncTick = 0
    /// Bumps on device.updated and device.deleted: the Devices page reads again.
    private(set) var deviceTick = 0
    /// Bumps on every workflow.* event (run, phase, agent, log, progress): an open run reads again.
    private(set) var workflowTick = 0
    /// Bumped by memory.updated and memory.deleted: the Memory page reads again.
    private(set) var memoryTick = 0
    /// Bumped by task.created, task.updated and task.deleted: the notes strip reads the tasks again.
    private(set) var taskTick = 0
    /// Bumps on meeting.updated and meeting.prep: a meeting's prep reads its state again (not on each line heard).
    private(set) var meetingTick = 0
    /// A shared project the Friends page opens next (from a project group's Share with friends).
    var openSharedProject: String?
    /// The latest hubcopy.progress per session: the Move to hub and Move back sheets show it.
    private(set) var hubCopy: [String: HubCopyProgress] = [:]
    /// The hub's model list, read when a picker first opens.
    private(set) var models: [ModelGroup] = []
    /// A forced read failed: the list may hold routes that changed, so the next picker open reads again.
    private(set) var modelsStale = false
    /// GET /api/agents, read when a picker or the Agents page first needs it.
    private(set) var agents: [AgentDef] = []
    /// GET /api/devices, for the session menu's Run on.
    private(set) var devices: [Device] = []
    /// GET /api/projects: the sidebar groups by project across devices (Group by Project).
    private(set) var projects: [Project] = []
    /// Who signs in with this token (GET /api/me), the hub's ui.name and its info: the account row.
    private(set) var me: Me?
    private(set) var uiName: String?
    private(set) var info: HubInfo?
    /// Shared chats (web shared.tsx): invites to accept, chats someone else owns by id, and your seat in
    /// each, whose status is your own turn. `peopleTick` bumps when a chat's people change.
    private(set) var invites: [ChatInviteCard] = []
    private(set) var sharedCards: [String: ChatInviteCard] = [:]
    private(set) var seats: [String: Session] = [:]
    private(set) var peopleTick = 0

    private let transport: any LiveTransport
    private var chats: [String: ChatModel] = [:]
    /// Chats from least to most recently used: clean ones past LiveSync.keepClean are let go.
    @ObservationIgnored private var used: [String] = []
    private var live: Task<Void, Never>?
    /// The last hub seq applied: a socket after the background replays from it.
    @ObservationIgnored private var cursor = LiveCursor()
    /// The chats on screen in a window in front, by the view that shows each (ShowsLive).
    @ObservationIgnored private var shown: [UUID: String] = [:]
    private let subscription = LiveSubscription()
    @ObservationIgnored private var scopes = WorkflowScopes()
    /// loadAsks: bumped per call and per ask that arrives; a read that saw it change reads again.
    @ObservationIgnored private var asksEpoch = 0
    @ObservationIgnored private var asksReading = false

    /// Chat folders (Next look, owner only): read once /api/me opened Next, kept by chatfolders.updated.
    private(set) var folders: [ChatFolder] = []
    /// A folder name being asked for (new, rename, or new for a chat): FolderPromptHost shows it.
    var folderPrompt: FolderPrompt?

    init(client: ConclaveClient, transport: any LiveTransport) {
        self.client = client
        self.transport = transport
        review = ReviewStore(client: client)
        securityProjects = SecurityProjectStore(client: client, review: review)
        // another hub or account: Classic until its /api/me says otherwise
        NextLook.shared.reset(for: self)
    }

    func start() {
        guard live == nil else { return }
        live = Task { [weak self] in
            await self?.load()
            await self?.listen()
        }
    }

    func stop() {
        live?.cancel()
        live = nil
    }

    func load() async {
        do {
            // imported chats not continued yet sit archived in a group of their own; delegated work has
            // its own group too; other children load with their parent (Android HubRepository.refreshAll)
            async let imported = try? client.listSessions(archived: true, limit: 1000, tag: "imported")
            async let delegated = try? client.listSessions(archived: false, limit: 200, tag: "delegated")
            let top = try await client.topLevelSessions(archived: false)
            let extra = ((await imported) ?? []).filter(Imported.inImported) + ((await delegated) ?? [])
            var seen = Set<String>()
            sessions = (top + extra).filter { seen.insert($0.id).inserted }
            error = nil
        } catch {
            AppLogs.error("sessions.load", error)
            self.error = error.localizedDescription
        }
        loaded = true
        await loadAsks()
        await loadAccount()
        await loadShared()
        await loadInboxExtras()
    }

    /// Friends' rows and import offers; a member gets none.
    func loadInboxExtras() async {
        guard me?.isMember != true else { friendRows = []; offers = []; return }
        async let f = try? client.friends()
        async let s = try? client.receivedShares()
        async let p = try? client.sharedProjects()
        async let o = try? client.importOffers()
        let (fs, ss, ps, os) = await (f, s, p, o)
        friendRows = FriendInboxWords.rows(friends: fs ?? [], shares: ss ?? [], projects: ps ?? [])
        offers = os ?? []
    }

    /// Invites and chats someone else owns; each such chat joins the list by its own read, as the web's
    /// reloadSharedChats. A hub from before shared chats answers 404: none.
    func loadShared() async {
        async let i = try? client.chatInvites()
        async let s = try? client.sharedChats()
        let (inv, shared) = await (i, s)
        sharedCards = Dictionary((shared ?? []).map { ($0.chatId, $0) }, uniquingKeysWith: { a, _ in a })
        // one row per chat: the sidebar's lazy list traps on a repeated id (an invite twice, or one already joined)
        var seen = Set(sharedCards.keys)
        invites = (inv ?? []).filter { seen.insert($0.chatId).inserted }
        for c in shared ?? [] {
            guard let got = try? await client.session(c.chatId) else { continue }
            if let n = sessions.firstIndex(where: { $0.id == got.id }) { sessions[n] = got } else { sessions.append(got) }
        }
        peopleTick += 1
    }

    /// Someone else's chat you are in: its settings, rename and delete stay the owner's.
    func isGuest(_ id: String) -> Bool { sharedCards[id] != nil }

    /// Your seat in a shared chat, read once; the socket keeps its status after.
    func loadSeat(_ chatId: String, _ seatId: String) async {
        if let s = try? await client.session(seatId) { seats[chatId] = s }
    }

    /// Accept or Decline an invite; Accept puts the chat under Shared with you.
    func answerInvite(_ chatId: String, accept: Bool) async {
        do {
            if accept { try await client.acceptChatInvite(chatId) } else { try await client.declineChatInvite(chatId) }
            invites.removeAll { $0.chatId == chatId }
            if accept { await loadShared() }
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// A people change from here (invite, access, remove, leave): every header reads its list again.
    func peopleChanged(left chatId: String? = nil) async {
        if let chatId {
            sessions.removeAll { $0.id == chatId }
            sharedCards[chatId] = nil
        }
        await loadShared()
    }

    /// The person, the hub's ui.name and version, for the account row and its menu.
    func loadAccount() async {
        await readAccount()
        if let me, Me.nextAllowed(me) { await loadFolders() } else { folders = [] }
    }

    private func readAccount() async {
        // /api/me in its own Task, not an async let: once Me carried the Next prefs, finishing these
        // async lets aborted in swift_task_dealloc at launch (Xcode 16.4, iPad simulator, PR #578)
        let m = Task { try? await client.me() }
        async let u = try? client.uiName()
        async let i = try? client.info()
        async let a = try? client.agents()
        async let d = try? client.devices()
        async let p = try? client.projects()
        let (ui, info, agents, devices, projects) = await (u, i, a, d, p)
        let me = await m.value
        if let projects { self.projects = projects }
        if let agents { self.agents = agents }
        if let devices { self.devices = devices }
        if let me {
            self.me = me
            NextLook.shared.hydrate(me, from: self)
            await NextLook.shared.loadPack(client: client)
        }
        if let ui { uiName = ui }
        if let info { self.info = info }
    }

    // MARK: Next look: chat folders and the Assistant's one chat

    func loadFolders() async {
        guard Me.nextAllowed(me), let f = try? await client.chatFolders() else { return }
        folders = f
    }

    /// A folder change, saved, then the list read again. Nil when it worked, else the hub's words.
    @discardableResult func folderChange(_ work: () async throws -> Void) async -> String? {
        var said: String?
        do { try await work() } catch {
            said = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            self.error = said
        }
        await loadFolders()
        return said
    }

    /// A chat into a folder (nil: out of it). The row moves at once; a refusal puts it back.
    func file(_ sessionId: String, in folderId: String?) async {
        withAnimation(Motion.ease) { folders = ChatFolders.moved(folders, sessionId, to: folderId) }
        await folderChange { _ = try await client.fileChat(sessionId, folderId: folderId) }
    }

    /// A folder up or down the list.
    func moveFolder(_ id: String, by: Int) async {
        let ids = ChatFolders.shifted(folders.map(\.id), id, by: by)
        withAnimation(Motion.ease) { folders = ids.compactMap { i in folders.first { $0.id == i } } }
        await folderChange { _ = try await client.reorderChatFolders(ids) }
    }

    /// The one Assistant conversation (GET /api/assistant/home), made on first use; nil when the hub has none.
    private var assistantHomeId: String?
    func assistantHome() async -> String? {
        if let id = assistantHomeId, session(id) != nil { return id }
        guard let s = try? await client.assistantHome() else { return nil }
        if !sessions.contains(where: { $0.id == s.id }) { sessions.append(s) }
        assistantHomeId = s.id
        return s.id
    }

    /// Settings > Defaults changed the person's own defaults.
    func setMe(_ m: Me) { me = m }

    /// Side by side's sessions on screen now, then on the account; a refusal puts the old list back.
    func saveSplit(_ ids: [String]) async {
        let before = me?.preferences.splitView
        me?.preferences.splitView = ids.isEmpty ? nil : ids
        do {
            try await client.updateMe(["splitView": ids.isEmpty ? .null : .array(ids.map { .string($0) })])
        } catch {
            me?.preferences.splitView = before
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// The sessions Side by side shows (Split.shown).
    var split: [String] { Split.shown(me?.preferences.splitView, sessions) }

    func loadAsks() async {
        // one read at a time: a call or an ask while it reads makes it read again, so a late answer
        // never hides a newer ask (an answer and its socket echo both ask for a read)
        asksEpoch += 1
        guard !asksReading else { return }
        asksReading = true
        defer { asksReading = false }
        var read = -1
        while read != asksEpoch {
            read = asksEpoch
            let a = try? await client.approvals()
            let q = try? await client.questions()
            let al = try? await client.alerts()
            guard read == asksEpoch else { continue }
            // a read that failed keeps the last list: an empty Inbox would hide what still waits
            if let a { approvals = a }
            if let q { questions = q }
            if let al { alerts = al }
            waiting = Set(approvals.map { Asks.home($0) } + questions.map { Asks.home($0) })
        }
    }

    private func listen() async {
        await subscription.set(visibleIds)
        for await e in client.live(startSeq: cursor.seq, presence: true, transport: transport, subscription: subscription) {
            switch e {
            case .status(let s):
                if s != connection { ClientLogs.log(s == .closed ? "warn" : "info", "socket.\(s)") }
                connection = s
                // a reconnect, or back from the background: what came while the socket was down
                if s == .open, cursor.seq != nil { await refresh(.catchUp) }
            case .resync:
                await load()
                await refresh(.reload)
                syncTick += 1
            case .hello where cursor.seq == nil:
                // the first socket: an ask that came between the launch's read and this hello is in no replay
                await loadAsks()
            case .event(let env):
                apply(env.event)
                if env.type.hasPrefix("workflow.") {
                    if let s = scopes.session(env) { runTicks[s, default: 0] += 1 } else { unscopedRunTick += 1 }
                }
            case .rejected:
                ClientLogs.log("warn", "socket.rejected")
                connection = .closed
            case .hello, .notYourHub:
                // not your hub reaches AppModel through the identity guard
                break
            }
            cursor.note(e)
        }
    }

    /// The chats on screen read now (asks once for all of them); the others when they open next.
    private func refresh(_ need: ChatRefresh) async {
        let plan = LiveSync.plan(held: chats.keys, visible: Set(shown.values))
        for id in plan.later { chats[id]?.owe(need) }
        for id in plan.now {
            guard let c = chats[id] else { continue }
            if need == .reload { await c.reload(asks: (approvals, questions)) } else { await c.catchUp() }
        }
    }

    private var visibleIds: [String] { Set(shown.values).sorted() }

    /// A view showing chat `id` (nil: no longer) in a window in front: the socket asks for its live
    /// text, and its banners stay quiet. A chat that leaves the screen misses live text: it reads its
    /// tail again when it opens next.
    func show(_ view: UUID, _ id: String?) {
        let before = Set(shown.values)
        shown[view] = id
        let now = Set(shown.values)
        guard now != before else { return }
        for gone in before.subtracting(now) { chats[gone]?.owe(.catchUp) }
        // back on screen without opening again (its window came to the front): read what it missed,
        // once its live text is asked for, so nothing streams between the read and the subscribe
        let back = now.subtracting(before).compactMap { chats[$0] }.filter { $0.owed != nil }
        let ids = visibleIds
        Task {
            await subscription.set(ids)
            for c in back { await c.loadIfNeeded() }
        }
    }

    /// Runs a chat listed: their workflow events reach only that chat.
    func learn(_ runs: [WorkflowRun]) { scopes.learn(runs) }

    func apply(_ e: EngineEvent) {
        // a failed turn posts once, when the status turns to error, not on each later update
        let againError: Bool = if case .sessionUpdated(let s) = e { s.status == .error && session(s.id)?.status == .error } else { false }
        if !againError {
            DeviceNotices.shared.post(e, shown: Set(shown.values)) { [weak self] id in self?.session(id).map(Panel.title).flatMap { $0.isEmpty ? nil : $0 } ?? "Conclave" }
        }
        switch e {
        case .sessionCreated(let s), .sessionUpdated(let s):
            // a seat is your turn in someone else's chat: kept by the chat's id, out of the list
            if let chatId = SharedChats.seatChat(s) { seats[chatId] = s; break }
            if let i = sessions.firstIndex(where: { $0.id == s.id }) { sessions[i] = s } else if s.parentId == nil || Delegated.isDelegated(s) { sessions.append(s) }
            if let p = s.parentId { childTicks[p, default: 0] += 1 }
        case .sessionDeleted(let id):
            sessions.removeAll { $0.id == id }
        case .approvalRequested(let a):
            asksEpoch += 1
            waiting.insert(Asks.home(a))
            if !approvals.contains(where: { $0.id == a.id }) { approvals.append(a) }
        case .questionAsked(let q):
            asksEpoch += 1
            waiting.insert(Asks.home(q))
            if !questions.contains(where: { $0.id == q.id }) { questions.append(q) }
        case .other(let type) where type == "memory.updated" || type == "memory.deleted":
            memoryTick += 1
        case .other(let type) where type == "device.updated" || type == "device.deleted":
            deviceTick += 1
            Task { if let d = try? await client.devices() { devices = d } }
        case .other(let type) where type.hasPrefix("workflow."):
            workflowTick += 1
        case .other(let type) where type == "task.created" || type == "task.updated":
            taskTick += 1
        case .taskDeleted:
            taskTick += 1
        case .other(let type) where MeetingWords.touchesPrep(type):
            meetingTick += 1
        case .other(let type) where type == "chatfolders.updated":
            Task { await loadFolders() }
        // the owner's theme packs changed (r8 DESIGN 4.4): the active one again, if it is among them
        case .other(let type) where type == "themes.updated":
            Task { await NextLook.shared.loadPack(client: client, force: true) }
        case .hubCopyProgress(let p):
            hubCopy[p.sessionId] = p
        case .other(let type) where type == "alert.raised" || type == "alert.cleared":
            Task { alerts = (try? await client.alerts()) ?? alerts }
        case .other(let type) where type.hasPrefix("friend.") || type == "import.offer":
            Task { await loadInboxExtras() }
        case .approvalResolved, .questionAnswered:
            // the event names the one that asked, not where it showed: read the list again
            Task { await loadAsks() }
        default:
            break
        }
        if let id = e.chatKey { chats[id]?.apply(e) } else { for c in chats.values { c.apply(e) } }
    }

    /// Stop, Keep waiting or Dismiss; the alert leaves the Inbox.
    func act(_ a: AlertItem, _ action: AlertAction) async {
        do {
            try await client.actOnAlert(a.id, action)
            alerts.removeAll { $0.id == a.id }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func chat(_ id: String) -> ChatModel {
        if used.last != id { used.removeAll { $0 == id }; used.append(id) }
        if let c = chats[id] { return c }
        let c = ChatModel(sessionId: id, client: client)
        chats[id] = c
        // a chat never comes back for good: clean ones off screen are let go past a few
        let pinned = Set(shown.values).union(chats.filter { !$0.value.clean }.keys).union([id])
        for old in LiveSync.evict(used, pinned: pinned) {
            chats[old] = nil
            used.removeAll { $0 == old }
        }
        return c
    }

    func session(_ id: String) -> Session? { sessions.first { $0.id == id } }

    /// POST /api/sessions/:id/seen when an unread chat is open: its row loses the bold.
    func markSeen(_ id: String) async {
        guard let old = session(id), Panel.unread(old), let s = try? await client.markSeen(id) else { return }
        if let i = sessions.firstIndex(where: { $0.id == id }) { sessions[i] = s }
    }

    /// An answer from the Inbox; the list is read again once the hub took it.
    /// Whether it went through; false (the error said) when the request failed and the card stays.
    @discardableResult func answer(_ a: ApprovalRequest, _ r: ApprovalResponse) async -> Bool {
        var ok = true
        do { try await client.resolveApproval(a.id, r) } catch { self.error = error.localizedDescription; ok = false }
        await loadAsks()
        return ok
    }

    @discardableResult func answer(_ q: QuestionRequest, _ answers: [String: String]) async -> Bool {
        var ok = true
        do { try await client.answerQuestion(q.id, answers) } catch { self.error = error.localizedDescription; ok = false }
        await loadAsks()
        return ok
    }

    /// `force`: read again after a change to models, accounts or visibility; a failed read keeps the old list,
    /// marks it stale and returns false.
    @discardableResult func loadModels(force: Bool = false) async -> Bool {
        guard force || modelsStale || models.isEmpty else { return true }
        guard let m = try? await client.models() else {
            if force { modelsStale = true }
            return false
        }
        models = m
        modelsStale = false
        return true
    }

    /// `force`: read again (the Agents page's pull to refresh).
    func loadAgents(force: Bool = false) async {
        guard force || agents.isEmpty, let a = try? await client.agents() else { return }
        agents = a
    }

    /// Agent or device of a session (session menu). Nil when it worked; the hub's words when not
    /// (a device move with no folder found answers 409).
    func place(_ id: String, _ patch: SessionPlacePatch) async -> String? {
        do {
            apply(.sessionUpdated(try await client.updateSession(id, patch)))
            return nil
        } catch {
            return (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// A switch waiting on the owner's choice: the price step (SwitchChoiceSheet, docs/DESIGN.md 44).
    struct SwitchStep: Identifiable {
        let sessionId: String
        let model: String
        /// Nil: the price check failed, so the sheet offers Stay, Full history and Retry with the cost unknown.
        let estimate: SwitchEstimate?
        var id: String { sessionId + " " + model }
    }

    var switchStep: SwitchStep?

    /// A model picked for a session: a big chat shows the price first (estimate.confirm); anything
    /// else switches at once with the full history, as the web's SwitchModelList and Android pickModel.
    func pickModel(_ id: String, _ model: String) async {
        guard session(id)?.model != model else { return }
        do {
            let e = try await client.switchEstimate(id, model: model)
            if e.confirm {
                switchStep = SwitchStep(sessionId: id, model: model, estimate: e)
                return
            }
        } catch {
            switch SwitchWords.onEstimateError(error) {
            case .stop: return
            // an older hub has no estimate: switch as before
            case .switchFull: break
            case .ask:
                switchStep = SwitchStep(sessionId: id, model: model, estimate: nil)
                return
            }
        }
        await switchModel(id, model, brief: false)
    }

    /// Switch the model; `brief` is the short handover the owner picked.
    func switchModel(_ id: String, _ model: String, brief: Bool) async {
        switchStep = nil
        do {
            apply(.sessionUpdated(try await client.handoff(id, model: model, brief: brief)))
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// One second opinion from `model` instead of a switch: the current model and its cache stay.
    func askOnce(_ id: String, _ model: String) async {
        switchStep = nil
        do {
            try await client.secondOpinion(id, reviewer: model, includeTranscript: true)
            chat(id).notice = "Asked \(ModelRefs.displayName(model)) once."
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A model or effort pick is the chat's default from now on (PATCH, as Android).
    func update(_ id: String, _ patch: SessionPatch) async {
        do {
            apply(.sessionUpdated(try await client.updateSession(id, patch)))
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// A new conversation of `mode`; its id to open. Each window keeps its own selection. The hub
    /// fills in the model: the person's default, else the agent's, else the hub's (engine createSession).
    /// Chat: a plain chat. Assistant: the assistant agent on the hub. Code and Security: the coder or
    /// security agent where the newest session of that mode ran, as the web's project group + and
    /// sessionSetup on a phone (the last computer used, its folder unless it was a repo's worktree).
    /// `prompt`, `incognito` and `memory`: the start box's first message and privacy (web Greeting + IncognitoToggle).
    func newSession(_ mode: StartMode, prompt: String? = nil, incognito: Bool = false, memory: SessionModes.Memory = .save) async -> String? {
        var input: CreateSessionInput
        switch mode {
        case .chat: input = CreateSessionInput(mode: .chat, kind: .chat)
        case .assistant: input = CreateSessionInput(agent: StartMode.assistantAgent, device: "local")
        case .code, .security:
            let last = sessions.filter { StartMode.of($0) == mode && Panel.shown($0) }.max { $0.updatedAt < $1.updatedAt }
            let devices = (try? await client.devices()) ?? []
            let online = last.map { l in l.device == "local" || devices.contains { $0.id == l.device && $0.online } } ?? false
            let repo = last?.meta?["repo"] != nil
            let cwd = online && !repo && last?.cwd != "~" ? last?.cwd : nil
            input = CreateSessionInput(agent: mode == .security ? StartMode.securityAgent : StartMode.codeAgent,
                                       cwd: cwd?.isEmpty == false ? cwd : nil, device: online ? last?.device : "local")
        }
        input.prompt = prompt
        input.incognito = incognito ? true : nil
        if memory != .save { input.chat = SessionModes.memoryPatch(memory) }
        return await create(input)
    }

    /// POST /api/sessions; the new id, or nil with the hub's words in `error`.
    func create(_ input: CreateSessionInput) async -> String? {
        do {
            let s = try await client.createSession(input)
            if !sessions.contains(where: { $0.id == s.id }) { sessions.append(s) }
            error = nil
            return s.id
        } catch {
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            return nil
        }
    }
}

/// Tells the hub which chat a view shows while its window is in front (HubModel.show).
private struct ShowsLive: ViewModifier {
    let hub: HubModel
    let id: String?
    @Environment(\.scenePhase) private var phase
    @State private var view = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { hub.show(view, phase == .background ? nil : id) }
            .onChange(of: "\(id ?? "")|\(phase == .background)") { hub.show(view, phase == .background ? nil : id) }
            .onDisappear { hub.show(view, nil) }
    }
}

extension View {
    /// This view shows chat `id`: its live text comes, and no banner for it while its window is in front.
    func showsLive(_ hub: HubModel, _ id: String?) -> some View { modifier(ShowsLive(hub: hub, id: id)) }
}
