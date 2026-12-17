import ConclaveKit
import Foundation
import Observation

/// A /btw question and its answer (nil while the hub answers), over the composer (web store BtwCard).
struct BtwCard: Identifiable, Equatable {
    let id = UUID()
    let question: String
    var answer: String?
}

/// A "/" command for the composer to run; a new id each time, so the same one twice runs twice.
struct AppCommand: Equatable {
    let id = UUID()
    let name: String
    let arg: String
}

/// One open chat's transcript: the newest page first (trimmed), older pages on demand, live events on top.
@MainActor @Observable
final class ChatModel {
    let sessionId: String
    let client: ConclaveClient
    // set by the send side too (ChatModel+Send.swift)
    var transcript: Transcript
    private(set) var loaded = false
    private(set) var loadingOlder = false
    private(set) var error: String?

    // the composer (ChatModel+Send.swift)
    var draft = ""
    var files: [Attachment] = []
    /// A message sent while idle, shown at once until the hub's copy arrives.
    var outgoing: Outgoing?
    /// Sends the hub refused after the box already held new words: rows with Retry, Edit and Discard.
    var failed: [FailedSend] = []
    /// Edit or Retry stopped on a file it could not read back: the offer to edit the words only.
    var textOnly: TextOnly?
    /// The files of messages this app queued, by pending id, so Edit on a queued row puts them back.
    @ObservationIgnored var queuedFiles: [String: [Attachment]] = [:]
    /// Why the last send, stop or answer failed, for the composer's line.
    var sendError: String?
    /// The hub could not read a file: the words to ask "Send without it?" with.
    var lostFile: String?
    /// The "/" menu's items in sections (ChatModel+Send loadCommands): built-ins, skills, custom commands.
    var items: [SlashItem] = []
    /// The "more" row was picked: a bare "/" lists every command until the box leaves "/".
    var allCommands = false
    /// A command the app runs (a sheet, /new, /rewind, /agents name), for the composer to carry out.
    var appCommand: AppCommand?
    /// The sheet a "/" command opened over the chat.
    var sheet: SlashSheet?
    /// The caret in the box, in characters (ComposerField reports it); `caretTick` moves the field's caret there.
    var caret = 0
    var caretTick = 0
    /// What the last command said (Compacted., an aside's answer), over the composer.
    var notice: String?
    /// The Markdown /export made, for the share sheet.
    var exported: String?
    /// /btw answers over the composer, each dismissible; never part of the transcript (web BtwCards).
    var btws: [BtwCard] = []
    /// Shift+Up in an empty box bumps it: the chat asks to edit your last message (web ChatComposer).
    var editLast = 0
    /// ↑/↓ in the box walk the messages you sent (ChatModel+Send recallMove); a message's Edit edits one.
    @ObservationIgnored var recall = Recall()
    /// The chat's people (GET participants), nil until read or for a session; "Just talk" posts human
    /// words to them without an AI turn (web shared.tsx).
    var people: [ChatParticipant]?
    var justTalk = false
    /// Anyone in it but its owner: the header's people pill and Just talk show.
    var shared: Bool { !(people.map(SharedChats.shown) ?? []).isEmpty }

    /// Comments on diff lines, waiting in the tray over the composer (web lineComments.ts). Kept on
    /// this device per session, so leaving the chat keeps them.
    private(set) var comments: [LineComment] = []
    private var commentsKey: String { "diff-comments:" + sessionId }

    init(sessionId: String, client: ConclaveClient) {
        self.sessionId = sessionId
        self.client = client
        transcript = Transcript(sessionId: sessionId)
        if let d = UserDefaults.standard.data(forKey: "diff-comments:" + sessionId) {
            comments = (try? JSONDecoder().decode([LineComment].self, from: d)) ?? []
        }
    }

    func addComment(_ c: LineComment) { comments.append(c); saveComments() }

    func editComment(_ id: String, text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let i = comments.firstIndex(where: { $0.id == id }) else { return }
        comments[i].text = t
        saveComments()
    }

    func removeComments(_ ids: Set<String>) { comments.removeAll { ids.contains($0.id) }; saveComments() }

    private func saveComments() {
        if comments.isEmpty {
            UserDefaults.standard.removeObject(forKey: commentsKey)
        } else if let d = try? JSONEncoder().encode(comments) {
            UserDefaults.standard.set(d, forKey: commentsKey)
        }
    }

