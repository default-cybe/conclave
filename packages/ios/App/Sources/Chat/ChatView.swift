import ConclaveKit
import SwiftUI
import UIKit

/// The transcript and its composer. Opens at the newest message; scrolling to the top reads the page
/// before it and keeps the message you were on in place. Approvals and questions show at the end.
struct ChatView: View {
    let chat: ChatModel
    let hub: HubModel
    let title: String
    /// After the session menu's Fork (the new id) or Archive and Delete (nil). Nil: Archive and Delete go back.
    var opened: ((String?) -> Void)? = nil
    /// A Side by side column: its own bar with this Remove, in place of the navigation bar's items.
    var remove: (() -> Void)? = nil
    @State private var position = ScrollPosition(edge: .bottom)
    private static let endId = "transcript-end"
    /// Rename and Delete of the session menu, and why an action failed.
    @State private var sheets = SessionSheets()
    @State private var facts = false
    /// Edit asks first: the message and what follows it leave the chat.
    @State private var editing: Message?
    /// The media viewer, open on a picture with every picture of the chat to swipe through.
    @State private var media = MediaPresenter()
    /// The session's subagents and workflow runs: the fan-out cards and the running tasks line.
    @State private var children: [Session] = []
    @State private var runs: [WorkflowRun] = []
    /// The session's browser on the hub, for the live line (read once the session used the browser).
    @State private var browser: BrowserLive?
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.dismiss) private var dismiss
    /// Settings > Appearance > Text size: the conversation's text only.
    @AppStorage("textSize") private var textSize = "default"

    var body: some View {
        let t = chat.transcript
        let m = Metrics(sizeClass)
        let session = hub.session(chat.sessionId)
        // in someone else's chat your turns run on your seat: its status is your Send and Stop
        let busy = chat.busy(hub.isGuest(chat.sessionId) ? hub.seats[chat.sessionId] : session)
        let owner = hub.sharedCards[chat.sessionId]?.owner
        let ends = SessionActions.turnEnds(t.messages)
        let lastEnd = t.messages.last { ends.contains($0.id) }?.id
        let lastUser = SessionActions.lastUser(t.messages)?.id
        // Task and Delegate calls as cards, and the later news about them folded in (FanOut)
        let fan = fanContext(t, busy: busy)
        // a turn's work as rows and summary groups, by the message each stretch starts in
        let work = Work.layout(t.messages, hide: fan.index.folded)
        let usedBrowser = LiveBrowser.calls(t.messages, running: []).used
        ScrollView {
            LazyVStack(alignment: .leading, spacing: m.compact ? 20 : 24) {
              // each row centres itself: frames on the LazyVStack moved the stack, but its rows
              // still drew from x 0 (flush left on iPad, 32 pt gap on the right on iPhone)
              Group {
                if t.older {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .onAppear { Task { await older() } }
                }
                // a jury or debate run gathers at its first message (web MessageList units)
                ForEach(JuryGroup.units(t.messages, debateSession: session?.mode == .debate)) { u in
                    unitRow(u, t: t, session: session, busy: busy, work: work, fan: fan, owner: owner,
                            ends: ends, lastEnd: lastEnd, lastUser: lastUser)
                }
                // a sent message rises from the composer (the web's send motion), a fade with Reduce Motion
                if let o = chat.outgoing { OutgoingBubble(outgoing: o).transition(reduce ? .opacity : .move(edge: .bottom).combined(with: .opacity)) }
                ForEach(t.approvals) { a in
                    ApprovalCard(request: a, viewing: chat.sessionId, onAnswer: { await chat.answer(a, $0) }, keys: a.id == t.approvals.first?.id).rise()
                }
                ForEach(t.questions) { q in
                    QuestionCard(request: q, viewing: chat.sessionId) { await chat.answer(q, $0) }.rise(delay: 0.04)
                }
                // why the turn stopped, with its next step (web StopCardView)
                if let session, !busy, chat.loaded, let card = StopCard.of(session, t.messages, clock: Self.clock) {
                    StopCardView(card: card, hub: hub, chat: chat, session: session)
                }
                // what the session does now (Android SessionLiveLine); a chat has no tools, so it is for sessions
                if session.map({ !$0.isChat }) ?? false { LiveLine(session: session, transcript: t, speed: chat.speed).id("live-line") }
                // the end, a row to scroll to: the stack's spacing above it is the bottom margin
                Color.clear.frame(height: 0).id(Self.endId)
              }
              // a fixed column: a wide code line or table must not widen it past the margins.
              // Plain frames, not containerRelativeFrame: that collapsed the ScrollView to 0 pt
              // wide in the iPhone stack (blank transcript)
              // the web's column: 784 wide with 32 pt gutters, 16 on a phone
              .frame(maxWidth: 720, alignment: .leading)
              .padding(.horizontal, m.gutter)
              .frame(maxWidth: .infinity)
            }
            .scrollTargetLayout()
            .modifier(TypeSteps(steps: AppearanceWords.textSteps(textSize)))
            .padding(.top, 20)
            .animation(Motion.of(Motion.ease, reduce: reduce), value: chat.outgoing != nil)
        }
        // a diff's lines take comments into this chat's tray
        .environment(chat)
        .background(Tone.bg.ignoresSafeArea())
        // the account's notes under the title, in every chat (Android NotesStrip)
        // a column has its own bar instead (the notes would repeat in every column)
        .safeAreaInset(edge: .top, spacing: 0) {
            if let remove { columnBar(session, m, remove: remove) } else { NotesStrip(hub: hub).background(Tone.bg) }
        }
        .mediaViewer(media, client: chat.client)
        .onAppear { [chat] in
            // one ordered gallery of the chat's pictures and the files the viewer shows, with names and sizes
            media.gallery = {
                Gallery.items(chat.transcript.messages, toolResults: chat.transcript.toolResults) {
                    MediaBytes.fileURL(session: chat.sessionId, toolUseId: $0, image: $1)
                }.map(\.media)
            }
            media.info = { m in
                let file = { (id: String, image: Int?) in MediaBytes.fileURL(session: chat.sessionId, toolUseId: id, image: image) }
                let items = Gallery.items(chat.transcript.messages, toolResults: chat.transcript.toolResults, fileURL: file)
                // Jump to message: the message whose picture or file (or its tool's result) it is; the
                // chat.focus handler below brings it into view
                let source = chat.transcript.messages.first { msg in
                    Gallery.items([msg], toolResults: chat.transcript.toolResults, fileURL: file).contains { $0.media == m }
                }?.id
                return MediaInfo(size: items.first { $0.media == m }?.size, jump: source.map { id in { chat.focus = id } })
            }
        }
        .background { copyCodeKey }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        // the bottom anchor on size changes kept pulling a scrollTo(id:) back to the end; off for `-scrollTo`
        .defaultScrollAnchor(Self.pinned ? .bottom : nil, for: .sizeChanges)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                // the plan and the tasks running under this session, just above the box
                TodoStrip(todos: t.todos)
                RunningTasksLine(items: RunningTasks.items(children: children, runs: runs), hub: hub, open: fan.open)
                // a Code or Security session's Preview sits on the live line's row
                if let session, StartMode.of(session).inFolders {
                    HStack(spacing: 4) {
                        AppPreviewButton(chat: chat)
                        BrowserLiveLine(sessionId: chat.sessionId, transcript: t, client: chat.client, live: $browser)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    BrowserLiveLine(sessionId: chat.sessionId, transcript: t, client: chat.client, live: $browser)
                }
                // a repo session's push, pull request and clean up; nothing for any other session
                if let session, !session.isChat {
                    LocationBanner(hub: hub, session: session)
                    RepoBar(hub: hub, sessionId: chat.sessionId, title: session.title)
                }
                // Security mode: the lane and a live scope grant
                if let session, session.chat?.security == true { SecurityChips(hub: hub, session: session) }
                CommentTray(chat: chat, busy: busy)
                ComposerView(chat: chat, hub: hub, children: children, open: { opened?($0) })
            }
                .frame(maxWidth: 720)
                // the transcript's margins, so the composer lines up with the cards
                .padding(.horizontal, m.compact ? 12 : m.gutter)
                .frame(maxWidth: .infinity)
                .padding(.bottom, 8)
                .background(Tone.bg)
        }
        // Shift+Up in an empty box: Edit on your last message, with its confirm
        .onChange(of: chat.editLast) { _, _ in
            if let id = SessionActions.lastUser(chat.transcript.messages)?.id { editing = chat.transcript.messages.first { $0.id == id } }
        }
        // a sent message scrolls into view
        .onChange(of: chat.outgoing != nil) { _, now in if now { withAnimation { position.scrollTo(edge: .bottom) } } }
        // the Files pane's Jump to message, while this chat is open (web FilesTab revealInTranscript)
        .onChange(of: chat.focus) { _, id in
            guard let id, chat.loaded else { return }
            chat.focus = nil
            Task { await reveal(id, animated: true) }
        }
        .overlay {
            if !chat.loaded { ProgressView() } else if let e = chat.error, t.messages.isEmpty {
                ContentUnavailableView("Could not load this chat", systemImage: "exclamationmark.triangle", description: Text(e))
            } else if t.messages.isEmpty, !t.older, chat.outgoing == nil, remove == nil, !busy, !chat.draft.hasPrefix("/"), !stopShown(session, t) {
                // not under the slash menu or a stop card: the greeting sat on top of them
                // not while a first turn runs: its live line shows instead
                // a new chat opens on the greeting, as Android's ChatStart and the web's Home
                Greeting(hub: hub).allowsHitTesting(false)
            }
        }
        .navigationTitle(remove == nil ? title : "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Tone.bg, for: .navigationBar)
        // phone: Android's top bar, the menu icon that opens the drawer (the split view's list), no "‹ Back"
        .navigationBarBackButtonHidden(m.compact)
        .toolbar { if remove == nil { bar(session, m) } }
        .sessionActionSheets(hub: hub, sheets: sheets)
        .sheet(isPresented: $facts) { if let session { ConversationSheet(hub: hub, session: session) } }
        .confirmationDialog("Edit this message?", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }), titleVisibility: .visible, presenting: editing) { msg in
            Button("Edit") { Task { await chat.edit(msg, busy: chat.busy(hub.session(chat.sessionId))) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("It and everything after it leave the chat. Its words come back to the box.")
        }
        // opened, or a turn finished while open: it is seen (unread bold in the sidebar)
        .task(id: hub.session(chat.sessionId)?.meta?["doneAt"]?.number) { await hub.markSeen(chat.sessionId) }
        // a chat's people, and your seat when it is someone else's chat (web useSharedChat)
        .task(id: "\(chat.sessionId)|\(hub.peopleTick)") {
            guard session?.isChat == true, let rows = try? await chat.client.chatParticipants(chat.sessionId) else { return }
            chat.people = rows
            if let seat = SharedChats.mine(rows, meId: hub.me?.id)?.seatId { await hub.loadSeat(chat.sessionId, seat) }
        }
        .task(id: "\(chat.sessionId)|\(usedBrowser)") {
            await BrowserLiveLine.poll(chat.client, chat.sessionId, used: usedBrowser, into: $browser)
        }
        // subagents read again when one of this chat's starts, works or ends
        .task(id: "\(chat.sessionId)|\(hub.childTicks[chat.sessionId] ?? 0)|\(hub.syncTick)") {
            if let c = try? await chat.client.children(chat.sessionId) { children = c }
        }
        // runs read again on events of this chat's runs, or of a run not known yet
        .task(id: "\(chat.sessionId)|\(hub.runTicks[chat.sessionId] ?? 0)|\(hub.unscopedRunTick)|\(hub.syncTick)") {
            if let r = try? await chat.client.workflowRuns(sessionId: chat.sessionId, limit: 20) { runs = r; hub.learn(r) }
        }
        .showsLive(hub, chat.sessionId)
        .task {
            await chat.loadIfNeeded()
            // a search hit: page back to its message, then bring it into view
            if let id = chat.focus {
                chat.focus = nil
                await reveal(id, animated: false)
            } else if Self.pinned {
                // the first bottom offset uses the lazy rows' estimates, and the strips over the box
                // (tasks, comments) arrive later: it ran past the end and left blank space above the
                // box (a blank screen on iPhone). Settle once on the real end.
                // an id, not the bottom edge: the position already equals .bottom, so that is not applied
                try? await Task.sleep(for: .milliseconds(700))
                position.scrollTo(id: Self.endId, anchor: .bottom)
            }
            #if DEBUG
            // CI screenshots: `-openFacts` opens the conversation sheet
            if ProcessInfo.processInfo.arguments.contains("-openFacts") { facts = true }
            // CI screenshots: the session menu's Send to friend and Move to hub sheets (a long menu scrolls them out of reach)
            if let s = hub.session(chat.sessionId) {
                if ProcessInfo.processInfo.arguments.contains("-openSend") { sheets.sending = s }
                if ProcessInfo.processInfo.arguments.contains("-openHubCopy") { sheets.hubCopy = HubCopyAsk(session: s, back: false) }
            }
            // CI screenshots: `-scrollTop` reads the chat from its first message
            // the first row's id, twice like -scrollTo: edge .top landed on the lazy stack's estimate (findingcard showed the end)
            if ProcessInfo.processInfo.arguments.contains("-scrollTop"), let first = JuryGroup.units(chat.transcript.messages, debateSession: false).first?.id {
                try? await Task.sleep(for: .seconds(1))
                position.scrollTo(id: first, anchor: .top)
                try? await Task.sleep(for: .milliseconds(600))
                position.scrollTo(id: first, anchor: .topLeading)
            }
            // `-scrollTo <id>`: a message's end (m2: its code block, table and quote) above the composer.
            // ScrollPosition finds only the scroll target layout's rows, so a message id, not a table's
            if let id = Self.scrollTarget {
                try? await Task.sleep(for: .seconds(1))
                position.scrollTo(id: id, anchor: .bottom)
                // again once the rows on the way are measured: the first lands on the lazy stack's
                // estimate (the answer shot showed m2's top, not its table). A different anchor value
                // with the same bottom edge: an equal ScrollPosition is not applied again
                try? await Task.sleep(for: .milliseconds(600))
                position.scrollTo(id: id, anchor: .bottomLeading)
            }
            #endif
        }
    }

    @ToolbarContentBuilder
    private func bar(_ session: Session?, _ m: Metrics) -> some ToolbarContent {
        if m.compact {
            ToolbarItem(placement: .topBarLeading) {
                Button { dismiss() } label: {
                    Image(systemName: "line.3.horizontal").font(.system(size: 18)).foregroundStyle(Tone.fg)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityLabel("Open the chat list")
            }
        }
        ToolbarItem(placement: .principal) { titleStack(session, m) }
        // the chat's people, opening the list (web PeopleControl); only once someone else is in it
        if let session, chat.shared {
            ToolbarItem(placement: .topBarTrailing) { people(session) }
        }
        if let session {
            ToolbarItem(placement: .topBarTrailing) { menu(session, m) }
        }
    }

    /// A Side by side column's bar: Remove, the title (facts on a tap), people and the session menu.
    private func columnBar(_ session: Session?, _ m: Metrics, remove: @escaping () -> Void) -> some View {
        HStack(spacing: 4) {
            Button(action: remove) {
                Image(systemName: "xmark").font(.system(size: 13, weight: .medium)).foregroundStyle(Tone.fg2)
                    .frame(width: 36, height: 36).contentShape(Rectangle())
            }
            .accessibilityLabel("Remove \(title) from Side by side")
            .accessibilityIdentifier("split-remove-\(chat.sessionId)")
            titleStack(session, m).frame(maxWidth: .infinity)
            if let session, chat.shared { people(session) }
            if let session { menu(session, m) }
        }
        .padding(.horizontal, 8)
        .frame(minHeight: 44)
        .background(Tone.bg)
        .overlay(alignment: .bottom) { Rectangle().fill(Tone.rule).frame(height: 1) }
    }

    @ViewBuilder
    private func titleStack(_ session: Session?, _ m: Metrics) -> some View {
        // a tap on the title opens the conversation's facts (Android ConversationSheet)
        VStack(spacing: 0) {
            Button { facts = session != nil } label: {
                Text(title).font(.sans(m.compact ? 17 : 14, .semibold)).foregroundStyle(Tone.fg).lineLimit(1)
            }
            .buttonStyle(.plain).accessibilityHint("Shows the model, tokens and cost").accessibilityIdentifier("chat-title")
            // web IncognitoMark: for as long as the conversation lasts
            if session?.isIncognito == true {
                Label("Incognito", systemImage: "eyeglasses").font(.sans(11.5, .medium)).foregroundStyle(Tone.fg2)
                    .accessibilityLabel("Incognito: this conversation is not kept")
                    .accessibilityIdentifier("chat-incognito")
            }
            // delegated work names its caller, "from Capstone chat", a tap opens it (web delegated.tsx FromLink)
            if let session, Delegated.underParent(session), let pid = session.parentId, let words = Delegated.from(hub.session(pid)), let opened {
                Button(words) { opened(pid) }.buttonStyle(.plain).font(.sans(11.5)).foregroundStyle(Tone.fg3).lineLimit(1)
                    .accessibilityIdentifier("chat-from")
            }
        }
    }

    private func people(_ session: Session) -> some View {
        PeopleControl(chat: chat, hub: hub, session: session) { sheets.askLeave(session, then: opened ?? { _ in dismiss() }) }
    }

    private func menu(_ session: Session, _ m: Metrics) -> some View {
        Menu {
            SessionMenu(hub: hub, session: session, sheets: sheets, opened: opened ?? { _ in dismiss() })
        } label: {
            Image(systemName: "ellipsis").font(.system(size: m.compact ? 18 : 15)).foregroundStyle(Tone.fg)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("Session actions")
        .accessibilityIdentifier("session-menu")
    }

    /// A stop card (usage limit and the like) is in the transcript, so the chat is not empty.
    private func stopShown(_ session: Session?, _ t: Transcript) -> Bool {
        guard let session else { return false }
        return StopCard.of(session, t.messages, clock: Self.clock) != nil
    }

    /// One transcript unit: a jury or debate run, a second opinion, the compaction line, or a message.
    @ViewBuilder
    private func unitRow(_ u: JuryGroup.Unit, t: Transcript, session: Session?, busy: Bool, work: [String: [Work.Piece]], fan: FanContext,
                         owner: String?, ends: Set<String>, lastEnd: String?, lastUser: String?) -> some View {
        let msg = u.message
        if let g = u.group {
            if g.debate {
                DebateGroupView(group: g, session: session, running: busy)
            } else {
                JuryGroupView(group: g, session: session, running: busy, chat: chat)
            }
        } else if msg.kind == .aside {
            // Continue with and Dismiss only while it is the chat's last word (web `pending`)
            AsideView(message: msg, session: session, pending: !busy && t.messages.last?.id == msg.id, hub: hub)
        } else if msg.kind == .summary {
            Text("Earlier messages were compacted into a summary.")
                .font(.sans(12.5)).foregroundStyle(Tone.fg3).frame(maxWidth: .infinity)
        } else {
            MessageView(message: msg, pieces: work[msg.id] ?? [], transcript: t, client: chat.client, fan: fan,
                        sender: SharedChats.senderName(msg, meId: hub.me?.id, owner: owner),
                        actions: actions(msg, ends: ends, lastEnd: lastEnd, lastUser: lastUser, busy: busy), cwd: session?.cwd)
        }
    }

    private func fanContext(_ t: Transcript, busy: Bool) -> FanContext {
        var f = FanContext()
        f.index = FanOut.index(t.messages)
        f.children = Dictionary(children.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        f.parentLive = busy
        f.runs = runs
        if let opened { f.open = { opened($0) } }
        f.show = { id in withAnimation { position.scrollTo(id: id, anchor: .center) } }
        return f
    }

    private static func clock(_ ms: Int64) -> String {
        Date(timeIntervalSince1970: TimeInterval(ms) / 1000).formatted(date: .omitted, time: .shortened)
    }

    #if DEBUG
    private static var scrollTarget: String? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-scrollTo"), i + 1 < args.count else { return nil }
        return args[i + 1]
    }
    private static var pinned: Bool { scrollTarget == nil && !ProcessInfo.processInfo.arguments.contains("-scrollTop") }
    #else
    private static let pinned = true
    #endif

    /// Copy, Edit, Retry and Fork for one message. Retry re-runs the last turn only, and not while it runs.
    private func actions(_ msg: Message, ends: Set<String>, lastEnd: String?, lastUser: String?, busy: Bool) -> MessageActions {
        var a = MessageActions()
        func retry(_ user: Message) -> () -> Void {
            return { [chat] in _ = Task { await chat.retry(user, busy: false) } }
        }
        if SessionActions.isOwn(msg) {
            a.edit = { editing = msg }
            if !busy, msg.id == lastUser { a.retry = retry(msg) }
        } else if msg.kind == .notice, let opened {
            a.open = { opened($0) }
        } else if msg.role == .assistant, msg.kind == .normal {
            a.row = ends.contains(msg.id) && !(busy && msg.id == lastEnd)
            a.turnText = { [chat] in SessionActions.turnText(chat.transcript.messages, end: msg) }
            if !busy, msg.id == lastEnd, let user = SessionActions.asker(chat.transcript.messages, before: msg.seq), user.id == lastUser { a.retry = retry(user) }
            a.fork = { [chat, hub, sheets, opened] in
                _ = Task { if let id = await sheets.fork(chat.sessionId, hub: hub, fromSeq: msg.seq) { opened?(id) } }
            }
            // a second opinion on this reply from another model (web TurnActions Ask another model)
            a.groups = ModelPicks.groups(hub.models)
            a.askAnother = { [chat] model in
                _ = Task {
                    do {
                        try await chat.client.secondOpinion(chat.sessionId, reviewer: model, messageId: msg.id)
                        chat.notice = "Asked \(ModelRefs.displayName(model)) for a second opinion."
                    } catch { chat.sendError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
                }
            }
        }
        return a
    }

    /// ⌘⇧C copies the newest reply's last code block (web ChatView keys).
    private var copyCodeKey: some View {
        Button("Copy last code block") { [chat] in
            if let code = SessionActions.lastCode(chat.transcript.messages) {
                copy(code)
                chat.notice = "Copied the last code block."
            } else {
                chat.notice = "No code block to copy yet."
            }
        }
        .keyboardShortcut("c", modifiers: [.command, .shift])
        .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
    }

    /// Pages back to message `id`, then scrolls to the row that draws it: a tool file's message draws
    /// nothing, so its call's work group or card (Work.anchor). Says so when it is not found.
    private func reveal(_ id: String, animated: Bool) async {
        let held = await chat.loadUntil(id)
        let msgs = chat.transcript.messages
        guard held, let row = Work.anchor(id, messages: msgs, layout: Work.layout(msgs, hide: FanOut.index(msgs).folded)) else {
            chat.notice = "Could not find that message in this chat."
            return
        }
        try? await Task.sleep(for: .milliseconds(300))
        if animated { withAnimation { position.scrollTo(id: row, anchor: .center) } } else { position.scrollTo(id: row, anchor: .center) }
    }

    private func older() async {
        let anchor = chat.transcript.messages.first?.id
        if await chat.loadOlder(), let anchor { position.scrollTo(id: anchor, anchor: .top) }
    }
}

/// What a message offers on long-press and under a finished turn (ChatView.actions).
struct MessageActions {
    /// Copy (and Retry) under this reply: it ends a turn that is done.
    var row = false
    /// The turn's words, for the row's Copy.
    var turnText: () -> String = { "" }
    var retry: (() -> Void)?
    var edit: (() -> Void)?
    var fork: (() -> Void)?
    /// Ask another model: the picked model gives a second opinion on this reply.
    var askAnother: ((String) -> Void)?
    var groups: [ModelPicks.Group] = []
    /// A background task's session, from its report row.
    var open: ((String) -> Void)?
}

@MainActor private func copy(_ text: String) {
    UIPasteboard.general.string = text
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
}

private struct MessageView: View {
    let message: Message
    /// Work.layout's rows for an assistant message: blocks, and groups of two or more steps.
    let pieces: [Work.Piece]
    let transcript: Transcript
    let client: ConclaveClient
    let fan: FanContext
    /// Another person's name over their message in a shared chat; nil for your own.
    var sender: String?
    var actions = MessageActions()
    /// The session's folder: file tools read relative to it.
    var cwd: String?
    /// Settings > Appearance: the tools' pictures in the transcript (shared pictures always show).
    @AppStorage(ToolPictures.settingKey) private var toolPictures = true
    /// Settings > Appearance: the finished reply's exact tok/s on its row.
    @AppStorage(Speed.settingKey) private var showSpeed = true
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        if message.kind == .notice {
            if FindingCardView.isFinding(message), let meta = message.meta {
                FindingCardView(meta: meta)
            } else if let n = fan.index.notices[message.id] {
                // its card draws it; prose came between them: a small line where it arrived
                if !n.hide { updated(n) }
            } else if let r = AgentResults.forNotice(transcript.messages, message) {
                AgentResultRow(result: r, open: actions.open)
            } else {
                Text(message.content.plainText).font(.sans(12.5)).foregroundStyle(Tone.fg3).frame(maxWidth: .infinity)
            }
        } else if message.role == .user {
            let text = message.content.compactMap { b -> String? in if case .text(let s) = b, !b.isReminder { s } else { nil } }.joined(separator: "\n")
            let images = message.content.compactMap { b -> MediaBlock? in if case .image(let m) = b { m } else { nil } }
            let docs = message.content.compactMap { b -> MediaBlock? in if case .document(let m) = b { m } else { nil } }
            if !text.isEmpty || !images.isEmpty || !docs.isEmpty {
                VStack(alignment: .trailing, spacing: 8) {
                    // web PersonLine: who wrote it, over another person's words
                    if let sender {
                        HStack(spacing: 6) {
                            PersonInitial(name: sender, size: 16)
                            Text(sender).font(.sans(12, .medium)).foregroundStyle(Tone.fg2)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    ForEach(Array(images.enumerated()), id: \.offset) { PictureView(media: $0.element, client: client) }
                    ForEach(Array(docs.enumerated()), id: \.offset) { DocumentCard(media: $0.element, client: client) }
                    if !text.isEmpty { UserBubble(text: text) }
                }
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 60)
                .contextMenu {
                    if !text.isEmpty { Button("Copy", systemImage: "doc.on.doc") { copy(text) } }
                    if let edit = actions.edit { Button("Edit", systemImage: "pencil", action: edit) }
                    if let retry = actions.retry { Button("Retry", systemImage: "arrow.clockwise", action: retry) }
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(pieces.enumerated()), id: \.offset) { _, p in
                    switch p {
                    case .block(let b): block(b)
                    case .group(let steps): group(steps)
                    case .fanout(let calls): FanOutCard(calls: calls, transcript: transcript, fan: fan)
                    }
                }
                if actions.row {
                    sources
                    turnRow
                }
            }
            .contextMenu {
                let text = SessionActions.copyText(message)
                if !text.isEmpty { Button("Copy", systemImage: "doc.on.doc") { copy(text) } }
                askAnother
                if let fork = actions.fork { Button("Fork", systemImage: "arrow.triangle.branch", action: fork) }
                if let retry = actions.retry { Button("Retry", systemImage: "arrow.clockwise", action: retry) }
            }
        }
    }

    /// "Ask another model": its models by group; a pick asks for a second opinion on this reply.
    @ViewBuilder private var askAnother: some View {
        if let ask = actions.askAnother, !actions.groups.isEmpty {
            Menu {
                Section("A second opinion on this reply from") {
                    ForEach(actions.groups, id: \.key) { g in
                        Menu(g.name) {
                            ForEach(g.rows, id: \.ref) { r in Button(r.label) { ask(r.ref) }.disabled(r.model.unavailable != nil) }
                        }
                    }
                }
            } label: { Label("Ask another model", systemImage: "person.2") }
        }
    }

    /// `thumbs` false inside a work group: the group draws one picture row for all its calls.
    @ViewBuilder private func block(_ b: ContentBlock, thumbs: Bool = true) -> some View {
        switch b {
        case .text(let s) where !b.isReminder: MarkdownView(s, scrollId: message.id)
        case .thinking(let th): thought(th)
        case .redactedThinking: Text("The provider hid this reasoning.").font(.sans(13)).foregroundStyle(Tone.fg3)
        // a maps call is its line and card, not a fold (web MapsLine)
        case .toolUse(let u) where Maps.isTool(u.name):
            MapsLine(use: u, result: transcript.toolResults[u.id], running: transcript.runningTools.contains(u.id), client: client)
        // a watch call is its line and card (web WatchLine)
        case .toolUse(let u) where WatchCards.isTool(u.name):
            WatchLine(use: u, result: transcript.toolResults[u.id], transcript: transcript, busy: fan.parentLive, client: client)
        // memory calls are their own line: what it found, saved or retired (web Reply.tsx)
        case .toolUse(let u) where MemoryRows.isTool(u.name):
            if let row = MemoryRows.row(u, transcript.toolResults[u.id], live: transcript.runningTools.contains(u.id) || fan.parentLive, messages: transcript.messages, results: transcript.toolResults) {
                MemoryLine(row: row, client: client)
            }
        // a Workflow call follows its run (web WorkflowRow)
        case .toolUse(let u) where u.name == "Workflow":
            WorkflowLine(use: u, result: transcript.toolResults[u.id], runs: fan.runs, since: transcript.toolStarted[u.id])
        case .toolUse(let u) where u.name == "GenerateImage":
            GeneratedLine(use: u, result: transcript.toolResults[u.id], running: transcript.runningTools.contains(u.id), session: message.sessionId, client: client, grid: thumbs)
        case .toolUse(let u):
            ToolFold(use: u, result: transcript.toolResults[u.id], running: transcript.runningTools.contains(u.id), progress: transcript.toolOutput[u.id] ?? transcript.toolProgress[u.id],
                     since: transcript.toolStarted[u.id], waiting: transcript.approvals.contains { $0.toolUseId == u.id }, client: client, cwd: cwd)
            if thumbs {
                pictures([u])
                fileCards([u])
            }
        case .image(let m): PictureView(media: m, client: client)
        case .document(let m): DocumentCard(media: m, client: client)
        default: EmptyView()
        }
    }

    /// The calls' pictures as one row of thumbnails, outside the fold (web ToolImages).
    private func pictures(_ calls: [ToolUseBlock]) -> some View {
        let session = message.sessionId
        // a picture GenerateImage made in this reply is in its grid: sharing it adds no thumbnail
        let made = GeneratedImages.madeInReply(transcript.messages, message: message, transcript.toolResults)
        let row = ToolPictures.row(calls, results: transcript.toolResults, tools: toolPictures, made: made) {
            MediaBytes.fileURL(session: session, toolUseId: $0, image: nil)
        }
        return ToolThumbRow(thumbs: row, client: client)
    }

    /// The files the calls handed over as cards, outside the fold (Android FileCardsView, web FileCards); a picture is a thumbnail.
    private func fileCards(_ calls: [ToolUseBlock]) -> some View {
        ForEach(ToolPictures.cards(calls, results: transcript.toolResults), id: \.self) { id in
            if let f = SharedFile(transcript.toolResults[id]) {
                FileCard(name: f.name, title: f.title, mediaType: f.mediaType, size: f.size,
                         media: MediaBlock(mediaType: f.mediaType, url: MediaBytes.fileURL(session: message.sessionId, toolUseId: f.toolUseId, image: nil)), client: client)
            }
        }
    }

    private func updated(_ n: FanOut.Notice) -> some View {
        HStack(spacing: 6) {
            Text(n.words).foregroundStyle(Tone.fg3)
            if let show = fan.show { Button("Show") { show(n.card) }.foregroundStyle(Tone.signal) }
        }
        .font(.sans(Metrics(sizeClass).compact ? 13 : 12))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func thought(_ th: ThinkingBlock) -> some View {
        Fold(title: th.durationMs.map { Work.thoughtFor($0) } ?? "Thinking") {
            Text(th.thinking).font(.sans(13)).lineSpacing(4).foregroundStyle(Tone.fg2).textSelection(.enabled)
        }
    }

    /// Two or more steps as one row, "Thought for 15s, ran 6 commands", that opens to them in order
    /// (web toolGroups.ts). It says what runs now while a call runs, and how many failed.
    private func group(_ steps: [Work.Step]) -> some View {
        let calls = Work.calls(steps)
        let running = calls.last { transcript.runningTools.contains($0.id) }
        let waiting = calls.contains { c in transcript.approvals.contains { $0.toolUseId == c.id } }
        let denied = calls.filter { transcript.toolResults[$0.id].map(ToolRowWords.isDenied) == true }.count
        let failed = calls.filter { transcript.toolResults[$0.id]?.isError == true }.count - denied
        let trouble = ToolRowWords.troubleWords(failed: failed, denied: denied)
        let state = waiting ? ", waiting on you" : running.map { ", " + SessionLive.step($0).0.lowercased() } ?? (trouble.isEmpty ? "" : ", " + trouble)
        let title = Work.summary(steps) + state
        let fold = Fold(title: title, note: running.flatMap { transcript.toolOutput[$0.id].map { ToolRowWords.tail($0) } ?? transcript.toolProgress[$0.id] },
                        tone: waiting ? Tone.warn : failed > 0 && running == nil ? Tone.fault : Tone.fg3) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
                    switch s {
                    case .call(let u): block(.toolUse(u), thumbs: false)
                    case .thought(let th?): thought(th)
                    case .thought(nil): block(.redactedThinking(""))
                    }
                }
            }
        }
        .accessibilityIdentifier("work-group")
        return VStack(alignment: .leading, spacing: 8) {
            fold
            // generated pictures show under a closed group too (web FileCards ImageGrid)
            GeneratedGrid(pictures: ToolPictures.generated(calls, results: transcript.toolResults), session: message.sessionId, client: client)
            pictures(calls)
            fileCards(calls)
        }
    }

    /// "Sources 1 caddyserver.com 2 github.com" under a finished turn that searched the web (web Reply Sources).
    @ViewBuilder private var sources: some View {
        let list = ReplySources.forTurn(transcript.messages, end: message, results: transcript.toolResults)
        if !list.isEmpty {
            let size: CGFloat = Metrics(sizeClass).compact ? 13.5 : 12.5
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text("Sources").foregroundStyle(Tone.fg3)
                ForEach(list, id: \.url) { s in sourceLink(s) }
            }
            .font(.sans(size))
            .lineLimit(1)
            .accessibilityIdentifier("reply-sources")
        }
    }

    private func sourceLink(_ s: ReplySources.Source) -> some View {
        Link(destination: URL(string: s.url) ?? URL(string: "about:blank")!) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text("\(s.n)").foregroundStyle(Tone.fg3)
                Text(s.host).foregroundStyle(Tone.fg2).underline(color: Tone.rule2)
            }
        }
        .accessibilityLabel("Source \(s.n), \(s.title ?? s.host)")
    }

    /// Under a finished turn, as Android's icon row: Copy the turn's words, Retry the last one.
    private var turnRow: some View {
        let side: CGFloat = Metrics(sizeClass).compact ? 44 : 28
        let speed = showSpeed ? Speed.turn(transcript.messages, end: message) : nil
        let w = speed.map { Speed.rateWords($0.rate) } ?? ""
        return HStack(spacing: 2) {
            Button { copy(actions.turnText()) } label: {
                Image(systemName: "doc.on.doc").frame(width: side, height: side).contentShape(Rectangle())
            }
            .accessibilityLabel("Copy")
            .accessibilityIdentifier("turn-copy")
            if let retry = actions.retry {
                Button(action: retry) {
                    Image(systemName: "arrow.clockwise").frame(width: side, height: side).contentShape(Rectangle())
                }
                .accessibilityLabel("Retry")
                .accessibilityIdentifier("turn-retry")
            }
            if actions.askAnother != nil, !actions.groups.isEmpty {
                Menu { askAnother } label: {
                    Image(systemName: "person.2").frame(width: side, height: side).contentShape(Rectangle())
                }
                .accessibilityLabel("Ask another model")
                .accessibilityIdentifier("turn-ask")
            }
            // the exact figure from the hub's usage, never the live estimate
            if let s = speed, !w.isEmpty {
                Text(w).font(.sans(12)).padding(.leading, 6)
                    .help(s.tooltip)
                    .contextMenu {
                        Text(s.tooltip)
                        // the chat's average under the Next look (web features/next/chat/Speed.tsx)
                        if NextLook.shared.on, let all = Speed.turn(transcript.messages.filter { $0.kind == .normal }), !Speed.rateWords(all.rate).isEmpty {
                            Text("This chat: " + Speed.rateWords(all.rate) + " on average")
                        }
                    }
                    .accessibilityLabel(w + ", " + s.tooltip)
                    .accessibilityIdentifier("turn-speed")
            }
        }
        .buttonStyle(QuietPress(radius: Radius.r1))
        .font(.system(size: 13))
        .foregroundStyle(Tone.fg3)
    }
}

