package dev.conclave.app.ui.conversation

import androidx.lifecycle.viewModelScope
import dev.conclave.app.data.ChatDefaults
import dev.conclave.app.data.CodeDefaults
import dev.conclave.app.data.HubRepository
import dev.conclave.app.data.SettingsStore
import dev.conclave.app.ui.common.ComposerDraft
import dev.conclave.app.ui.common.EXPIRED
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.motion.Motion
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.createRepoSession
import dev.conclave.client.createWorktreeSession
import dev.conclave.client.folderGit
import dev.conclave.client.logic.AgentResults
import dev.conclave.client.logic.Asks
import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.ChatItems
import dev.conclave.client.logic.ChatList
import dev.conclave.client.logic.ChatUnit
import dev.conclave.client.logic.ChatUnits
import dev.conclave.client.logic.DraftStore
import dev.conclave.client.logic.Effort
import dev.conclave.client.logic.IssuePick
import dev.conclave.client.logic.PendingQueue
import dev.conclave.client.logic.ShareIn
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import dev.conclave.client.logic.Transcript
import dev.conclave.client.logic.TranscriptReducer
import dev.conclave.client.logic.Unread
import dev.conclave.client.model.ApprovalResponse
import dev.conclave.client.model.Attachment
import dev.conclave.client.model.ChatSettings
import dev.conclave.client.model.ChatSettingsPatch
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.CreateSessionInput
import dev.conclave.client.model.DocumentBlock
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.ImageBlock
import dev.conclave.client.model.Message
import dev.conclave.client.model.MessageKind
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.QueuedMessage
import dev.conclave.client.model.WorktreeSessionInput
import dev.conclave.client.model.Role
import dev.conclave.client.model.SecondOpinionInput
import dev.conclave.client.model.SendInput
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.SessionPatch
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.ThinkingLevel
import dev.conclave.client.model.visibleText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What you just sent, shown at once until the hub has it (CHAT-AND-MOTION 1.4 Send). */
data class Pending(
    val text: String,
    val attachments: List<Attachment>,
    /** Message ids that existed before the send: the first new user message replaces this. */
    val known: Set<String>,
    /** When it was sent, for "Thinking 4s". */
    val at: Long,
    /** The list key its bubble takes. An edit or retry keeps the key of the message it replaces, so the bubble stays put. */
    val key: String = "u:$at",
    /** It replaces a bubble already on screen: no rise. */
    val inPlace: Boolean = false,
)

/** Hands the first message of a new chat to its thread, so the thread shows it before the hub answers. */
internal object ChatHandoff {
    private val pending = HashMap<String, Pending>()
    private val notes = HashMap<String, Pair<String, String?>>()

    @Synchronized
    fun put(sessionId: String, p: Pending) {
        pending[sessionId] = p
    }

    @Synchronized
    fun take(sessionId: String): Pending? = pending.remove(sessionId)

    /** A line the next screen of [sessionId] shows once ("Branched. The original is in Today."), with the chat Open goes to. */
    @Synchronized
    fun note(sessionId: String, text: String, open: String?) {
        notes[sessionId] = text to open
    }

    @Synchronized
    fun takeNote(sessionId: String): Pair<String, String?>? = notes.remove(sessionId)
}

/**
 * A chat on its way from Home: the chat screen opens at once under a start
 * key ("new-3") with your message and the thinking mark, and binds to the
 * chat once the hub has made it. If you went back meanwhile, nothing moves:
 * the chat just shows up in Recent chats.
 */
internal object ChatStarts {
    const val PREFIX = "new-"

    data class Start(
        val pending: Pending,
        val model: String?,
        /** Set when the hub made the chat. */
        val chatId: String? = null,
        /** Set when making it failed; the words went back into Home's box. */
        val error: String? = null,
    )

    private val _all = MutableStateFlow<Map<String, Start>>(emptyMap())
    val all: StateFlow<Map<String, Start>> = _all

    private var next = 0

    fun isStart(id: String): Boolean = id.startsWith(PREFIX)

    @Synchronized
    fun begin(p: Pending, model: String?): String {
        val key = PREFIX + (++next)
        // a start nobody watches any more (Back, then a new send) is not kept for long
        _all.update { (it + (key to Start(p, model))).entries.toList().takeLast(8).associate { e -> e.key to e.value } }
        return key
    }

    fun created(key: String, chatId: String) = _all.update { m -> m[key]?.let { m + (key to it.copy(chatId = chatId)) } ?: m }

    fun failed(key: String, error: String) = _all.update { m -> m[key]?.let { m + (key to it.copy(error = error)) } ?: m }

    fun done(key: String) = _all.update { it - key }
}

/** The attachments a message was sent with, so Edit and Retry send them again; one a trimmed page left out is read from the hub. */
suspend fun attachmentsOf(hub: HubRepository, m: Message): List<Attachment> = m.content.mapNotNull { b ->
    when (b) {
        is ImageBlock -> hub.blockData(b.data, b.url)?.let { Attachment(mediaType = b.mediaType, data = it, name = "image") }
        is DocumentBlock -> hub.blockData(b.data, b.url)?.let { Attachment(mediaType = b.mediaType, data = it, name = b.title ?: "document") }
        else -> null
    }
}

