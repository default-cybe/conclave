package dev.conclave.app.ui.chat

import androidx.lifecycle.viewModelScope
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ComposerDraft
import dev.conclave.app.ui.common.EXPIRED
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.conversation.attachmentsOf
import dev.conclave.client.ConclaveApiException
import dev.conclave.app.ui.conversation.MemoryMode
import dev.conclave.app.ui.conversation.memoryPatch
import dev.conclave.client.logic.AgentResults
import dev.conclave.client.logic.Asks
import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.ChatItem
import dev.conclave.client.logic.ChatItems
import dev.conclave.client.logic.DraftStore
import dev.conclave.client.logic.ModelRefs
import dev.conclave.client.logic.PendingQueue
import dev.conclave.client.logic.SessionModes
import dev.conclave.client.logic.ShareIn
import dev.conclave.client.logic.Transcript
import dev.conclave.client.logic.RunReducer
import dev.conclave.client.logic.TranscriptReducer
import dev.conclave.client.logic.Unread
import dev.conclave.client.model.ApprovalResponse
import dev.conclave.client.model.Attachment
import dev.conclave.client.model.ChatSettingsPatch
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.McpStatus
import dev.conclave.client.model.ModeConfig
import dev.conclave.client.model.Message
import dev.conclave.client.model.MessageKind
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.QueuedMessage
import dev.conclave.client.model.Role
import dev.conclave.client.model.SecondOpinionInput
import dev.conclave.client.model.SendInput
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.SessionMode
import dev.conclave.client.model.SessionPatch
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.SwitchEstimate
import dev.conclave.client.model.ThinkingLevel
import dev.conclave.client.model.WorkflowRun
import dev.conclave.client.model.visibleText
import dev.conclave.client.moveToHub
import dev.conclave.client.workflowRuns
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class ChatViewModel(hub: HubRepository, val sessionId: String, drafts: DraftStore) : HubViewModel(hub) {
    private val transcript = MutableStateFlow(Transcript(sessionId))
    private val _session = MutableStateFlow(hub.sessions.value.firstOrNull { it.id == sessionId })
    val session: StateFlow<Session?> = _session

    val loading = MutableStateFlow(true)
    val error = MutableStateFlow<String?>(null)

    /** Composer draft lives here so it survives configuration changes, and on disk ([DraftStore]) so it survives Android closing the app. */
    val draft = MutableStateFlow("")
    val attachments = MutableStateFlow<List<Attachment>>(emptyList())
    private val saved = ComposerDraft(viewModelScope, drafts, sessionId, draft, attachments, _session.map { it?.isIncognito }) { say(it) }

    /** Comments on diff lines, in the tray over the composer (LineComments.kt). */
    val comments = dev.conclave.client.logic.SessionComments(viewModelScope, drafts, sessionId, incognito = _session.map { it?.isIncognito })

    /** Send to agent: the tray's comments as one message, queued while a turn runs. */
    fun sendComments(busy: Boolean) {
        action { comments.send { text -> hub.api { it.send(sessionId, SendInput(text = text, whenBusy = if (busy) "queue" else null)) } } }
    }
    val sending = MutableStateFlow(false)

    /** A file the hub could not read: its words, while the owner chooses to send without it. */
    val lossAsk = MutableStateFlow<String?>(null)

    /** The message [lossAsk] is about: Send without it sends this one, never the box as it is now. */
    private var lossFor: PendingQueue.Unsent? = null

    /** Sends the hub refused while the box held newer typing: each waits whole over the box. */
    val unsent = MutableStateFlow<List<PendingQueue.Unsent>>(emptyList())

    val items: StateFlow<List<ChatItem>> = transcript
        .map { ChatItems.build(it.messages) }
        .flowOn(Dispatchers.Default)
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    /** Tool results, progress and pending cards: everything the list needs besides items. */
    val live: StateFlow<Transcript> = transcript

    /** The session's workflow runs, newest first, kept live from workflow.run events: its Workflow rows and its running tasks. */
    val runs = MutableStateFlow<List<WorkflowRun>>(emptyList())

    val running: StateFlow<Boolean> = combine(_session, transcript) { s, t ->
        s?.status == SessionStatus.RUNNING || t.runningTools.isNotEmpty()
    }.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    /** What you sent while it works, in the order it will run, until each turn takes it (docs/design/CHAT-AND-MOTION.md 2.11). */
    val pending: StateFlow<List<QueuedMessage>> = transcript
        .map { it.pending }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    /** The files this app sent with a waiting message, so its bubble shows the pictures before the hub has stored them. */
    val previews = MutableStateFlow<Map<String, List<Attachment>>>(emptyMap())

    init {
        // a queue event, a load or the message that took one: files of messages no longer waiting (ran or left) go
        // checked against the transcript now, not the list emitted, so a send made since keeps its files
        viewModelScope.launch { pending.collect { previews.update { m -> PendingQueue.livePreviews(m, transcript.value.pending) } } }
    }

    /** /btw answers over the composer (web BtwCards). */
    val btws = MutableStateFlow<List<PendingQueue.BtwCard>>(emptyList())
    private var btwSeq = 0

    /** Resumed on screen (ChatScreen sets it): only then, with the app in front, a reply that came counts as seen. */
    val onScreen = MutableStateFlow(false)

    /** A load of its messages landed: before, or after a failed one, nothing of the reply shows to be seen. */
    private var shown = false

    init {
        // Subscribe first so nothing streamed during the initial load is lost.
        viewModelScope.launch {
            hub.events.collect { e -> onEvent(e) }
        }
        // its approvals, its subagents' and workflow agents': as the hub's list says, read again after a gap too
        viewModelScope.launch {
            hub.approvals.collect { list -> transcript.update { it.copy(approvals = Asks.of(list, sessionId)) } }
        }
        load()
        // on screen again: what came meanwhile is seen, and a reply still streaming reads again (its text did not come while hidden)
        viewModelScope.launch {
            var back = false
            combine(onScreen, hub.visible) { a, b -> a && b }.distinctUntilChanged().collect { shown ->
                if (!shown) return@collect
                _session.value?.let { seen(it) }
                if (back && _session.value?.status == SessionStatus.RUNNING) load(quiet = true)
                back = true
            }
        }
    }

    override fun onCleared() {
        saved.flush()
        super.onCleared()
    }

    private fun onEvent(e: EngineEvent) {
        when (e) {
            is EngineEvent.SessionUpdated -> if (e.session.id == sessionId) {
                _session.value = e.session
                seen(e.session)
            }
            is EngineEvent.SessionDeleted -> if (e.sessionId == sessionId) {
                saved.forget()
                error.value = "This chat was deleted"
            }
            // moved to another device or folder: the session (and the move line in the transcript) come again
            is EngineEvent.SessionMoved -> if (e.sessionId == sessionId) load(quiet = true)
            // the hub could not replay what was missed: the newest page replaces the history, on a retry too (a config change reads nothing here)
            is EngineEvent.Resync -> {
                // an older page asked before the gap may hold what was deleted meanwhile
                olderLoad?.cancel()
                transcript.update { TranscriptReducer.gap(it) }
                load(quiet = true)
            }
            is EngineEvent.WorkflowRunUpdated -> if (e.run.sessionId == sessionId) runs.update { RunReducer.upsertRun(it, e.run, sessionId) }
            else -> Unit
        }
        // an approval or a question shows here when this session or one under it asks (Asks.kt); the reducer decides
        if (e.sessionKey == sessionId || Asks.isAskEvent(e)) {
            transcript.update { TranscriptReducer.apply(it, e) }
        }
    }

    fun load(quiet: Boolean = false) {
        viewModelScope.launch {
            if (!quiet) loading.value = true
            // after a gap: what it held when it asked, so the newest page replaces the history but keeps what changed meanwhile
            val before = transcript.value.takeIf { it.stale }?.messages?.associateBy { it.id }
            try {
                val s = hub.api { it.getSession(sessionId) }
                _session.value = s
                // after a reconnect: what is new, and the reply that was still streaming (it may have ended meanwhile)
                val after = if (quiet) TranscriptReducer.reloadAfter(transcript.value) else null
                val askedAt = System.currentTimeMillis()
                val version = transcript.value.queueVersion
                // the newest page, light (a 90 MB chat of screenshots ended the app); older pages come on scroll (loadOlder)
                val msgs = hub.api { it.messages(sessionId, afterSeq = after, limit = if (after == null) TranscriptReducer.PAGE else null, trim = true) }
                transcript.update { TranscriptReducer.loaded(it, msgs, paged = after == null, before = before, idle = s.status == SessionStatus.IDLE) }
                // seen once the reply shows, not when only the session came
                shown = true
                seen(s)
                // what waits while it works; a hub from before the queue has none to say
                runCatching { hub.api { it.queue(sessionId) } }.getOrNull()?.let { list ->
                    transcript.update { TranscriptReducer.loadedQueue(it, list, askedAt, version) }
                }
                val todos = runCatching { hub.api { it.todos(sessionId) } }.getOrNull()
                val questions = runCatching { hub.api { it.questions() } }.getOrNull()?.let { Asks.of(it, sessionId) }
                runCatching { hub.api { it.workflowRuns(sessionId = sessionId, limit = 50) } }.getOrNull()?.let { runs.value = it }
                // the sessions under it, for its subagent rows: the list holds top-level sessions only (its newest 500)
                runCatching { hub.api { it.listSessions(parentId = sessionId, limit = 500) } }.getOrNull()?.forEach { hub.putSession(it) }
                transcript.update { t ->
                    t.copy(
                        todos = todos ?: t.todos,
                        // the hub's list now; a later read comes through the collector in init
                        approvals = Asks.of(hub.approvals.value, sessionId),
                        questions = questions ?: t.questions,
                    )
                }
                error.value = null
            } catch (e: Exception) {
                // deleted during the gap: as when the deletion comes live
                if (before != null && (e as? ConclaveApiException)?.status == 404) onEvent(EngineEvent.SessionDeleted(sessionId)) else error.value = errorText(e)
            } finally {
                loading.value = false
            }
        }
    }

    private var olderLoad: Job? = null

    /** Scrolled to the top: the page before the first message held, one read at a time. */
    fun loadOlder() {
        if (olderLoad?.isActive == true) return
        val before = TranscriptReducer.olderBefore(transcript.value) ?: return
        olderLoad = action {
            val page = hub.api { it.messages(sessionId, beforeSeq = before, limit = TranscriptReducer.PAGE, trim = true) }
            transcript.update { TranscriptReducer.olderPage(it, page) }
        }
    }

    /** Open here: a reply that came clears its bold title in the lists, on the hub so the web agrees (logic/Unread.kt). */
    private fun seen(s: Session) {
        if (!Unread.marksSeen(s, shown && onScreen.value && hub.visible.value)) return
        viewModelScope.launch { runCatching { hub.api { it.markSeen(sessionId) } } }
    }

    fun send() = send(held = null)

    /** Sends the box, or [held] as it went (a held message, or the one a loss choice is about). */
    private fun send(held: PendingQueue.Unsent?, loss: String? = null) {
        val text = held?.text ?: draft.value.trim()
        val files = held?.files ?: attachments.value
        if (text.isEmpty() && files.isEmpty()) return
        // /btw: a side question, never the turn or the queue; the answer shows as a line
        val btw = if (held == null && files.isEmpty()) PendingQueue.btwQuestion(text) else null
        if (btw != null) {
            draft.value = ""
            askBtw(btw)
            return
        }
        // a /btw with files never reaches the turn as a message
        PendingQueue.asideRefusal(text, files.size)?.let { return say(it) }
        // a turn runs or waits on you: the message shows at once, Queued, until its turn takes it
        val status = _session.value?.status
        if (running.value || status == SessionStatus.WAITING_APPROVAL || status == SessionStatus.WAITING_INPUT) return sendQueued(text, files, held = held)
        // a held one leaves the cards while it goes; from the box it stays there until the hub takes it
        val wasHeld = held != null && held in unsent.value
        if (held != null) unsent.update { it - held }
        val u = held ?: PendingQueue.Unsent(text, files)
        sending.value = true
        viewModelScope.launch {
            try {
                val busy = running.value
                hub.api {
                    it.send(sessionId, SendInput(text = text, attachments = files.ifEmpty { null }, whenBusy = if (busy) "queue" else null, attachmentLoss = loss))
                }
                // only what went leaves the box: words typed while it was on its way stay
                if (PendingQueue.isSent(draft.value, attachments.value, u)) {
                    draft.value = ""
                    attachments.value = emptyList()
                }
            } catch (e: Exception) {
                val msg = errorText(e)
                val back = if (wasHeld) giveBack(u) else ""
                // the hub will not drop a file on its own: the choice is the owner's, about this message only
                val lost = Attach.lostWords(msg)
                if (lost != null) {
                    lossFor = u
                    lossAsk.value = lost
                } else {
                    say(msg + back)
                }
            } finally {
                sending.value = false
            }
        }
    }

    /** The owner chose to send the message without the file the hub could not read. */
    fun sendWithoutLost() {
        lossAsk.value = null
        // only the message the hub refused goes, never what was typed since
        lossFor?.let { send(held = it, loss = "drop") }
        lossFor = null
    }

    fun dismissLossAsk() {
        lossAsk.value = null
        lossFor = null
    }

    /** Send a held message again, as it went. */
    fun resendUnsent(u: PendingQueue.Unsent) = send(held = u)

    /** A held message into the box, after what is typed there (as Edit on a waiting one). */
    fun editUnsent(u: PendingQueue.Unsent) {
        unsent.update { it - u }
        draft.value = PendingQueue.editInto(draft.value, u.text)
        attachments.update { it + u.files }
    }

    fun dropUnsent(u: PendingQueue.Unsent) = unsent.update { it - u }

    /** A send that did not go comes back whole (PendingQueue.restore): the line that says where. */
    private fun giveBack(u: PendingQueue.Unsent): String {
        val (t, f, held) = PendingQueue.restore(draft.value, attachments.value, unsent.value, u)
        draft.value = t
        attachments.value = f
        unsent.value = held
        return if (held.isEmpty() || held.last() !== u) " Your message is back in the box." else " Your message waits over the box."
    }

    /** A side question: its card shows at once and gets the answer, or goes with a line when the hub refuses. */
    private fun askBtw(question: String) {
        val id = "btw${++btwSeq}"
        btws.update { it + PendingQueue.BtwCard(id, question) }
        viewModelScope.launch {
            try {
                val a = hub.api { it.btw(sessionId, question) }.answer
                btws.update { l -> l.map { if (it.id == id) it.copy(answer = a.ifEmpty { "(no answer)" }) else it } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                btws.update { l -> l.filterNot { it.id == id } }
                say(errorText(e))
            }
        }
    }

    fun dismissBtw(id: String) = btws.update { l -> l.filterNot { it.id == id } }

    /** Steer: the box's words join the running turn at its next step (web Composer, whenBusy steer). */
    fun steer() {
        val text = draft.value.trim()
        val files = attachments.value
        if (text.isEmpty() && files.isEmpty()) return
        // not running, or a /btw side question: the usual send routes it
        if (!PendingQueue.steers(text, running.value)) return send()
        sendQueued(text, files, "steer")
    }

    private fun sendQueued(text: String, files: List<Attachment>, whenBusy: String = "queue", held: PendingQueue.Unsent? = null) {
        val id = PendingQueue.newId()
        transcript.update { TranscriptReducer.sent(it, PendingQueue.item(id, text, files, whenBusy, System.currentTimeMillis())) }
        if (files.isNotEmpty()) previews.update { it + (id to files) }
        // the box clears in the same frame (a held one: only when the box shows it whole); if the hub refuses, the message comes back whole
        if (held != null) unsent.update { it - held }
        if (held == null || PendingQueue.isSent(draft.value, attachments.value, held)) {
            draft.value = ""
            attachments.value = emptyList()
        }
        viewModelScope.launch {
            val r = try {
                hub.api { it.send(sessionId, PendingQueue.busyInput(id, text, files, whenBusy)) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(errorText(e) + giveBack(PendingQueue.Unsent(text, files)))
                null
            }
            transcript.update { TranscriptReducer.answered(it, id, r) }
            if (r?.queued != true) previews.update { it - id }
        }
    }

    /** Send on one Stop held: the hub runs it in its place, and its session.queue updates the row. */
    fun sendHeld(id: String) = action { hub.api { it.sendQueued(sessionId, id) } }

    /** Edit a waiting message: it comes off the queue and its words (and this app's files) go back in the box. */
    fun editQueued(item: QueuedMessage) {
        // unqueue drops the hub's copy of its files: edit only what this app can put back whole
        val files = previews.value[item.id]
        if (!PendingQueue.canEdit(item, files)) return say("Its files are on the hub only. Remove it and send again instead.")
        val before = transcript.value
        transcript.update { TranscriptReducer.removed(it, item.id) }
        viewModelScope.launch {
            try {
                hub.api { it.unqueue(sessionId, item.id) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // it already ran or left: nothing to edit
                if (e is ConclaveApiException && (e.status == 404 || e.status == 409)) say("That message already started.")
                else {
                    transcript.update { TranscriptReducer.unremoved(it, before, item.id) }
                    files?.let { f -> previews.update { PendingQueue.livePreviews(it + (item.id to f), transcript.value.pending) } }
                    say(errorText(e))
                }
                return@launch
            }
            draft.value = PendingQueue.editInto(draft.value, item.text)
            // held from the tap: a queue event while unqueue was out may have pruned the preview
            files?.let { f -> attachments.update { it + f } }
            previews.update { it - item.id }
        }
    }

    /** Edit a sent message (web Turn.tsx): the hub keeps what came before it, and its words go back in the box. */
    fun editSent(message: Message) = action {
        val s = hub.api { it.rewind(sessionId, message.seq - 1) }
        _session.value = s
        transcript.value = Transcript(sessionId)
        load(quiet = true)
        // what you typed meanwhile stays; the edited words join it
        draft.value = PendingQueue.editInto(draft.value, message.content.visibleText())
    }

    /** Take a waiting message off before it runs. It leaves at once; if the hub refuses, it comes back and a line says why. */
    fun removeQueued(id: String) {
        val before = transcript.value
        // held from the tap: leaving the list prunes its preview, and a refused remove brings it back
        val files = previews.value[id]
        transcript.update { TranscriptReducer.removed(it, id) }
        viewModelScope.launch {
            try {
                hub.api { it.unqueue(sessionId, id) }
                previews.update { it - id }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // its turn started (it is in the transcript now), or it is gone already
                if (e is ConclaveApiException && (e.status == 404 || e.status == 409)) return@launch
                transcript.update { TranscriptReducer.unremoved(it, before, id) }
                files?.let { f -> previews.update { PendingQueue.livePreviews(it + (id to f), transcript.value.pending) } }
                say(errorText(e))
            }
        }
    }

    /** The checkpoints the hub took before file edits, newest first (Checkpoints in the session sheet). */
    val checkpoints = kotlinx.coroutines.flow.MutableStateFlow<List<dev.conclave.client.model.Checkpoint>?>(null)

    fun loadCheckpoints() = action { checkpoints.value = hub.api { it.checkpoints(sessionId) }.sortedByDescending { it.createdAt } }

    /** "Restore files only": the files go back to the checkpoint, every message stays (web ContextPanel). */
    fun restoreFiles(checkpointId: String) = action("Files restored. The chat is unchanged.") { hub.api { it.restoreCheckpoint(sessionId, checkpointId) } }

    /** The session as Markdown or JSON, for the share sheet (/export [md|json] and Share as Markdown). */
    fun export(format: String = "md", onReady: (String, String) -> Unit) = action {
        val r = hub.api { it.exportSession(sessionId, format) }
        onReady(r.filename.ifBlank { "session.$format" }, r.content)
    }

    /**
     * One of the hub's "/" commands ("/compact", "/model opus", a custom
     * one): the hub runs it, and what it says comes back as a line. On a
     * failure the words go back in the box.
     */
    fun runCommand(line: String) {
        val text = line.trim()
        if (text.isEmpty() || sending.value) return
        draft.value = ""
        sending.value = true
        viewModelScope.launch {
            try {
                val r = hub.api { it.command(sessionId, text) }
                r.output?.trim()?.ifEmpty { null }?.let { say(it) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (draft.value.isEmpty()) draft.value = text
                say(errorText(e))
            } finally {
                sending.value = false
            }
        }
    }

    /** Under what the hub reads in one message (Attach.refusal): the composer says so before it gets here, this keeps it true. */
    fun addAttachment(a: Attachment) = attachments.update { if (Attach.refusal(it, a) == null) it + a else it }
    fun removeAttachment(a: Attachment) = attachments.update { list -> list.filterNot { it === a } }

    /** Text and files shared from another app into this session, once its saved draft is read so neither is lost; the line for files left out, or null. */
    suspend fun addShared(text: String, files: List<Attachment>): String? {
        saved.ready.first { it }
        draft.value = ShareIn.draft(draft.value, text)
        val (all, refused) = ShareIn.merge(attachments.value, files)
        attachments.value = all
        return refused
    }

    fun stop() = action { hub.api { it.abort(sessionId) } }

    /** Whether it went through; false (said why) when the request failed and the prompt stays. */
    fun resolveApproval(id: String, response: ApprovalResponse) = attempt {
        val taken = hub.resolveApproval(id, response)
        transcript.update { t -> t.copy(approvals = t.approvals.filterNot { it.id == id }) }
        if (!taken) say(EXPIRED)
    }

    fun answer(questionId: String, answers: Map<String, String>) = attempt {
        val taken = hub.answerQuestion(questionId, answers)
        transcript.update { t -> t.copy(questions = t.questions.filterNot { it.id == questionId }) }
        if (!taken) say(EXPIRED)
    }

    fun secondOpinion(message: Message, reviewer: String) = action("Asked ${reviewer.substringAfter('/')}") {
        hub.api { it.secondOpinion(sessionId, SecondOpinionInput(reviewer = reviewer, messageId = message.id)) }
    }

    /** /fork: the whole session, opened. */
    fun forkNow(onForked: (String) -> Unit) = action { onForked(hub.api { it.forkSession(sessionId) }.id) }

    fun fork(message: Message, onForked: (String) -> Unit) = action {
        val s = hub.api { it.forkSession(sessionId, fromSeq = message.seq) }
        onForked(s.id)
    }

    fun rewind(message: Message, restoreFiles: Boolean) = rewindTo(message.seq, restoreFiles)

    /** Keeps the messages up to [seq] (/rewind sends the last prompt's seq - 1, Slash.rewindSeq). */
    fun rewindTo(seq: Long, restoreFiles: Boolean = false) = action("Rewound") {
        rewound(hub.api { it.rewind(sessionId, seq, restoreFiles) })
    }

    /** The hub cut the history (a rewind, or Restore in the session panel): load it all again. */
    fun rewound(s: dev.conclave.client.model.Session) {
        _session.value = s
        transcript.update { TranscriptReducer.rewound(it) }
        load(quiet = true)
    }

    /** A switch waiting on the owner's choice: the price step (SwitchSheet, docs/DESIGN.md 44). */
    data class SwitchStep(val model: String, val estimate: SwitchEstimate)

    val switchStep = MutableStateFlow<SwitchStep?>(null)

    /** A model picked for this session: a big chat shows the price first; anything else switches at once with the full history. */
    fun pickModel(model: String) = action {
        if (model == _session.value?.model) return@action
        val estimate = try {
            hub.api { it.switchEstimate(sessionId, model) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null // an older hub: switch as before
        }
        if (estimate?.confirm == true) switchStep.value = SwitchStep(model, estimate) else switchTo(model, brief = false)
    }

    /** Switch the model; [brief] is the short handover the owner picked. */
    fun switchTo(model: String, brief: Boolean) = action("Switched to ${ModelRefs.displayName(model)}${if (brief) " with a short handover" else ""}") {
        switchStep.value = null
        _session.value = hub.api { it.handoff(sessionId, model, brief) }
    }

    /** One second opinion from [model] instead of a switch: the current model and its cache stay. */
    fun askOnce(model: String) = action("Asked ${ModelRefs.displayName(model)} once") {
        switchStep.value = null
        hub.api { it.secondOpinion(sessionId, SecondOpinionInput(reviewer = model, includeTranscript = true)) }
    }

    /** A mode change sends the mode's defaults (jurors, debaters, the loop's check) where the session has none yet (web modePatch). */
    fun setMode(mode: SessionMode) = patch(SessionPatch(mode = mode, modeConfig = SessionModes.config(mode, _session.value?.modeConfig)))
    fun setAgent(agent: String) = patch(SessionPatch(agent = agent))

    /** /jury and /debate with a question: the mode first, then the question goes as a message (web runBuiltin). */
    fun modeThenAsk(mode: SessionMode, question: String) = action {
        _session.value = hub.api { it.updateSession(sessionId, SessionPatch(mode = mode, modeConfig = SessionModes.config(mode, _session.value?.modeConfig))) }
        if (question.isNotEmpty()) {
            draft.value = question
            send()
        }
    }

    /** The jurors, debaters or loop check of Jury, Debate and Loop (ModeSetupSheet). */
    fun setModeConfig(cfg: ModeConfig) = patch(SessionPatch(modeConfig = cfg))

    /** The memory chip: Use and save, Use only, or Off (web memoryPatch). */
    fun setMemory(m: MemoryMode) = patch(SessionPatch(chat = memoryPatch(m)))
    fun setPermissionMode(mode: PermissionMode) = patch(SessionPatch(permissionMode = mode))

    /** Effort for this session (chat.thinking); null goes back to the agent's level. */
    fun setEffort(level: ThinkingLevel?) =
        patch(SessionPatch(chat = if (level == null) ChatSettingsPatch(agentThinking = true) else ChatSettingsPatch(thinking = level)))

    /** Cyber access for this session (chat.cyber); null goes back to Default, which sends nothing. */
    fun setCyber(program: String?) =
        patch(SessionPatch(chat = if (program == null) ChatSettingsPatch(defaultCyber = true) else ChatSettingsPatch(cyber = program)))

    /** Same model for all work (chat.sameModel): hand-offs from this session run on its model. */
    fun setSameModel(on: Boolean) {
        patch(SessionPatch(chat = ChatSettingsPatch(sameModel = on)))
    }

    /** Security (chat.security): the hub swaps in the security agent, and back when off. */
    fun setSecurity(on: Boolean) {
        patch(SessionPatch(chat = ChatSettingsPatch(security = on)))
    }

    /** The hub's connected MCP servers for the Connectors sheet; empty when the hub refuses the list (a member). */
    val connectors = MutableStateFlow<List<McpStatus>?>(null)

    fun loadConnectors() {
        viewModelScope.launch {
            connectors.value = runCatching { hub.api { it.mcp() } }.getOrDefault(emptyList()).filter { it.status == "connected" }
        }
    }

    /** Servers whose tools this session leaves out (meta.mcpOff); an empty list turns all back on. */
    fun setMcpOff(off: List<String>) = patch(SessionPatch(mcpOff = off))

    /** The Security lane (web LaneChip); the hub takes it only with Security on. */
    fun setLane(lane: String) = patch(SessionPatch(lane = lane))

    /** Ultra: the agent plans and runs workflows for real tasks (docs/WORKFLOWS.md). The hub refuses it on chats. */
    fun setUltra(on: Boolean) = patch(SessionPatch(ultra = on))
    fun togglePin() = patch(SessionPatch(pinned = !(_session.value?.pinned ?: false)))
    fun rename(title: String) = patch(SessionPatch(title = title))
    fun archive() = patch(SessionPatch(archived = true))

    fun delete(onDeleted: () -> Unit) = action {
        hub.api { it.deleteSession(sessionId) }
        saved.forget()
        hub.sessions.update { list -> list.filterNot { it.id == sessionId } }
        onDeleted()
    }

    private fun patch(p: SessionPatch) = action {
        _session.value = hub.api { it.updateSession(sessionId, p) }
    }

    fun compact() = action("Compacting") { hub.api { it.compact(sessionId) } }

    /** Move to hub (copy folder): the hub copies the whole folder, then the session runs there; progress lands in the session. */
    fun moveToHub() = action("Copying the folder to the hub") { hub.api { it.moveToHub(sessionId) } }

    /** Move to Chat: the session becomes a chat and opens where chats are. */
    fun moveToChat() = patch(SessionPatch(kind = SessionKind.CHAT))

    /** /design: the direction UI changes take; null clears it (web DesignSheet). */
    fun setDesign(direction: String?, url: String?, image: kotlinx.serialization.json.JsonElement?) =
        action(dev.conclave.client.logic.DesignDirections.savedWords(direction)) { _session.value = hub.api { it.setDesign(sessionId, direction, url, image) } }

    /** Move to main list: delegated work becomes a normal session of its kind; its parentId stays (docs/DESIGN.md 43). */
    fun moveToMainList() = action("Moved to the main list.") {
        _session.value = hub.api { it.moveToMainList(sessionId) }
    }

    /** Retry the last turn: the hub drops it, and your last message goes again. */
    fun retryLast() = action {
        check(dev.conclave.client.logic.NextModel.providerFailure(transcript.value.messages) == null) { "Use Retry with another model. Replaying this turn could repeat completed operations." }
        val user = transcript.value.messages.lastOrNull { it.role == Role.USER && it.kind == MessageKind.NORMAL && !ChatItems.isToolResultsOnly(it) && !AgentResults.isContextOnly(it) } ?: return@action
        retryFrom(user)
    }

    /** Retry under an earlier turn: the message it answers goes again, and the turns after it leave. [first]: the turn's first message. */
    fun retryBefore(first: Message) = action {
        check(dev.conclave.client.logic.NextModel.providerFailure(transcript.value.messages) == null) { "Use Retry with another model. Replaying this turn could repeat completed operations." }
        val user = transcript.value.messages.lastOrNull { it.seq < first.seq && it.role == Role.USER && it.kind == MessageKind.NORMAL && !ChatItems.isToolResultsOnly(it) && !AgentResults.isContextOnly(it) } ?: return@action
        retryFrom(user)
    }

    private suspend fun retryFrom(user: Message) {
        // before the rewind: a file a trimmed page left out is read from the message the rewind drops
        val files = attachmentsOf(hub, user)
        if (running.value) hub.api { it.abort(sessionId) }
        // the hub keeps messages up to the seq it is given and drops the rest
        _session.value = hub.api { it.rewind(sessionId, user.seq - 1) }
        transcript.value = Transcript(sessionId)
        load(quiet = true)
        hub.api { it.send(sessionId, SendInput(text = user.content.visibleText(), attachments = files.ifEmpty { null })) }
    }

    /** The refused reply sent to the next model: its button reads "Trying" until the hub drops the reply. */
    val nextFor = MutableStateFlow<String?>(null)

    /**
     * "Try the next model" on a refused turn (NextModel): the hub drops the
     * reply and runs the turn on the next model of Refusal fallback. Its
     * notices and the new reply come as events.
     */
    fun tryNextModel(reply: Message) {
        if (nextFor.value == reply.id) return
        nextFor.value = reply.id
        viewModelScope.launch {
            try {
                hub.api { it.tryNextModel(sessionId, reply.id) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                nextFor.value = null
                say(errorText(e))
            }
        }
    }

    /** "Resume now" on a limit notice: try the turn again with the usual resume prompt. */
    fun resumeNow() = action {
        hub.api { it.send(sessionId, SendInput(text = "The usage limit has reset. Continue where you left off.")) }
    }
}