/// A document block (a PDF someone attached): its card, opened in Quick Look.
private struct DocumentCard: View {
    let media: MediaBlock
    let client: ConclaveClient

    var body: some View {
        let name = media.title?.isEmpty == false ? media.title! : "Document." + (media.mediaType.split(separator: "/").last.map(String.init) ?? "pdf")
        FileCard(name: name, mediaType: media.mediaType, size: media.data.map { Int64($0.count * 3 / 4) }, media: media, client: client)
    }
}

/// Your message as it goes, until the hub's copy takes its place.
private struct OutgoingBubble: View {
    let outgoing: Outgoing

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            if !outgoing.text.isEmpty { UserBubble(text: outgoing.text) }
            Text(outgoing.files.isEmpty ? "Sending" : "Sending, \(Attach.filesWord(outgoing.files.count))").font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 60)
    }
}

extension JSONObject {
    /// Pretty JSON for a tool's input or an approval's details; nil when empty.
    var pretty: String? {
        guard !isEmpty else { return nil }
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? e.encode(self)).map { String(decoding: $0, as: UTF8.self) }
    }
}

/// Your message: the web's Bubble (components/ui/Bubble.tsx). iPad: radius 5, raised with a hairline in
/// dark, surface-2 in light; phone: radius 20 on surface-2. At most 85% of the column.
struct UserBubble: View {
    let text: String
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let m = Metrics(sizeClass)
        let flat = m.compact || scheme == .light
        Text(text)
            .font(.sans(m.read))
            .lineSpacing(m.readSpacing)
            .foregroundStyle(Tone.fg)
            .textSelection(.enabled)
            .padding(.horizontal, m.compact ? 16 : 14)
            .padding(.vertical, m.compact ? 10 : 9)
            .panel(flat ? Tone.surface2 : Tone.raise, radius: m.compact ? Radius.bubble : Radius.r2, border: flat ? nil : Tone.rule)
            // plain frames (containerRelativeFrame blanked the iPhone transcript): the fill hugs the
            // words, 520 at most, and the row's 60 pt lead keeps it under 85% on a phone
            .frame(maxWidth: 520, alignment: .trailing)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// The Next look's live progress (#571, web ProgressRow): "318 MB / 640 MB  49%" over a 2 pt bar.
/// Only a total the command printed itself; never a guess from time.
private struct ProgressLine: View {
    let seen: ProgressParse.Seen