    /// Send to agent: the comments as one message, queued while a turn runs; only those that went leave.
    func sendComments(busy: Bool) async {
        let sent = comments
        guard !sent.isEmpty else { return }
        let text = LineComments.format(sent)
        do {
            _ = try await client.send(sessionId, SendInput(text: text, whenBusy: busy ? "queue" : nil))
            removeComments(Set(sent.map(\.id)))
        } catch {
            sendError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// What it missed while off screen (HubModel.refresh, HubModel.show), read when it opens next.
    @ObservationIgnored private(set) var owed: ChatRefresh?

    func owe(_ r: ChatRefresh) {
        guard loaded else { return }
        owed = ChatRefresh.owed(owed, r)
    }

    /// Edits, retries and unqueues on their way: each may put words back in the box when it ends.
    @ObservationIgnored var holds = 0

    /// Nothing unsent and nothing waiting to open: safe to let go and read again later.
    var clean: Bool {
        draft.isEmpty && files.isEmpty && outgoing == nil && transcript.sending.isEmpty && focus == nil && sheet == nil && !previewOpen
            && holds == 0 && btws.isEmpty
    }

    func loadIfNeeded() async {
        guard loaded else { return await reload() }
        switch owed {
        case .reload: await reload()
        case .catchUp: await catchUp()
        case nil: break
        }
    }

    /// The newest page over everything. `asks`: the hub's approvals and questions, read once for every chat.
    func reload(asks: ([ApprovalRequest], [QuestionRequest])? = nil) async {
        // cleared first: one owed while this reads stays owed
        owed = nil
        do {
            let page = try await client.messages(sessionId, limit: TranscriptReducer.page, trim: true)
            transcript = TranscriptReducer.loaded(Transcript(sessionId: sessionId), page, paged: true)
            error = nil
            await loadWaiting(asks: asks)
        } catch {
            self.error = error.localizedDescription
            // still owed: the next open or reconnect reads it all again, not only the tail
            owed = .reload
        }
        loaded = true
    }

    /// A search hit's message to bring into view once the chat opens (SearchView), then cleared.
    var focus: String?
    /// Bumped to put the cursor in the composer (a jury's Ask all a follow-up).
    var focusBox = 0
    /// A change opens the composer's model picker.
    var openModel = 0
    /// iPad: the Preview column beside this chat is open (web usePreviewOpen).
    var previewOpen = false

    /// Older pages until `id` is held, at most `pages` of them; whether it is held now.
    func loadUntil(_ id: String, pages: Int = 10) async -> Bool {
        await loadIfNeeded()
        for _ in 0..<pages where !transcript.messages.contains(where: { $0.id == id }) {
            guard await loadOlder() else { break }
        }
        return transcript.messages.contains { $0.id == id }
    }

    /// The page before the first message held. False when there was none to read.
    @discardableResult
    func loadOlder() async -> Bool {
        guard !loadingOlder, let before = TranscriptReducer.olderBefore(transcript) else { return false }
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let page = try await client.messages(sessionId, beforeSeq: before, limit: TranscriptReducer.page, trim: true)
            transcript = TranscriptReducer.olderPage(transcript, page)
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// After a reconnect: what came while the socket was down.
    func catchUp() async {
        guard loaded else { return }
        if owed == .reload { return await reload() }
        owed = nil
        // nothing held yet: the newest page, never the whole chat
        guard let after = TranscriptReducer.reloadAfter(transcript) else { return await reload() }
        guard let fetched = try? await client.messages(sessionId, afterSeq: after, trim: true) else {
            owed = ChatRefresh.owed(owed, .catchUp)
            return
        }
        transcript = TranscriptReducer.merge(transcript, fetched)
    }

    /// The live tok/s estimate from this chat's streamed text and thinking (LiveLine).
    private(set) var speed = LiveRate()

    #if DEBUG
    /// CI screenshots (`-liveSpeed`): feed the estimate as a stream would, leaving the transcript as it is.
    func feedSpeed(_ chars: Int) { speed.add(chars, at: Date().timeIntervalSince1970) }
    #endif

    func apply(_ e: EngineEvent) {
        if case .messageDelta(let d) = e, d.sessionId == sessionId, d.kind != .toolInput {
            speed.add(d.text.count, at: Date().timeIntervalSince1970)
        }
        transcript = TranscriptReducer.apply(transcript, e)
        if case .messageCreated(let m) = e, let o = outgoing, o.isAnswered(by: m) { outgoing = nil }
        // a slow hook let an unconfirmed send's copy come late: its row is not needed any more
        if case .messageCreated(let m) = e, failed.contains(where: { $0.unconfirmed?.isAnswered(by: m) == true }) {
            failed.removeAll { $0.unconfirmed?.isAnswered(by: m) == true }
        }
        // a queued message that ran or left no longer needs its files kept
        if case .sessionQueue = e, !queuedFiles.isEmpty {
            let ids = Set(transcript.pending.map(\.id))
            queuedFiles = queuedFiles.filter { ids.contains($0.key) }
        }
    }
}
