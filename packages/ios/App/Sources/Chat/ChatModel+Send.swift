import ConclaveKit
import Foundation
import UIKit

/// A message sent while the session was idle, on screen until the hub stores it (Android ChatViewModels Pending).
struct Outgoing: Equatable {
    var text: String
    var files: [Attachment]
    /// Message ids held when it was sent: the first new user message is its copy.
    var known: Set<String>

    func isAnswered(by m: Message) -> Bool {
        m.role == .user && m.kind == .normal && !known.contains(m.id) && !m.content.allSatisfy { $0.toolResult != nil }
    }
}

// Writing: send, the queue, stop, approvals and questions (Android ChatViewModels.kt).
extension ChatModel {
    /// The session takes no new turn now: a send waits in its queue.
    func busy(_ s: Session?) -> Bool {
        guard outgoing == nil else { return true }
        return [.running, .waitingApproval, .waitingInput].contains(s?.status ?? .idle)
    }

    var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty }

    /// [steer]: the words join the running turn at its next step instead of waiting for it to end.
    func send(busy: Bool, steer: Bool = false, dropLost: Bool = false) async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let files = self.files
        guard !text.isEmpty || !files.isEmpty else { return }
        recall.reset()
        // /btw before the command list (it may still be loading); a command is never sent to the model as text
        switch Slash.route(text, files: files.count, items: items) {
        case .message: break
        case .refuse(let why):
            // the words and the files stay: nothing is lost by a tap on Ask aside
            sendError = why
            return
        case .btw(let q): return await runSlash("btw", q, text)
        case .export: return await runSlash("export", "", text)
        case .hub: return await runSlash("", "", text)
        case .app(let name, let arg):
            draft = ""
            sendError = nil
            appCommand = AppCommand(name: name, arg: arg)
            return
        }
        draft = ""
        notice = nil
        self.files = []
        sendError = nil
        lostFile = nil
        let loss = dropLost ? "drop" : nil
        // Just talk starts no turn, so it never waits behind one
        let talk = shared && justTalk
        if busy && !talk {
            let id = PendingQueue.newId()
            let when = steer ? "steer" : "queue"
            transcript = TranscriptReducer.sent(transcript, PendingQueue.item(id, text: text, attachments: files, whenBusy: when, at: nowMs()))
            let r = try? await client.send(sessionId, SendInput(text: text, attachments: files.isEmpty ? nil : files, whenBusy: when, pendingId: id, attachmentLoss: loss))
            transcript = TranscriptReducer.answered(transcript, id, r)
            if r == nil { restore(text, files, "Could not queue the message.") }
            return
        }
        outgoing = Outgoing(text: text, files: files, known: Set(transcript.messages.map(\.id)))
        do {
            var input = SendInput(text: text, attachments: files.isEmpty ? nil : files, attachmentLoss: loss)
            if talk { input.justTalk = true }
            let r = try await client.send(sessionId, input)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            // the session was busy after all: the queue shows it
            if r.queued { outgoing = nil }
        } catch {
            outgoing = nil
            let words = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            restore(text, files, words)
            lostFile = Attach.lostWords(words)
        }
    }

    /// "/btw question" asks aside (POST btw); every other command goes to POST command. The hub's
    /// line comes back as the composer's notice; /export opens the share sheet instead.
    private func runSlash(_ name: String, _ q: String, _ text: String) async {
        draft = ""
        sendError = nil
        notice = nil
        do {
            switch name {
            case "btw":
                guard !q.isEmpty else { draft = "/btw "; return }
                // its card shows at once and gets the answer; a refusal takes it off (web askBtw)
                let card = BtwCard(question: q)
                btws.append(card)
                do {
                    let a = try await client.btw(sessionId, text: q).answer
                    if let i = btws.firstIndex(where: { $0.id == card.id }) { btws[i].answer = a.isEmpty ? "(no answer)" : a }
                } catch {
                    btws.removeAll { $0.id == card.id }
                    throw error
                }
            case "export":
                exported = try await client.exportSession(sessionId).content
            default:
                let r = try await client.runCommand(sessionId, line: text)
                notice = r.output?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            }
        } catch {
            if draft.isEmpty { draft = text }
            sendError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// The menu's items: the built-ins at once, then the hub's custom commands and the skills (web slashItems).
    func loadCommands(_ s: Session?, agent: AgentDef?) async {
        let chat = s.map(Slash.chatMode) ?? false, isChat = s?.isChat ?? false
        items = Slash.items(chat: chat, skills: [], commands: [], agent: agent, isChat: isChat)
        let c = client
        async let list = try? c.commands()
        async let skills = try? c.skillList()
        let (l, k) = await (list, skills)
        items = Slash.items(chat: chat, skills: k ?? [], commands: l ?? [], agent: agent, isChat: isChat)
    }

    /// What the "/" menu lists for the box now; empty when the box is not "/word".
    func slashShown(phone: Bool) -> [SlashItem] {
        guard let q = Slash.query(draft) else { return [] }
        return Slash.menuList(items, query: q, all: allCommands, first: phone ? Slash.phoneTopCommands : Slash.topCommands)
    }

    /// /rewind: the last exchange leaves, its words come back to the box (web rewindLast).
    func rewindLast(busy: Bool) async {
        guard let user = SessionActions.lastUser(transcript.messages) else { return }
        await edit(user, busy: busy)
    }

    /// Whether ↑ or ↓ recalls a sent message here (Recall): never while the "/" menu is open.
    /// False leaves the key to the caret. `edge`: the caret is on the first line (↑) or the last (↓).
    func recallTakes(up: Bool, edge: Bool) -> Bool {
        guard slashShown(phone: false).isEmpty else { return false }
        return recall.takes(up: up, text: draft, edge: edge, count: Recall.history(transcript.messages).count)
    }

    /// ↑ or ↓: the message you sent before or after, in place of the box's words; nil when it does not recall.
    func recallMove(up: Bool, edge: Bool) -> String? {
        guard recallTakes(up: up, edge: edge),
              let text = recall.move(up: up, text: draft, edge: edge, history: Recall.history(transcript.messages)) else { return nil }
        draft = text
        return text
    }

    private func restore(_ text: String, _ files: [Attachment], _ why: String) {
        if draft.isEmpty { draft = text }
        self.files = files + self.files
        sendError = why
    }

    func stop() async {
        do { try await client.abort(sessionId) } catch { sendError = error.localizedDescription }
    }

    /// Retry: the hub drops `user` and what came after it, and its words and files go again (Android retryFrom).
    func retry(_ user: Message, busy: Bool) async {
        if let why = SessionActions.retryRefusal(transcript.messages) { sendError = why; return }
        holds += 1
        defer { holds -= 1 }
        let text = user.content.visibleText
        // before the rewind: a file a trimmed page left out is read from the message the rewind drops
        let files = await attachments(of: user)
        guard await rewind(before: user, busy: busy) else { return }
        outgoing = Outgoing(text: text, files: files, known: Set(transcript.messages.map(\.id)))
        do {
            let r = try await client.send(sessionId, SendInput(text: text, attachments: files.isEmpty ? nil : files))
            if r.queued { outgoing = nil }
        } catch {
            outgoing = nil
            // the old turn is gone on the hub: keep the words
            restore(text, files, ((error as? ConclaveAPIError)?.message ?? error.localizedDescription) + " Your message is back in the box.")
        }
    }

    /// Edit: the hub drops `user` and what came after it, and its words and files come back to the composer (the web's Turn.tsx edit).
    func edit(_ user: Message, busy: Bool) async {
        // kept in memory until the words are back in the box (HubModel.chat lets clean chats go)
        holds += 1
        defer { holds -= 1 }
        let text = user.content.visibleText
        let files = await attachments(of: user)
        guard await rewind(before: user, busy: busy) else { return }
        draft = draft.isEmpty ? text : text + "\n" + draft
        self.files = files + self.files
    }

    /// Stops a running turn, rewinds to just before `user` and reads the transcript again. False when the hub refused.
    private func rewind(before user: Message, busy: Bool) async -> Bool {
        sendError = nil
        do {
            if busy { try await client.abort(sessionId) }
            _ = try await client.rewind(sessionId, seq: SessionActions.rewindSeq(user))
        } catch {
            sendError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            return false
        }
        await reload()
        return true
    }

    /// The pictures and documents of a message as attachments to send again; a trimmed one is read from its block.
    private func attachments(of m: Message) async -> [Attachment] {
        var out: [Attachment] = []
        for b in m.content {
            let media: MediaBlock, name: String
            switch b {
            case .image(let x): media = x; name = "image"
            case .document(let x): media = x; name = x.title ?? "document"
            default: continue
            }
            let data: String?
            if let d = media.data { data = d } else if let ref = BlockRef.of(media.url) { data = try? await client.blockData(ref) } else { data = nil }
            if let data { out.append(Attachment(mediaType: media.mediaType, data: data, name: name)) }
        }
        return out
    }

    /// Send on a message Stop held: it runs next (web sendHeld).
    func sendHeld(_ item: QueuedMessage) async {
        do { try await client.sendQueued(sessionId, pendingId: item.id) } catch { sendError = error.localizedDescription }
    }

    /// Takes a waiting message off; [edit] puts its words back in the composer.
    func unqueue(_ item: QueuedMessage, edit: Bool) async {
        holds += 1
        defer { holds -= 1 }
        transcript = TranscriptReducer.removed(transcript, item.id)
        do {
            try await client.unqueue(sessionId, pendingId: item.id)
        } catch let e as ConclaveAPIError where e.status == 404 || e.status == 409 {
            // it already ran or left: nothing to edit
            if edit { sendError = "That message already started." }
            return
        } catch {
            transcript = TranscriptReducer.unremoved(transcript, item)
            sendError = error.localizedDescription
            return
        }
        if edit { draft = draft.isEmpty ? item.text : draft + "\n" + item.text }
    }

    /// Whether it went through; false (sendError says why) when the request failed and the card stays.
    @discardableResult func answer(_ a: ApprovalRequest, _ r: ApprovalResponse) async -> Bool {
        do {
            try await client.resolveApproval(a.id, r)
            transcript.approvals.removeAll { $0.id == a.id }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            return true
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            sendError = error.localizedDescription
            return false
        }
    }

    @discardableResult func answer(_ q: QuestionRequest, _ answers: [String: String]) async -> Bool {
        do {
            try await client.answerQuestion(q.id, answers)
            transcript.questions.removeAll { $0.id == q.id }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            return true
        } catch {
            sendError = error.localizedDescription
            return false
        }
    }

    /// Approvals, questions and the queue waiting here when the chat opens; later ones come as events.
    /// `asks`: the hub's lists, already read for every chat; nil reads them here.
    func loadWaiting(asks: ([ApprovalRequest], [QuestionRequest])? = nil) async {
        let version = transcript.queueVersion
        let asked = nowMs()
        if let list = try? await client.queue(sessionId) {
            transcript = TranscriptReducer.loadedQueue(transcript, list, askedAt: asked, version: version)
        }
        if let todos = try? await client.todos(sessionId) { transcript.todos = todos }
        if let a = asks?.0 { transcript.approvals = Asks.of(a, sessionId) } else if let a = try? await client.approvals() { transcript.approvals = Asks.of(a, sessionId) }
        if let q = asks?.1 { transcript.questions = Asks.of(q, sessionId) } else if let q = try? await client.questions() { transcript.questions = Asks.of(q, sessionId) }
    }
}