    var body: some View {
        let pct = ProgressParse.percent(seen)
        HStack(spacing: 12) {
            Text(ProgressParse.amount(seen)).foregroundStyle(Tone.fg).lineLimit(1)
            Spacer(minLength: 0)
            Text("\(pct)%").foregroundStyle(Tone.fg3)
        }
        .font(.sans(12.5)).monospacedDigit()
        .padding(.horizontal, 10).frame(minHeight: 32)
        .overlay(alignment: .bottom) {
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Rectangle().fill(Tone.rule)
                    Rectangle().fill(Tone.signal).frame(width: g.size.width * CGFloat(pct) / 100)
                }
            }
            .frame(height: 2)
        }
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .hairline(Tone.rule, radius: 8)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Progress, \(ProgressParse.amount(seen)), \(pct) percent")
    }
}

/// The web's Fold (components/motion/Fold.tsx): a quiet row, the words in 13 pt fg-3 and a small
/// chevron that turns; open, the body sits 12 pt in behind a hairline that draws down while the
/// lines rise 4 pt into place. Reduce Motion: it fades.
struct Fold<Content: View>: View {
    let title: String
    var note: String? = nil
    var tone: Color = Tone.fg3
    /// The word at the right: the running time, "+3 −1", "exit 2" (web ToolRow result).
    var end: ToolRowWords.End? = nil
    @ViewBuilder let content: () -> Content
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let size: CGFloat = Metrics(sizeClass).compact ? 15 : 13
        VStack(alignment: .leading, spacing: 4) {
            Button {
                withAnimation(Motion.of(open ? Motion.ease(0.2) : Motion.ease(0.28), reduce: reduce)) { open.toggle() }
            } label: {
                HStack(spacing: 4) {
                    Text(title).font(.sans(size)).lineLimit(1)
                    if let end { EndWord(end: end).font(.sans(size)) }
                    Image(systemName: "chevron.right")
                        .font(.system(size: size * 0.7, weight: .semibold))
                        .foregroundStyle(Tone.fg4)
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                .foregroundStyle(tone)
                .frame(minHeight: Metrics(sizeClass).compact ? 44 : 25)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(open ? "Open" : "Closed")
            .accessibilityIdentifier("fold")
            // the Next look: an explicit n / m in the output becomes a progress line above the tail (#571, web ProgressRow)
            if let note, !open, NextLook.shared.on, let p = ProgressParse.parse(note) { ProgressLine(seen: p) }
            if let note, !open {
                // a command's live output: its last 8 lines (web Terminal tail)
                Text(note).font(.mono(12)).foregroundStyle(Tone.fg3).lineLimit(8)
            }
            if open {
                content()
                    .padding(.leading, 12).padding(.top, 4).padding(.bottom, 6)
                    .overlay(alignment: .leading) { Rectangle().fill(Tone.rule2).frame(width: 1) }
                    .transition(reduce ? .opacity : .asymmetric(
                        insertion: .opacity.combined(with: .offset(y: 4)),
                        removal: .opacity.combined(with: .offset(y: -3))))
            }
        }
        .clipped()
    }
}

/// An edit as a unified diff (Android DiffView): added and removed lines on a tinted row, only the
/// sign in green or red. 200 lines, then "Show all".
struct DiffView: View {
    let lines: [DiffLine]
    /// The file: with it, a line's menu has "Comment on this line" for the chat's tray.
    var path: String?
    @State private var all = false
    @State private var width: CGFloat = 0
    @State private var commenting: Int?
    @State private var draft = ""
    @Environment(ChatModel.self) private var chat: ChatModel?
    /// The file whose language colours the lines: the path, else the diff's "+++ b/..." line.
    private var lang: String? {
        path ?? lines.first { $0.kind == .meta && $0.text.hasPrefix("+++ ") }.map { String($0.text.dropFirst(4)) }
    }