/** One chat on the Chat tab. */
class ChatThreadViewModel(
    hub: HubRepository,
    private val settings: SettingsStore,
    val sessionId: String,
    drafts: DraftStore,
) : HubViewModel(hub) {
    private val transcript = MutableStateFlow(Transcript(sessionId))
    private val _session = MutableStateFlow(hub.sessions.value.firstOrNull { it.id == sessionId })
    val session: StateFlow<Session?> = _session

    val loading = MutableStateFlow(true)
    val error = MutableStateFlow<String?>(null)
    /** Kept on disk too ([ComposerDraft]), so they survive Android closing the app. */
    val draft = MutableStateFlow("")
    val attachments = MutableStateFlow<List<Attachment>>(emptyList())
    private val saved = ComposerDraft(viewModelScope, drafts, sessionId, draft, attachments, _session.map { it?.isIncognito }) { say(it) }

    /** Comments on diff lines, in the tray over the composer (LineComments.kt). */
    val comments = dev.conclave.client.logic.SessionComments(viewModelScope, drafts, sessionId, incognito = _session.map { it?.isIncognito })

    /** Send to agent: the tray's comments as one message, queued while a turn runs. */
    fun sendComments(busy: Boolean) {
        action { comments.send { text -> hub.api { it.send(sessionId, SendInput(text = text, whenBusy = if (busy) "queue" else null)) } } }
    }

    /** A file the hub could not read: its words, while the owner chooses to send without it. */
    val lossAsk = MutableStateFlow<String?>(null)

    /** The message [lossAsk] is about: Send without it sends this one, never the box as it is now. */
    private var lossFor: PendingQueue.Unsent? = null

    /** Sends the hub refused while the box held newer typing: each waits whole over the box. */
    val unsent = MutableStateFlow<List<PendingQueue.Unsent>>(emptyList())

    /** Messages an edit or retry is replacing: hidden until the hub drops them. */
    private val hidden = MutableStateFlow<Set<String>>(emptySet())

    /** Messages fading out (120ms) before they hide. */
    val leaving = MutableStateFlow<Set<String>>(emptySet())

    /** Second opinions whose Continue and Dismiss were answered. */
    val settledAsides = MutableStateFlow<Set<String>>(emptySet())
    val pending = MutableStateFlow<Pending?>(ChatHandoff.take(sessionId))

    /** When the running turn started, for "Thinking 4s" and the mark's phase. */
    val turnStartedAt = MutableStateFlow<Long?>(pending.value?.at)

    /** What you sent while a reply runs, in the order it will go, until each turn takes it (docs/design/CHAT-AND-MOTION.md 2.11). */
    val queued: StateFlow<List<QueuedMessage>> = transcript
        .map { it.pending }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    /** The files this app sent with a waiting message, so its bubble shows the pictures before the hub has stored them. */
    val previews = MutableStateFlow<Map<String, List<Attachment>>>(emptyMap())

    init {
        // a queue event, a load or the message that took one: files of messages no longer waiting (ran or left) go
        // checked against the transcript now, not the list emitted, so a send made since keeps its files
        viewModelScope.launch { queued.collect { previews.update { m -> PendingQueue.livePreviews(m, transcript.value.pending) } } }
    }

    /** /btw answers over the composer (web BtwCards). */
    val btws = MutableStateFlow<List<PendingQueue.BtwCard>>(emptyList())
    private var btwSeq = 0

    /** Other people are in this chat or invited: Just talk shows (web useSharedChat). */
    val shared = MutableStateFlow(false)

    /** Just talk is on: the next send goes to everyone and starts no AI turn. */
    val justTalk = MutableStateFlow(false)

    /** The model asked for a second opinion, until its aside arrives. */
    val asking = MutableStateFlow<Pair<String, String>?>(null)

    /** When the second opinion was asked, for "Asking Sonnet 5.5 4s". */
    var askedAt: Long = 0L
        private set

    /**
     * How long a reply thought, measured here (request to first text) until
     * the hub stores durationMs on the block when the message ends.
     */
    val thoughtMs = MutableStateFlow<Map<String, Long>>(emptyMap())

    val live: StateFlow<Transcript> = transcript

    /**
     * List keys for messages that took over from what showed before them:
     * your message replaces the bubble shown at send, the reply replaces the
     * thinking line. Same key, so nothing fades in twice and the mark goes on.
     */
    val aliases = MutableStateFlow<Map<String, String>>(emptyMap())

    /** The send whose reply has not started yet. */
    private var awaitingReply: Long? = pending.value?.at

    /** Second opinions and the reply each answers (the hub does not store it on the aside). */
    private val asideTargets = MutableStateFlow<Map<String, String>>(emptyMap())

    val units: StateFlow<List<ChatUnit>> = combine(transcript, hidden, asideTargets) { t, h, a -> ChatUnits.build(t.messages, h, a) }
        .flowOn(Dispatchers.Default)
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val running: StateFlow<Boolean> = _session
        .map { it?.status == SessionStatus.RUNNING }
        .stateIn(viewModelScope, SharingStarted.Eagerly, false)

    /** Resumed on screen (ChatThread sets it): only then, with the app in front, a reply that came counts as seen. */
    val onScreen = MutableStateFlow(false)

    /** A load of its messages landed: before, or after a failed one, nothing of the reply shows to be seen. */
    private var shown = false

    init {
        viewModelScope.launch { hub.events.collect { onEvent(it) } }
        // what waits on you, its own and its subagents': as the hub's list says, read again after a gap too
        viewModelScope.launch { hub.approvals.collect { list -> transcript.update { it.copy(approvals = Asks.of(list, sessionId)) } } }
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

    /** Open and on screen here: a reply that came clears its bold title in the lists, on the hub so the web agrees (logic/Unread.kt). */
    private fun seen(s: Session) {
        if (Unread.marksSeen(s, shown && onScreen.value && hub.visible.value)) viewModelScope.launch { runCatching { hub.api { it.markSeen(sessionId) } } }
    }

    override fun onCleared() {
        saved.flush()
        super.onCleared()
    }

    private fun onEvent(e: EngineEvent) {
        when (e) {
            is EngineEvent.SessionUpdated -> if (e.session.id == sessionId) onSession(e.session)
            is EngineEvent.SessionDeleted -> if (e.sessionId == sessionId) {
                saved.forget()
                error.value = "This chat was deleted. Start a new one from Chats."
            }
            // the hub could not replay what was missed: the newest page replaces the history, on a retry too (a config change reads nothing here)
            is EngineEvent.Resync -> {
                // an older page asked before the gap may hold what was deleted meanwhile
                olderLoad?.cancel()
                transcript.update { TranscriptReducer.gap(it) }
                load(quiet = true)
            }
            is EngineEvent.MessageCreated -> if (e.message.sessionId == sessionId) onMessage(e.message)
            is EngineEvent.MessageDeleted -> if (e.sessionId == sessionId) onDeleted(e.messageId)
            else -> Unit
        }
        if (e is EngineEvent.MessageDelta && e.sessionId == sessionId && e.kind == dev.conclave.client.model.DeltaKind.TEXT && e.messageId !in thoughtMs.value) {
            val msg = transcript.value.messages.firstOrNull { it.id == e.messageId }
            val start = turnStartedAt.value
            if (msg != null && start != null && msg.content.any { it is dev.conclave.client.model.ThinkingBlock }) {
                thoughtMs.update { it + (e.messageId to System.currentTimeMillis() - start) }
            }
        }
        // an approval or a question shows here when this chat or a subagent under it asks (Asks.kt); the reducer decides
        if (e.sessionKey == sessionId || Asks.isAskEvent(e)) transcript.update { TranscriptReducer.apply(it, e) }
    }

    /** The hub started the turn for what is pending (it went running after the send). */
    private var pendingRan = false

    private fun onSession(s: Session, mark: Boolean = true) {
        val was = _session.value?.status
        _session.value = s
        if (mark) seen(s)
        val p = pending.value
        if (s.status == SessionStatus.RUNNING) {
            if (p != null) pendingRan = true
            // what you sent is still on its way: its turn counts from the send, and keeps its keys
            if (was != SessionStatus.RUNNING && turnStartedAt.value == null) startTurn(p?.at ?: System.currentTimeMillis())
            return
        }
        if (s.status != SessionStatus.IDLE && s.status != SessionStatus.ERROR) return
        when {
            // an edit's rewind ends the old turn before the new message goes out: keep waiting
            p != null && !pendingRan -> Unit
            // the turn ended before the hub kept your message (a hook stopped it, or it failed): the words go back in the box
            p != null -> {
                pending.value = null
                pendingRan = false
                turnStartedAt.value = null
                awaitingReply = null
                giveBack(PendingQueue.Unsent(p.text, p.attachments))
            }
            else -> turnStartedAt.value = null
        }
    }

    /**
     * A turn starts: "Thinking 4s" counts from [at], and the reply that
     * answers it takes over the thinking line shown until then (same key).
     */
    private fun startTurn(at: Long) {
        turnStartedAt.value = at
        awaitingReply = at
    }

    private fun onMessage(m: Message) {
        val p = pending.value
        if (m.role == Role.USER && m.kind == MessageKind.NORMAL && p != null && m.id !in p.known && !m.content.all { it is dev.conclave.client.model.ToolResultBlock }) {
            aliases.update { it + (m.id to p.key) }
            pending.value = null
            pendingRan = false
            if (turnStartedAt.value == null) turnStartedAt.value = p.at
        }
        val waiting = awaitingReply
        if (m.role == Role.ASSISTANT && m.kind == MessageKind.NORMAL && waiting != null && pending.value == null) {
            aliases.update { it + (m.id to "r:$waiting") }
            awaitingReply = null
        }
        if (m.role == Role.USER && m.kind == MessageKind.NORMAL && !ChatItems.isToolResultsOnly(m) && p == null) {
            // a queued message goes out: its reply is timed from now
            startTurn(System.currentTimeMillis())
        }
        if (m.kind == MessageKind.ASIDE) {
            asking.value?.let { (target, _) -> asideTargets.update { it + (m.id to target) } }
            asking.value = null
        }
    }

    /**
     * A reply left the chat (Refusal fallback dropped a refused one). In the
     * middle of a turn the thinking line shows again, and the reply that
     * comes next takes it over, as the first one did.
     */
    private fun onDeleted(id: String) {
        if (id !in aliases.value) return
        aliases.update { it - id }
        turnStartedAt.value?.let { awaitingReply = it }
    }

    fun load(quiet: Boolean = false) {
        viewModelScope.launch {
            if (!quiet) loading.value = true
            // after a gap: what it held when it asked, so the newest page replaces the history but keeps what changed meanwhile
            val before = transcript.value.takeIf { it.stale }?.messages?.associateBy { it.id }
            try {
                val s = hub.api { it.getSession(sessionId) }
                onSession(s, mark = false)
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
                // what waits behind the reply; a hub from before the queue has none to say
                runCatching { hub.api { it.queue(sessionId) } }.getOrNull()?.let { list ->
                    transcript.update { TranscriptReducer.loadedQueue(it, list, askedAt, version) }
                }
                // what waits on you: a hook can ask even in a chat, and so can a subagent (Asks.kt)
                val questions = runCatching { hub.api { it.questions() } }.getOrNull()?.let { Asks.of(it, sessionId) }
                // the hub's list now; a later read comes through the collector in init
                transcript.update { t -> t.copy(approvals = Asks.of(hub.approvals.value, sessionId), questions = questions ?: t.questions) }
                // its people: a hub from before shared chats has none to say
                runCatching { hub.api { it.chatParticipants(sessionId) } }.getOrNull()?.let { shared.value = PendingQueue.isShared(it) }
                // opened while a reply runs: time it from the message that asked
                if (s.status == SessionStatus.RUNNING && turnStartedAt.value == null) {
                    val all = transcript.value.messages
                    val asked = all.lastOrNull { it.role == Role.USER && it.kind == MessageKind.NORMAL && !ChatItems.isToolResultsOnly(it) }
                    startTurn(asked?.createdAt?.takeIf { it > 0 }?.coerceAtMost(System.currentTimeMillis()) ?: System.currentTimeMillis())
                    // a reply already under way keeps its own key
                    if (asked != null && all.any { it.role == Role.ASSISTANT && it.kind == MessageKind.NORMAL && it.seq > asked.seq }) awaitingReply = null
                }
                val p = pending.value
                val sent = p?.let { pp ->
                    msgs.firstOrNull { it.role == Role.USER && it.kind == MessageKind.NORMAL && it.id !in pp.known && !ChatItems.isToolResultsOnly(it) }
                }
                if (p != null && sent != null) {
                    aliases.update { it + (sent.id to p.key) }
                    val reply = msgs.firstOrNull { it.role == Role.ASSISTANT && it.kind == MessageKind.NORMAL && it.seq > sent.seq }
                    if (reply != null) {
                        aliases.update { it + (reply.id to "r:" + p.at) }
                        awaitingReply = null
                    }
                    pending.value = null
                }
                error.value = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // deleted during the gap: as when the deletion comes live
                if (before != null && (e as? ConclaveApiException)?.status == 404) onEvent(EngineEvent.SessionDeleted(sessionId)) else error.value = errorText(e)
            } finally {
                loading.value = false
            }
        }
    }

    /** Answer an approval at the end of the chat, its own or a subagent's: the hub resolves it where it was asked. */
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

    private fun knownIds(): Set<String> = transcript.value.messages.map { it.id }.toSet()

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

    /** Sends the draft. While a reply runs it queues: it shows at once, Queued, and goes out when that reply ends. */
    fun send() = send(loss = null)

    /** The owner chose to send the message without the file the hub could not read. */
    fun sendWithoutLost() {
        lossAsk.value = null
        // only the message the hub refused goes, never what was typed since
        lossFor?.let { send(loss = "drop", held = it) }
        lossFor = null
    }

    fun dismissLossAsk() {
        lossAsk.value = null
        lossFor = null
    }

    /** Send a held message again, as it went. */
    fun resendUnsent(u: PendingQueue.Unsent) = send(loss = null, held = u)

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

    /** A send takes its message: the held copy, and the box when it is the box's (or the box shows it whole). */
    private fun take(held: PendingQueue.Unsent?) {
        if (held != null) unsent.update { it - held }
        if (held == null || PendingQueue.isSent(draft.value, attachments.value, held)) {
            draft.value = ""
            attachments.value = emptyList()
        }
    }

    /** Sends the box, or [held] as it went (a held message, or the one a loss choice is about). */
    private fun send(loss: String?, held: PendingQueue.Unsent? = null) {
        val text = held?.text ?: draft.value.trim()
        val files = held?.files ?: attachments.value
        if (text.isEmpty() && files.isEmpty()) return
        // /btw: a side question, never the turn or the queue; the answer shows as a card over the box
        val btw = if (held == null && files.isEmpty()) PendingQueue.btwQuestion(text) else null
        if (btw != null) {
            draft.value = ""
            askBtw(btw)
            return
        }
        // a /btw with files never reaches the turn as a message
        PendingQueue.asideRefusal(text, files.size)?.let { return say(it) }
        // Just talk starts no turn, so it never waits behind one and shows no thinking line
        if (shared.value && justTalk.value) {
            // the hub refuses its files: say so before the box clears, and nothing goes to the AI
            PendingQueue.talkRefusal(files.size)?.let { return say(it) }
            return sendTalk(text, held)
        }
        // a reply runs (or waits on you), or the last send has not reached the hub yet: this one waits its turn
        val status = _session.value?.status
        val busy = running.value || pending.value != null || status == SessionStatus.WAITING_APPROVAL || status == SessionStatus.WAITING_INPUT
        if (busy) return sendQueued(text, files, held)
        val p = Pending(text, files, knownIds(), System.currentTimeMillis())
        pendingRan = false
        pending.value = p
        startTurn(p.at)
        // the composer clears in the same frame
        take(held)
        viewModelScope.launch {
            try {
                val r = hub.api { it.send(sessionId, SendInput(text = text, attachments = files.ifEmpty { null }, attachmentLoss = loss)) }
                // the hub was busy after all: it waits there, listed by session.queue, not as the bubble shown at send
                if (r.queued && pending.value === p) {
                    pending.value = null
                    turnStartedAt.value = null
                    awaitingReply = null
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val now = pending.value
                // none waits: the hub kept it, or its turn ended and gave it back already; never twice
                if (now == null) return@launch say(errorText(e))
                // a newer send (an edit's) keeps its own state
                if (now === p) {
                    pending.value = null
                    turnStartedAt.value = null
                }
                val u = PendingQueue.Unsent(text, files)
                val back = giveBack(u)
                val msg = errorText(e)
                // the hub will not drop a file on its own: the choice is the owner's, about this message only
                val lost = Attach.lostWords(msg)
                if (lost != null) {
                    lossFor = u
                    lossAsk.value = lost
                } else {
                    say(msg + back)
                }
            }
        }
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

    /** Just talk: words to everyone, no AI turn. The switch stays on (web conversation, iPad), so a retry goes the same way. */
    private fun sendTalk(text: String, held: PendingQueue.Unsent?) {
        take(held)
        viewModelScope.launch {
            try {
                hub.api { it.send(sessionId, SendInput(text = text, justTalk = true)) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val back = giveBack(PendingQueue.Unsent(text, emptyList()))
                justTalk.value = true
                say(errorText(e) + back)
            }
        }
    }

    private fun sendQueued(text: String, files: List<Attachment>, held: PendingQueue.Unsent?) {
        val id = PendingQueue.newId()
        transcript.update { TranscriptReducer.sent(it, PendingQueue.item(id, text, files, "queue", System.currentTimeMillis())) }
        if (files.isNotEmpty()) previews.update { it + (id to files) }
        // the composer clears in the same frame; if the hub refuses, the message comes back whole
        take(held)
        viewModelScope.launch {
            val r = try {
                hub.api { it.send(sessionId, PendingQueue.busyInput(id, text, files, "queue")) }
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
                if (e is dev.conclave.client.ConclaveApiException && (e.status == 404 || e.status == 409)) say("That message already started.")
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

    /** Take a waiting message off before it goes. It leaves at once; if the hub refuses, it comes back and a line says why. */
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
                // it went out already (it is in the chat now), or it is gone
                if (e is dev.conclave.client.ConclaveApiException && (e.status == 404 || e.status == 409)) return@launch
                transcript.update { TranscriptReducer.unremoved(it, before, id) }
                files?.let { f -> previews.update { PendingQueue.livePreviews(it + (id to f), transcript.value.pending) } }
                say(errorText(e))
            }
        }
    }

    /** Under what the hub reads in one message (Attach.refusal): the composer says so before it gets here, this keeps it true. */
    fun addAttachment(a: Attachment) = attachments.update { if (Attach.refusal(it, a) == null) it + a else it }
    fun removeAttachment(a: Attachment) = attachments.update { list -> list.filterNot { it === a } }

    /** Text and files shared from another app into this chat, once its saved draft is read so neither is lost; the line for files left out, or null. */
    suspend fun addShared(text: String, files: List<Attachment>): String? {
        saved.ready.first { it }
        draft.value = ShareIn.draft(draft.value, text)
        val (all, refused) = ShareIn.merge(attachments.value, files)
        attachments.value = all
        return refused
    }

    fun stop() = action { hub.api { it.abort(sessionId) } }

    /** Compact from the chat sheet: older messages become a summary, so the chat has room again. */
    fun compact(instructions: String = "") = action { hub.api { it.command(sessionId, "/compact $instructions".trim()) }.output?.trim()?.ifEmpty { null }?.let { say(it) } }

    /** /<skill> args from the "/" menu: the hub loads the skill into this turn (web ChatComposer.tsx). */
    fun runSkill(line: String) {
        draft.value = ""
        action { hub.api { it.command(sessionId, line.trim()) }.output?.trim()?.ifEmpty { null }?.let { say(it) } }
    }

    /** /rewind: the last exchange goes, on the hub and here (web actions.ts rewindLast). */
    fun rewindLast() = action {
        val seq = Slash.rewindSeq(transcript.value.messages) ?: return@action
        onSession(hub.api { it.rewind(sessionId, seq) })
        val msgs = hub.api { it.messages(sessionId, limit = TranscriptReducer.PAGE, trim = true) }
        transcript.value = TranscriptReducer.loaded(Transcript(sessionId), msgs, paged = true)
    }
    fun pause() = action { hub.api { it.pauseSession(sessionId) } }
    fun resume() = action { hub.api { it.resumeSession(sessionId) } }

    /**
     * Replaces [from] and everything after it with a new message (Edit and
     * Retry): the replies after it fade out together (120ms), then your
     * message stays where it was with the new text and the thinking mark takes
     * the replies' place, while the hub drops the old ones and runs the new one.
     */
    fun replaceFrom(from: Message, text: String, files: List<Attachment>) = viewModelScope.launch {
        val after = transcript.value.messages.filter { it.seq > from.seq }.map { it.id }.toSet()
        leaving.value = after
        var rewound = false
        var mine: Pending? = null
        try {
            if (running.value) hub.api { it.abort(sessionId) }
            delay(Motion.DUR_1.toLong())
            // the bubble keeps its place in the list: same key, no rise
            val p = Pending(text, files, knownIds(), System.currentTimeMillis(), key = aliases.value[from.id] ?: from.id, inPlace = true)
            pendingRan = false
            pending.value = p
            mine = p
            startTurn(p.at)
            hidden.value = after + from.id
            leaving.value = emptySet()
            // the hub keeps messages up to the seq it is given and drops the rest
            val s = hub.api { it.rewind(sessionId, from.seq - 1) }
            rewound = true
            onSession(s)
            val msgs = hub.api { it.messages(sessionId, limit = TranscriptReducer.PAGE, trim = true) }
            transcript.value = TranscriptReducer.loaded(Transcript(sessionId), msgs, paged = true)
            hidden.value = emptySet()
            hub.api { it.send(sessionId, SendInput(text = text, attachments = files.ifEmpty { null })) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // still waiting here: else its turn ended and gave it back already, or the hub kept it
            val ours = mine != null && pending.value === mine
            leaving.value = emptySet()
            hidden.value = emptySet()
            pending.value = null
            turnStartedAt.value = null
            awaitingReply = null
            if (rewound) {
                // the old messages are gone on the hub: keep the words and files, whole
                val back = if (ours) giveBack(PendingQueue.Unsent(text, files)) else ""
                transcript.value = Transcript(sessionId)
                load()
                say(errorText(e) + back)
            } else {
                say(errorText(e))
            }
        }
    }

    /** Retry a reply: send the message that asked for it again, optionally with another model. */
    fun retry(reply: ChatUnit.Reply, model: String? = null) {
        if (dev.conclave.client.logic.NextModel.providerFailure(transcript.value.messages) != null) {
            say("Use Retry with another model. Replaying this turn could repeat completed operations.")
            return
        }
        val user = reply.user ?: return
        viewModelScope.launch {
            if (model != null && model != _session.value?.model) {
                try {
                    patchNow(SessionPatch(model = model))
                } catch (e: Exception) {
                    say(errorText(e))
                    return@launch
                }
            }
            action { replaceFrom(user, user.content.visibleText(), attachmentsOf(hub, user)) }
        }
    }

    fun edit(message: Message, text: String) = action { replaceFrom(message, text.trim(), attachmentsOf(hub, message)) }

    /** Retry after a failure: send your last message again. */
    fun retryLast() {
        if (dev.conclave.client.logic.NextModel.providerFailure(transcript.value.messages) != null) {
            say("Use Retry with another model. Replaying this turn could repeat completed operations.")
            return
        }
        val user = transcript.value.messages.lastOrNull { it.role == Role.USER && it.kind == MessageKind.NORMAL && !ChatItems.isToolResultsOnly(it) && !AgentResults.isContextOnly(it) } ?: return
        action { replaceFrom(user, user.content.visibleText(), attachmentsOf(hub, user)) }
    }

    /** The refused reply sent to the next model: its button reads "Trying" until the hub drops the reply. */
    val nextFor = MutableStateFlow<String?>(null)

    /**
     * "Try the next model" on a refused reply (NextModel): the hub drops it
     * and runs the turn on the next model of Refusal fallback. Its notices
     * and the new reply come as events.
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

    /** Branch: a new chat with everything up to [fromSeq], named "<title>, branch". */
    fun branch(fromSeq: Long?, onBranched: (Session) -> Unit) = action {
        val title = ChatList.branchTitle(_session.value?.title.orEmpty())
        val fork = hub.api { it.forkSession(sessionId, fromSeq) }
        val named = runCatching { hub.api { it.updateSession(fork.id, SessionPatch(title = title)) } }.getOrDefault(fork)
        hub.putSession(named)
        onBranched(named)
    }

    /** Ask another model about a reply; the aside arrives under it. */
    fun askAnother(reply: ChatUnit.Reply, reviewer: String) = viewModelScope.launch {
        val target = reply.last.id
        askedAt = System.currentTimeMillis()
        asking.value = target to reviewer
        try {
            hub.api { it.secondOpinion(sessionId, SecondOpinionInput(reviewer = reviewer, messageId = target)) }
            // the hub answers once the aside is written; if none came, stop waiting
            delay(2_000)
            if (asking.value?.first == target) asking.value = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            asking.value = null
            say(errorText(e))
        }
    }

    /** "Continue with GPT-5.5" under a second opinion. */
    fun continueWith(aside: Message) {
        settledAsides.update { it + aside.id }
        aside.model?.let { setModel(it) }
    }

    fun dismissAside(aside: Message) = settledAsides.update { it + aside.id }

    private suspend fun patchNow(p: SessionPatch): Session {
        val s = hub.api { it.updateSession(sessionId, p) }
        _session.value = s
        hub.putSession(s)
        return s
    }

    private fun patch(p: SessionPatch) = action { patchNow(p) }

    private fun rememberDefaults(s: Session?) {
        val sw = s?.chatSettings ?: return
        viewModelScope.launch {
            settings.setChatDefaults(ChatDefaults(model = s.model.ifBlank { null }, webSearch = sw.webSearch, memory = sw.memory, thinking = sw.thinking))
        }
    }

    /** A big chat's switch waiting on the owner: the price step (SwitchSheet, as in Code). */
    val switchStep = MutableStateFlow<dev.conclave.app.ui.chat.ChatViewModel.SwitchStep?>(null)

    /** An empty chat takes the model at once; a chat with history switches as Code does: the price first when the hub says so. */
    fun setModel(ref: String) = action {
        if (dev.conclave.client.logic.SwitchWords.takesAtOnce(_session.value, transcript.value.messages.size)) return@action rememberDefaults(patchNow(SessionPatch(model = ref)))
        if (ref == _session.value?.model) return@action
        val estimate = try {
            hub.api { it.switchEstimate(sessionId, ref) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null // an older hub: switch as before
        }
        if (estimate?.confirm == true) switchStep.value = dev.conclave.app.ui.chat.ChatViewModel.SwitchStep(ref, estimate) else switchNow(ref, brief = false)
    }

    /** Switch the model; [brief] is the short handover the owner picked. The next chat's default follows only a switch that went through. */
    fun switchTo(model: String, brief: Boolean) = action { switchNow(model, brief) }

    private suspend fun switchNow(model: String, brief: Boolean) {
        switchStep.value = null
        val s = hub.api { it.handoff(sessionId, model, brief) }
        _session.value = s
        hub.putSession(s)
        rememberDefaults(s)
        say("Switched to ${dev.conclave.client.logic.ModelRefs.displayName(model)}${if (brief) " with a short handover" else ""}")
    }

    /** One second opinion from [model] instead of a switch. */
    fun askOnce(model: String) = action("Asked ${dev.conclave.client.logic.ModelRefs.displayName(model)} once") {
        switchStep.value = null
        hub.api { it.secondOpinion(sessionId, SecondOpinionInput(reviewer = model, includeTranscript = true)) }
    }

    fun setThinking(level: ThinkingLevel?) = action {
        val patch = if (level == null) ChatSettingsPatch(agentThinking = true) else ChatSettingsPatch(thinking = level)
        rememberDefaults(patchNow(SessionPatch(chat = patch)))
    }

    fun setCyber(program: String?) = action {
        patchNow(SessionPatch(chat = if (program == null) ChatSettingsPatch(defaultCyber = true) else ChatSettingsPatch(cyber = program)))
    }

    /** Same model for all work (chat.sameModel): a switch of this chat only, never a default for the next one. */
    fun setSameModel(on: Boolean) {
        patch(SessionPatch(chat = ChatSettingsPatch(sameModel = on)))
    }

    /** Security (chat.security): the hub swaps in the security agent, and back when off. */
    fun setSecurity(on: Boolean) {
        patch(SessionPatch(chat = ChatSettingsPatch(security = on)))
    }

    fun setWeb(on: Boolean) = action { rememberDefaults(patchNow(SessionPatch(chat = ChatSettingsPatch(webSearch = on)))) }
    /** The memory chip: Use and save, Use only, or Off (web memoryPatch). */
    fun setMemory(m: MemoryMode) = action { rememberDefaults(patchNow(SessionPatch(chat = memoryPatch(m)))) }

    fun rename(title: String) {
        if (title.isNotBlank()) patch(SessionPatch(title = title.trim()))
    }

    fun delete(onDeleted: () -> Unit) = action {
        hub.api { it.deleteSession(sessionId) }
        saved.forget()
        hub.sessions.update { list -> list.filterNot { it.id == sessionId } }
        onDeleted()
    }

    /** Archive: the chat leaves the panel and the list; Chats keeps it under Archived. */
    fun archive(onDone: () -> Unit) = action("Archived.") {
        hub.putSession(hub.api { it.updateSession(sessionId, SessionPatch(archived = true)) })
        onDone()
    }

    /** Undo on a "Saved to memory" row: the note leaves memory. */
    fun forgetNote(id: String, onDone: () -> Unit) = action("Removed from memory.") {
        hub.api { it.deleteMemory(id) }
        onDone()
    }

    /** The whole chat as Markdown or JSON (/export [md|json]), for sharing. */
    fun export(format: String = "md", onReady: (String, String) -> Unit) = action {
        val r = hub.api { it.exportSession(sessionId, format) }
        onReady(r.filename.ifBlank { "chat.$format" }, r.content)
    }
}

/**
 * Which of Chat, Assistant and Code the switch is on (docs/DESIGN.md 15,
 * logic/Start.kt). New sets it, so it holds while Home is away; the app
 * keeps it in its settings (AppRoot) and puts it back once at the start.
 */
object StartModes {
    val mode = MutableStateFlow(StartMode.CHAT)

    /** A group's "+" in the side panel: where the next Code session or hunt starts; Home takes it once. */
    val at = MutableStateFlow<dev.conclave.client.logic.GroupTarget?>(null)

    /** Set once a mode was picked or the remembered one was read: a link or a press before the read wins. */
    @Volatile
    private var settled = false

    /** The switch, a New or a link. */
    fun set(m: StartMode) {
        settled = true
        mode.value = m
    }

    /** The mode remembered on this phone, put back unless one was set first. */
    fun restore(saved: StartMode?) {
        if (settled) return
        settled = true
        if (saved != null) mode.value = saved
    }
}

/** The new conversation page: the greeting and the composer, for a chat, the assistant or Code. */
class ChatHomeViewModel(hub: HubRepository, private val settings: SettingsStore) : HubViewModel(hub) {
    val draft = MutableStateFlow("")

    /** What a new Code (and Assistant) session starts with: what was picked on this phone; in Security mode the hunt's own picks ([setHunting]). */
    val code = MutableStateFlow(CodeDefaults())
    private var hunting = false
    private var savedCode = CodeDefaults()
    private var savedHunt = CodeDefaults()

    /** Security mode on Home: [code] shows and keeps the hunt's picks, apart from Code's (web SECURITY_PICKS_KEY). */
    fun setHunting(on: Boolean) {
        if (hunting == on) return
        hunting = on
        code.value = if (on) savedHunt else savedCode
    }

    /** The hunt's picks written in order. */
    private val wantedHunt = MutableStateFlow<CodeDefaults?>(null)

    /** An open issue of the repository to work on: for the next session only, so it is not kept with the picks (web SessionStart issuePick). */
    val issue = MutableStateFlow<IssuePick?>(null)

    /** Why the last start failed, until Home has shown it. */
    val failure = MutableStateFlow<String?>(null)
    val attachments = MutableStateFlow<List<Attachment>>(emptyList())
    val sending = MutableStateFlow(false)
    val model = MutableStateFlow<String?>(null)
    val switches = MutableStateFlow(ChatSettings())

    /** Incognito and the memory setting for the next new chat or Code session; never kept for the one after. */
    val privacy = MutableStateFlow(Privacy())

    fun setPrivacy(p: Privacy) {
        privacy.value = p
    }

    /** Same model for all work for the next new chat, Code or Assistant start (the model picker's switch); never kept for the one after. */
    val sameModel = MutableStateFlow(false)

    fun setSameModel(on: Boolean) {
        sameModel.value = on
    }

    /** [base] with sameModel when the switch is on. */
    private fun pinned(base: ChatSettingsPatch): ChatSettingsPatch = if (sameModel.value) base.copy(sameModel = true) else base

    /** The defaults this page asked to save, in order (one writer, so a quick second change never lands first). */
    private val wanted = MutableStateFlow<ChatDefaults?>(null)

    /** The Code setup this page asked to save, in order. */
    private val wantedCode = MutableStateFlow<CodeDefaults?>(null)

    init {
        // the next new chat starts with what was used last on this phone, here or in a chat
        viewModelScope.launch {
            settings.state.filterNotNull().map { it.chatDefaults }.distinctUntilChanged().collect { d ->
                model.value = d.model
                switches.value = ChatSettings(webSearch = d.webSearch, memory = d.memory, thinking = d.thinking)
            }
        }
        viewModelScope.launch { wanted.filterNotNull().collect { settings.setChatDefaults(it) } }
        viewModelScope.launch {
            settings.state.filterNotNull().map { it.codeDefaults }.distinctUntilChanged().collect {
                savedCode = it
                if (!hunting) code.value = it
            }
        }
        viewModelScope.launch {
            settings.state.filterNotNull().map { it.huntDefaults }.distinctUntilChanged().collect {
                savedHunt = it
                if (hunting) code.value = it
            }
        }
        viewModelScope.launch { wantedCode.filterNotNull().collect { settings.setCodeDefaults(it) } }
        viewModelScope.launch { wantedHunt.filterNotNull().collect { settings.setHuntDefaults(it) } }
    }

    fun setCode(d: CodeDefaults) {
        if (hunting) {
            // a hunt always runs the security agent in a folder: never a GitHub repository or a worktree
            val h = d.copy(agent = null, repo = null, base = null, worktree = false)
            code.value = h
            savedHunt = h
            wantedHunt.value = h
        } else {
            code.value = d
            savedCode = d
            wantedCode.value = d
        }
    }

    /**
     * Starts Code with the draft as its first message: the agent, model,
     * device and folder of [setup] (Start.code), the permission mode, Effort
     * and Ultra picked here, and opens it once the hub made it. With Ultra
     * on, the session is switched before the message goes. A message that
     * is one of the hub's [commands] runs as that command in the new session.
     */
    fun startCode(setup: Start.Setup, commands: List<CommandDef>, onOpen: (String) -> Unit, security: Boolean = false) {
        val text = draft.value.trim()
        val files = attachments.value
        val d = code.value
        // an issue picked is the task: it starts with no text too
        val picked = Start.issueFor(issue.value, d.repo)
        if ((text.isEmpty() && files.isEmpty() && picked == null) || sending.value) return
        val command = if (files.isEmpty()) Start.commandOf(text, commands) else null
        val priv = privacy.value
        val effort = Effort.clamp(d.thinking, hub.modelInfo(setup.model)?.effort)
        // a hunt starts with the Security switch on: the hub loads the security agent and makes the hunt folder
        val chat = if (effort == null && priv.memory == MemoryMode.SAVE && !sameModel.value && !security) null else priv.chat(pinned(ChatSettingsPatch(thinking = effort, security = if (security) true else null)))
        // a hunt is never incognito (web start.ts offersIncognito)
        val incognito = if (priv.incognito && !security) true else null
        sending.value = true
        viewModelScope.launch {
            try {
                val (prompt, later) = Start.firstSend(text, files.isNotEmpty(), d.ultra, picked != null, command != null)
                val repo = if (security) null else d.repo
                val cwd = setup.cwd
                // "Run in a worktree": only when the folder is in a git repository; otherwise the folder itself
                val inWorktree = repo == null && !security && d.worktree && cwd != null &&
                    try {
                        hub.api { it.folderGit(setup.device, cwd) }.git
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        false
                    }
                var s = if (repo != null) {
                    // from GitHub (docs/DESIGN.md 30): a fresh worktree on a new branch, the prompt once it is ready
                    hub.api { it.createRepoSession(Start.repoInput(repo, d.base, setup, prompt, d.permissionMode, chat, incognito, picked)) }
                } else if (inWorktree && cwd != null) {
                    hub.api {
                        it.createWorktreeSession(
                            WorktreeSessionInput(
                                folder = cwd,
                                device = setup.device,
                                agent = setup.agent,
                                model = setup.model,
                                prompt = prompt,
                                permissionMode = d.permissionMode,
                                chat = chat,
                                incognito = incognito,
                            ),
                        )
                    }
                } else {
                    val input = CreateSessionInput(
                        agent = setup.agent,
                        model = setup.model,
                        permissionMode = d.permissionMode,
                        device = setup.device,
                        cwd = setup.cwd,
                        prompt = prompt,
                        chat = chat,
                        incognito = incognito,
                    )
                    hub.api { it.createSession(input) }
                }
                privacy.value = Privacy()
                sameModel.value = false
                issue.value = null
                if (d.ultra) s = hub.api { it.updateSession(s.id, SessionPatch(ultra = true)) }
                hub.putSession(s)
                if (command != null) {
                    runCommand(s.id, command, text)
                } else if (later) {
                    hub.api { it.send(s.id, SendInput(text = text, attachments = files.ifEmpty { null })) }
                }
                draft.value = ""
                attachments.value = emptyList()
                onOpen(s.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(errorText(e))
            } finally {
                sending.value = false
            }
        }
    }

    /**
     * Starts the assistant on the hub with the draft as its first message,
     * on [model], with the permission mode and Effort picked here: no device
     * or folder to ask for. Opens it once the hub made it.
     */
    fun startAssistant(model: String?, commands: List<CommandDef>, onOpen: (String) -> Unit) {
        val text = draft.value.trim()
        val files = attachments.value
        if ((text.isEmpty() && files.isEmpty()) || sending.value) return
        val d = code.value
        val command = if (files.isEmpty()) Start.commandOf(text, commands) else null
        val chat = Effort.clamp(d.thinking, hub.modelInfo(model)?.effort)?.let { ChatSettingsPatch(thinking = it) }
        val pin = sameModel.value
        sending.value = true
        viewModelScope.launch {
            try {
                // the one Assistant thread; an older hub without it (null) gets a new session, as before
                val home = hub.api { it.assistantHome() }
                val s = if (home != null) {
                    // a model picked here, and Same model turned on here, go to the thread before the message
                    val switch = model != null && model != home.model
                    val turnOn = pin && home.chat?.sameModel != true
                    if (switch || turnOn) hub.api { it.updateSession(home.id, SessionPatch(model = if (switch) model else null, chat = if (turnOn) ChatSettingsPatch(sameModel = true) else null)) } else home
                } else {
                    val input = CreateSessionInput(
                        agent = Start.ASSISTANT_AGENT,
                        model = model,
                        device = "local",
                        permissionMode = d.permissionMode,
                        prompt = if (files.isEmpty() && command == null) text else null,
                        chat = if (pin) (chat ?: ChatSettingsPatch()).copy(sameModel = true) else chat,
                    )
                    hub.api { it.createSession(input) }
                }
                hub.putSession(s)
                sameModel.value = false
                if (command != null) {
                    runCommand(s.id, command, text)
                } else if (home != null || files.isNotEmpty()) {
                    hub.api { it.send(s.id, SendInput(text = text, attachments = files.ifEmpty { null })) }
                }
                draft.value = ""
                attachments.value = emptyList()
                onOpen(s.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say(errorText(e))
            } finally {
                sending.value = false
            }
        }
    }

    /** A command in a session just made: what it says shows once the session is in front (ChatHandoff). */
    private suspend fun runCommand(sessionId: String, name: String, line: String) {
        val r = hub.api { it.command(sessionId, line) }
        r.output?.trim()?.ifEmpty { null }?.let { ChatHandoff.note(sessionId, "/$name: $it", null) }
    }

    private fun save() {
        val sw = switches.value
        wanted.value = ChatDefaults(model.value, sw.webSearch, sw.memory, sw.thinking)
    }

    fun setModel(ref: String) {
        model.value = ref
        save()
    }

    fun setThinking(level: ThinkingLevel?) {
        switches.update { it.copy(thinking = level) }
        save()
    }

    fun setWeb(on: Boolean) {
        switches.update { it.copy(webSearch = on) }
        save()
    }

    fun setMemory(on: Boolean) {
        switches.update { it.copy(memory = on) }
        save()
    }

    /** Under what the hub reads in one message (Attach.refusal): the composer says so before it gets here, this keeps it true. */
    fun addAttachment(a: Attachment) = attachments.update { if (Attach.refusal(it, a) == null) it + a else it }
    fun removeAttachment(a: Attachment) = attachments.update { list -> list.filterNot { it === a } }

    /**
     * Starts a plain chat: [onOpen] gets a start key at once, so the chat
     * screen shows your message and the thinking mark before the hub
     * answers (ChatStarts). One call makes the chat and sends the message;
     * with files the chat is made first and the message follows.
     */
    fun start(onOpen: (String) -> Unit) {
        val text = draft.value.trim()
        val files = attachments.value
        if ((text.isEmpty() && files.isEmpty()) || sending.value) return
        sending.value = true
        val sw = switches.value
        val p = Pending(text, files, emptySet(), System.currentTimeMillis())
        val key = ChatStarts.begin(p, model.value ?: hub.hubInfo.value?.defaultModel?.ifBlank { null })
        // the box clears in the same frame the chat opens
        draft.value = ""
        attachments.value = emptyList()
        onOpen(key)
        viewModelScope.launch {
            try {
                val input = CreateSessionInput(
                    kind = SessionKind.CHAT,
                    model = model.value,
                    chat = privacy.value.chat(pinned(ChatSettingsPatch(webSearch = sw.webSearch, thinking = sw.thinking))),
                    prompt = if (files.isEmpty()) text else null,
                    incognito = if (privacy.value.incognito) true else null,
                )
                privacy.value = Privacy()
                sameModel.value = false
                val s = hub.api { it.createSession(input) }
                hub.putSession(s)
                if (files.isNotEmpty()) {
                    hub.api { it.send(s.id, SendInput(text = text, attachments = files)) }
                }
                ChatStarts.created(key, s.id)
            } catch (e: CancellationException) {
                ChatStarts.done(key)
                throw e
            } catch (e: Exception) {
                ChatStarts.failed(key, errorText(e))
                if (draft.value.isEmpty()) draft.value = text
                if (attachments.value.isEmpty()) attachments.value = files
                // kept until Home shows it: the chat screen may be in front right now
                failure.value = errorText(e) + " Your message is back in the box."
            } finally {
                sending.value = false
            }
        }
    }
}

/** Continue as a session (CHAT-AND-MOTION 2.9): the chat moves to Code with an agent that can work on a device. */
suspend fun continueAsSession(
    hub: HubRepository,
    chat: Session,
    agent: String?,
    device: String,
    cwd: String,
    permissionMode: PermissionMode,
    keepChat: Boolean,
): Session {
    // keep this chat: the copy moves and takes the chat's title
    val target = if (keepChat) hub.api { it.forkSession(chat.id, null) } else chat
    val moved = hub.api {
        it.updateSession(
            target.id,
            SessionPatch(
                kind = SessionKind.AGENT,
                agent = agent,
                device = device,
                cwd = cwd.ifBlank { "~" },
                permissionMode = permissionMode,
                title = if (keepChat) chat.title else null,
            ),
        )
    }
    hub.putSession(moved)
    return moved
}
