import ConclaveKit
import Foundation
import UIKit

/// Edit or Retry stopped because a file could not be read back: the composer offers to edit the words only.
struct TextOnly: Equatable {
    enum Target: Equatable { case turn(Message), queued(QueuedMessage) }
    /// The error it belongs to: the offer shows only while sendError still says this.
    let why: String
    let target: Target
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
        await post(text, files, busy: busy, steer: steer, dropLost: dropLost)
    }

    /// Sends words and files that already left the box: a send, or Retry on a failed row.
    /// [talk]: Retry's own mode; a send takes the composer's.
    private func post(_ text: String, _ files: [Attachment], busy: Bool, steer: Bool = false, dropLost: Bool = false, talk: Bool? = nil) async {
        sendError = nil
        lostFile = nil
        let loss = dropLost ? "drop" : nil
        // Just talk starts no turn, so it never waits behind one
        let talk = talk ?? (shared && justTalk)
        if busy && !talk {
            let id = PendingQueue.newId()
            let when = steer ? "steer" : "queue"
            transcript = TranscriptReducer.sent(transcript, PendingQueue.item(id, text: text, attachments: files, whenBusy: when, at: nowMs()))
            // kept so Edit on its row can put the files back (Android: edit only what this app can put back whole)
            if !files.isEmpty { queuedFiles[id] = files }
            let r = try? await client.send(sessionId, SendInput(text: text, attachments: files.isEmpty ? nil : files, whenBusy: when, pendingId: id, attachmentLoss: loss))
            transcript = TranscriptReducer.answered(transcript, id, r)
            if r == nil { queuedFiles[id] = nil; restore(text, files, "Could not queue the message.", steer: steer) }
            return
        }
        let sent = Outgoing(sessionId: sessionId, text: text, files: files, known: Set(transcript.messages.map(\.id)))
        let after = TranscriptReducer.reloadAfter(transcript)
        outgoing = sent
        do {
            var input = SendInput(text: text, attachments: files.isEmpty ? nil : files, attachmentLoss: loss)
            if talk { input.justTalk = true }
            let r = try await client.send(sessionId, input)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            await acknowledged(r, sent, after: after, talk: talk)
        } catch {
            if outgoing == sent { outgoing = nil }
            let words = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            // "Send without it" sends the box, so it is offered only when the message went back there
            if restore(text, files, words, talk: talk) { lostFile = Attach.lostWords(words) }
        }
    }

    /// The hub took an idle send: its stored copy (by id, in this chat) ends the bubble. When the socket
    /// never brings it, the messages since the send are read once after a short wait; still none, it stays
    /// as a failed row. The message is never sent again on its own.
    private func acknowledged(_ r: SendResult, _ mine: Outgoing, after: Int64?, talk: Bool) async {
        // its copy came first and a newer send is on screen now: that one is not touched
        guard outgoing == mine else { return }
        // the session was busy after all: the queue shows it
        if r.queued { outgoing = nil; return }
        if let id = r.messageId {
            outgoing?.messageId = id
            // its event came before the answer
            if transcript.messages.contains(where: { $0.id == id }) { outgoing = nil; return }
        }
        guard let sent = outgoing else { return }
        try? await Task.sleep(for: SendFlow.echoWait)
        guard outgoing == sent else { return }
        // from before the send, so a copy the socket missed is found even when a reply came after it
        if let after, let fetched = try? await client.messages(sessionId, afterSeq: after, trim: true) {
            transcript = TranscriptReducer.merge(transcript, fetched)
        } else {
            await catchUp()
        }
        guard outgoing == sent else { return }
        outgoing = nil
        if !transcript.messages.contains(where: { sent.isAnswered(by: $0) }) { failed.append(SendFlow.unconfirmed(sent, justTalk: talk)) }
    }

    /// Retry on a failed row: the same words and files go again, only on this tap.
    func retryFailed(_ f: FailedSend, busy: Bool) async {
        failed.removeAll { $0.id == f.id }
        await post(f.text, f.files, busy: busy, steer: f.steer, talk: f.justTalk)
    }

    /// Edit on a failed row: its words and files join the box, as Edit on a message does.
    func editFailed(_ f: FailedSend) {
        failed.removeAll { $0.id == f.id }
        draft = draft.isEmpty ? f.text : f.text + "\n" + draft
        files = f.files + files
    }

    func discardFailed(_ f: FailedSend) { failed.removeAll { $0.id == f.id } }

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

    /// A failed send goes back into the box only while it is still empty; else it stays as its own row,
    /// never merged into what was typed since. True when it went back into the box.
    @discardableResult private func restore(_ text: String, _ files: [Attachment], _ why: String, talk: Bool = false, steer: Bool = false) -> Bool {
        guard SendFlow.restoresInline(draft: draft, files: self.files) else {
            failed.append(FailedSend(text: text, files: files, why: why, justTalk: talk, steer: steer))
            return false
        }
        draft = text
        self.files = files
        sendError = why
        return true
    }

    func stop() async {
        do { try await client.abort(sessionId) } catch { sendError = error.localizedDescription }
    }

    /// Retry: the hub drops `user` and what came after it, and its words and files go again (Android retryFrom).
    func retry(_ user: Message, busy: Bool) async {
        if let why = SessionActions.retryRefusal(transcript.messages) { sendError = why; return }
        holds += 1
        defer { holds -= 1 }
        guard let text = await words(of: user) else { return }
        // before the rewind: a file a trimmed page left out is read from the message the rewind drops;
        // one that cannot be read stops it, so the turn is never replaced without its files
        guard let files = await attachments(of: user) else { return }
        guard await rewind(before: user, busy: busy) else { return }
        let sent = Outgoing(sessionId: sessionId, text: text, files: files, known: Set(transcript.messages.map(\.id)))
        let after = TranscriptReducer.reloadAfter(transcript)
        outgoing = sent
        do {
            let r = try await client.send(sessionId, SendInput(text: text, attachments: files.isEmpty ? nil : files))
            await acknowledged(r, sent, after: after, talk: false)
        } catch {
            if outgoing == sent { outgoing = nil }
            // the old turn is gone on the hub: keep the words
            let words = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            restore(text, files, words + (SendFlow.restoresInline(draft: draft, files: self.files) ? " Your message is back in the box." : ""))
        }
    }

    /// Edit: the hub drops `user` and what came after it, and its words and files come back to the composer (the web's Turn.tsx edit).
    /// [textOnly]: the owner chose to edit the words without files that could not be read back.
    func edit(_ user: Message, busy: Bool, textOnly: Bool = false) async {
        // kept in memory until the words are back in the box (HubModel.chat lets clean chats go)
        holds += 1
        defer { holds -= 1 }
        guard let text = await words(of: user) else { return }
        var files: [Attachment] = []
        if !textOnly {
            guard let read = await attachments(of: user) else { return }
            files = read
        }
        guard await rewind(before: user, busy: busy) else { return }
        draft = draft.isEmpty ? text : text + "\n" + draft
        self.files = files + self.files
    }

    /// "Edit text only" after a file could not be read back.
    func editTextOnly(_ t: TextOnly, busy: Bool) async {
        textOnly = nil
        switch t.target {
        case .turn(let m): await edit(m, busy: busy, textOnly: true)
        case .queued(let q): await unqueue(q, edit: true, textOnly: true)
        }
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
    /// Nil (sendError says why, with Edit text only) when one cannot be read: nothing was changed then.
    private func attachments(of m: Message) async -> [Attachment]? {
        let c = client
        do {
            return try await SendFlow.attachments(of: m) { try await c.blockData($0) }
        } catch {
            let name = (error as? UnreadableFile)?.name ?? "a file"
            let why = "Could not read \(name) back from the hub, so nothing was changed."
            let text = m.content.visibleText
            offerTextOnly(why + (SendFlow.offersTextOnly(text) ? " Try again, or edit the text only." : " Try again."), .turn(m), text: text)
            return nil
        }
    }

    /// The whole words of a message; a text block a trimmed page cut is read back. Nil (sendError says why)
    /// when it cannot be: nothing was changed then.
    private func words(of m: Message) async -> String? {
        let c = client
        do {
            return try await SendFlow.text(of: m) { try await c.blockData($0) }
        } catch {
            sendError = "Could not read the whole message back from the hub, so nothing was changed. Try again."
            return nil
        }
    }

    /// [text]: the words that would go back; with none, only the error shows.
    private func offerTextOnly(_ why: String, _ target: TextOnly.Target, text: String) {
        sendError = why
        textOnly = SendFlow.offersTextOnly(text) ? TextOnly(why: why, target: target) : nil
    }

    /// Send on a message Stop held: it runs next (web sendHeld).
    func sendHeld(_ item: QueuedMessage) async {
        do { try await client.sendQueued(sessionId, pendingId: item.id) } catch { sendError = error.localizedDescription }
    }

    /// Takes a waiting message off; [edit] puts its words and files back in the composer. A message with
    /// files this device does not hold stays queued unless the owner chose [textOnly].
    func unqueue(_ item: QueuedMessage, edit: Bool, textOnly: Bool = false) async {
        holds += 1
        defer { holds -= 1 }
        let files = edit && !textOnly ? SendFlow.queuedFiles(item, held: queuedFiles[item.id]) : []
        guard let files else {
            let words = SendFlow.offersTextOnly(item.text) ? "Edit the text only, or take it off with x." : "Take it off with x to drop it."
            offerTextOnly("This message's files are not on this device, so it stays queued. " + words, .queued(item), text: item.text)
            return
        }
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
        queuedFiles[item.id] = nil
        if edit {
            draft = draft.isEmpty ? item.text : draft + "\n" + item.text
            self.files += files
        }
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