    var body: some View {
        let shown = all ? lines : Array(lines.prefix(200))
        // once per render, not once per row: each row read them all again (quadratic)
        let numbers = ToolRowWords.lineNumbers(lines)
        VStack(alignment: .leading, spacing: 6) {
            ScrollView(.horizontal) {
                // the tint spans the box: every row as wide as the widest, and at least the box
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.offset) { i, l in commentable(i, l, numbers.indices.contains(i) ? numbers[i] : nil) }
                }
                .fixedSize(horizontal: true, vertical: false)
                .padding(.vertical, 6)
            }
            .scrollIndicators(.hidden)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
            .accessibilityIdentifier("diff")
            if !all && lines.count > 200 {
                Button("Show all \(lines.count) lines") { all = true }.font(.sans(13)).foregroundStyle(Tone.signal)
            }
        }
        .alert("Comment on this line", isPresented: Binding(get: { commenting != nil }, set: { if !$0 { commenting = nil } })) {
            TextField("What should change", text: $draft, axis: .vertical)
            Button("Add to tray") { addComment() }
            Button("Cancel", role: .cancel) { draft = "" }
        } message: {
            Text(commenting.map { lines[$0].text } ?? "")
        }
    }

    /// A body line gets a menu with "Comment on this line" when the diff belongs to a chat's file.
    @ViewBuilder private func commentable(_ i: Int, _ l: DiffLine, _ no: Int?) -> some View {
        if let path, chat != nil, l.kind == .add || l.kind == .del || l.kind == .context {
            row(l, no).contextMenu {
                Button("Comment on this line", systemImage: "text.bubble") { draft = ""; commenting = i }
            }
            .accessibilityAction(named: "Comment on this line") { draft = ""; commenting = i }
            .accessibilityHint(path)
        } else {
            row(l, no)
        }
    }

    private func addComment() {
        defer { draft = ""; commenting = nil }
        guard let i = commenting, let path, let chat else { return }
        let n = LineComments.numbers(lines)
        if let c = LineComments.on(path: path, line: lines[i], number: n[i], text: draft) { chat.addComment(c) }
    }

    private func row(_ l: DiffLine, _ number: Int?) -> some View {
        let sign: Color? = l.kind == .add ? Tone.ok : l.kind == .del ? Tone.fault : nil
        let fg = l.kind == .hunk || l.kind == .meta ? Tone.fg3 : Tone.fg
        var text = AttributedString(l.text.isEmpty ? " " : l.text)
        if let sign, let first = text.characters.indices.first {
            text[first..<text.characters.index(after: first)].foregroundColor = sign
        }
        // syntax colours on the code after the sign, as the web's highlight.js (Code.tsx Diff)
        if l.kind == .add || l.kind == .del || l.kind == .context, l.text.count > 1 {
            let chars = text.characters
            for s in Syntax.spans(String(l.text.dropFirst()), path: lang) {
                let a = chars.index(chars.startIndex, offsetBy: s.start + 1), b = chars.index(chars.startIndex, offsetBy: s.end + 1)
                text[a..<b].foregroundColor = Self.synColor(s.tok)
            }
        }
        // the line's number in fg-3, as the web's diff (Code.tsx lineNo)
        let no = number.map(String.init) ?? ""
        var num = AttributedString(no.padding(toLength: max(no.count, 4), withPad: " ", startingAt: 0) + " ")
        num.foregroundColor = Tone.fg3
        return Text(num + text)
            .font(.mono(12.5))
            .foregroundStyle(fg)
            .padding(.horizontal, 10)
            .frame(minWidth: width, maxWidth: .infinity, alignment: .leading)
            .background(sign?.opacity(0.11) ?? Color.clear)
    }

    private static func synColor(_ t: Syntax.Tok) -> Color {
        switch t {
        case .keyword: Tone.synKeyword
        case .string: Tone.synString
        case .number: Tone.synNumber
        case .type: Tone.synType
        case .comment: Tone.fg3
        }
    }
}

private struct ToolFold: View {
    let use: ToolUseBlock
    let result: ToolResultBlock?
    let running: Bool
    /// The running tool's output so far (tool.progress).
    let progress: String?
    /// When it started here, for its running time.
    var since: Int64?
    /// An approval for it waits on you.
    var waiting = false
    let client: ConclaveClient
    var cwd: String?

    var body: some View {
        let status = ToolRowWords.status(result, running: running, waiting: waiting)
        let diff = Diffs.isEditTool(use.name) ? Diffs.forTool(use, result) : nil
        let artifact = use.name == "artifacts" ? ToolRowWords.artifact(use.input) : nil
        let title = artifact?.label ?? ToolSummary.of(use.name, use.input, cwd: cwd)
        let tone = status == .failed ? Tone.fault : status == .waiting ? Tone.warn : Tone.fg3
        let links = use.name == "WebSearch" ? ToolRowWords.webResults(result) : []
        let bash = use.name == "Bash"
        Fold(title: title, note: running && bash ? progress.map { ToolRowWords.tail($0) } : running ? progress : nil, tone: tone,
             end: ToolRowWords.end(use, result, status: status, since: since, diff: diff)) {
            VStack(alignment: .leading, spacing: 8) {
                // the web's ToolFold: a command, a path or a pattern as itself; other tools as JSON
                if let artifact {
                    if let code = artifact.code { CodeBlockView(language: artifact.lang, text: code) }
                } else if !links.isEmpty {
                    // the search's results, each a link (web ToolRow sources)
                    ForEach(Array(links.enumerated()), id: \.offset) { i, r in
                        Link(destination: r.url) {
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text("\(i + 1)").font(.sans(12)).foregroundStyle(Tone.fg3).frame(width: 16, alignment: .trailing)
                                Text(r.title).font(.sans(13)).foregroundStyle(Tone.fg).lineLimit(1)
                                Text(ReplySources.host(r.url.absoluteString)).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
                            }
                        }
                    }
                    .accessibilityIdentifier("web-results")
                } else if bash, let cmd = use.input["command"]?.string {
                    if let d = use.input["description"]?.string, !d.isEmpty {
                        Text(d).font(.sans(13)).foregroundStyle(Tone.fg3)
                    }
                    CodeBlockView(language: "bash", text: cmd)
                    // live output in the open terminal until the result replaces it
                    if let out = ToolRowWords.terminalOutput(result, running: running, progress: progress) {
                        TerminalView(output: out, fault: status == .failed, exitCode: ToolRowWords.exitCode(result))
                    }
                } else if let cmd = use.input["command"]?.string {
                    if let d = use.input["description"]?.string, !d.isEmpty {
                        Text(d).font(.sans(13)).foregroundStyle(Tone.fg3)
                    }
                    CodeBlockView(language: "bash", text: cmd)
                } else if Diffs.isEditTool(use.name), let lines = Diffs.forTool(use, result) {
                    let path = use.input["file_path"]?.string ?? use.input["notebook_path"]?.string
                    if let path { Text(path).font(.mono(12)).foregroundStyle(Tone.fg3).lineLimit(1).truncationMode(.head) }
                    DiffView(lines: lines, path: path)
                } else if let path = use.input["file_path"]?.string ?? use.input["path"]?.string, use.name == "Read" || use.name == "Write" || use.name == "Edit" {
                    CodeBlockView(language: use.name, text: path)
                } else if let pattern = use.input["pattern"]?.string {
                    CodeBlockView(language: use.name, text: pattern + (use.input["path"]?.string.map { "\nin \($0)" } ?? ""))
                } else if let json = use.input.pretty {
                    CodeBlockView(language: use.name, text: json)
                }
                if let result, !result.text.isEmpty, !bash, artifact == nil, links.isEmpty {
                    CodeBlockView(language: "result", text: String(result.text.prefix(20_000)))
                }
            }
        }
    }
}
