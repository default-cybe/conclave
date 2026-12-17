package dev.conclave.client.logic

import dev.conclave.client.model.ApprovalRequest
import dev.conclave.client.model.ContentBlock
import dev.conclave.client.model.DeltaKind
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Message
import dev.conclave.client.model.MessageKind
import dev.conclave.client.model.QuestionRequest
import dev.conclave.client.model.QueuedMessage
import dev.conclave.client.model.Role
import dev.conclave.client.model.SendResult
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.TextBlock
import dev.conclave.client.model.ThinkingBlock
import dev.conclave.client.model.Todo
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolUseBlock

/** Live state of one chat. Immutable; [TranscriptReducer] produces new copies. */
data class Transcript(
    val sessionId: String,
    /** Sorted by seq. */
    val messages: List<Message> = emptyList(),
    /** Tool results by toolUseId, from tool_result blocks and tool.completed events. */
    val toolResults: Map<String, ToolResultBlock> = emptyMap(),
    /** Latest progress line per running tool. */
    val toolProgress: Map<String, String> = emptyMap(),
    /** toolUseIds started but not completed yet. */
    val runningTools: Set<String> = emptySet(),
    /** When this app saw each running tool start, for the time its row counts up (web RunningTime). */
    val toolStarted: Map<String, Long> = emptyMap(),
    /** Every progress chunk of each running tool so far, its last 20k characters: a command's live output (web store tools.progress). */
    val toolOutput: Map<String, String> = emptyMap(),
    val todos: List<Todo> = emptyList(),
    val approvals: List<ApprovalRequest> = emptyList(),
    val questions: List<QuestionRequest> = emptyList(),
    /** Messages waiting while the session works, as the hub lists them (GET /queue, session.queue). */
    val queue: List<QueuedMessage> = emptyList(),
    /** Messages this app sent while it worked that the hub's list does not show yet. */
    val sending: List<Sending> = emptyList(),
    /** session.queue events applied, so a load never lays an older list over a newer one. */
    val queueVersion: Int = 0,
    /** The hub has messages before the first one held: scrolling to the top reads the page before it. */
    val older: Boolean = false,
    /** The hub could not replay what this app missed: loads read the newest page and replace the history ([TranscriptReducer.resynced]) until one lands. */
    val stale: Boolean = false,
) {
    val lastSeq: Long get() = messages.maxOfOrNull { it.seq } ?: 0L

    /** What waits, in the order it will run, with what this app sent that the hub has not listed yet (PendingQueue). */
    val pending: List<QueuedMessage> get() = PendingQueue.shown(queue, sending)
}

object TranscriptReducer {

    /** Messages a load or an older page reads at once (the web's store.ts PAGE): a big chat never comes whole. */
    const val PAGE = 200

    /**
     * A load: [paged] when it read the newest page (no cursor), which says whether older messages wait.
     * [before]: the messages held when it was asked, taken only while [Transcript.stale]; then the page replaces the history.
     */
    fun loaded(t: Transcript, fetched: List<Message>, paged: Boolean, before: Map<String, Message>? = null, idle: Boolean = false): Transcript =
        if (before != null && paged) resynced(t, fetched, before, idle)
        // asked before the gap: its page may hold what was deleted meanwhile; the gap's own load replaces the history
        else if (t.stale) t
        else merge(t, fetched).let { if (paged) it.copy(older = fetched.size >= PAGE) else it }

    /** The hub could not replay what this app missed: the history stays untrusted until a load of the newest page lands. */
    fun gap(t: Transcript): Transcript = t.copy(stale = true)

    /**
     * The hub could not replay what this app missed (a gap, or it restarted):
     * [fresh] is its newest page now, read when the transcript held [before].
     * It replaces the history, so messages rewound or deleted meanwhile leave.
     * What changed here while the page was out wins over the page: a message
     * that came, one deleted, an update or streamed text. [idle]: the session
     * is idle now, so no call still runs. Waiting messages, asks and todos
     * stay: the load reads them again.
     */
    fun resynced(t: Transcript, fresh: List<Message>, before: Map<String, Message>, idle: Boolean = false): Transcript {
        val now = t.messages.associateBy { it.id }
        val mine = fresh.filter { it.sessionId.isEmpty() || it.sessionId == t.sessionId }.mapNotNull { m ->
            val live = now[m.id]
            when {
                // deleted here while the page was out: the page read it before
                live == null -> m.takeIf { m.id !in before }
                // changed here while the page was out: the newer copy stays, unless only the page's has ended
                live !== before[m.id] && (live.stopReason != null || m.stopReason == null) -> live
                else -> keepStreamed(live, m)
            }
        }
        val ids = mine.mapTo(HashSet()) { it.id }
        val came = t.messages.filter { it.id !in before && it.id !in ids }
        val messages = (mine + came).sortedWith(compareBy<Message> { it.seq }.thenBy { it.createdAt })
        // calls still in the history and without a result keep their running state; none when the session is idle
        val calls = messages.flatMapTo(HashSet()) { m -> m.content.filterIsInstance<ToolUseBlock>().map { it.id } }
        val results = collectResults(messages)
        val running: Set<String> = if (idle) emptySet() else t.runningTools.filterTo(HashSet()) { it in calls && it !in results }
        val next = t.copy(
            messages = messages,
            toolResults = t.toolResults.filterKeys { it in calls } + results,
            runningTools = running,
            toolProgress = t.toolProgress.filterKeys { it in running },
            toolStarted = t.toolStarted.filterKeys { it in running },
            toolOutput = t.toolOutput.filterKeys { it in running },
            older = fresh.size >= PAGE,
            stale = false,
        )
        return dropTaken(next, mine)
    }

    /** The page before the first message held, laid in front of it. */
    fun olderPage(t: Transcript, page: List<Message>): Transcript = if (t.stale) t else merge(t, page).copy(older = page.size >= PAGE)

    /** The seq the next older page reads before, or null when there is none to read (or none yet, after a gap). */
    fun olderBefore(t: Transcript): Long? = t.messages.firstOrNull()?.seq?.takeIf { t.older && !t.stale }

    /**
     * Merge messages fetched over REST (initial load or after a reconnect).
     * A reply that ended here stays: a copy without a stop reason was read
     * before it ended, and its answer came after the last update.
     */
    fun merge(t: Transcript, fetched: List<Message>): Transcript {
        if (fetched.isEmpty()) return t
        val byId = LinkedHashMap<String, Message>()
        t.messages.forEach { byId[it.id] = it }
        for (m in fetched) {
            if (m.sessionId.isNotEmpty() && m.sessionId != t.sessionId) continue
            if (m.stopReason == null && byId[m.id]?.stopReason != null) continue
            byId[m.id] = keepStreamed(byId[m.id], m)
        }
        val messages = byId.values.sortedWith(compareBy<Message> { it.seq }.thenBy { it.createdAt })
        return dropTaken(t.copy(messages = messages, toolResults = t.toolResults + collectResults(fetched)), fetched)
    }

    /**
     * The hub's list from a load (GET /queue), asked at [askedAt] when the
     * transcript had seen [version] queue events. A session.queue event that
     * came while the load was out is newer: then the load's list is left out.
     * One already in the transcript never shows again.
     */
    fun loadedQueue(t: Transcript, list: List<QueuedMessage>, askedAt: Long, version: Int): Transcript {
        if (t.queueVersion != version) return t
        val taken = t.messages.flatMapTo(HashSet()) { PendingQueue.pendingIds(it) }
        val hub = list.filter { it.id !in taken }
        return t.copy(queue = hub, sending = PendingQueue.afterHubList(t.sending, hub, loadedFrom = askedAt))
    }

    /** This app sent [item] while the session worked: it shows at once. */
    fun sent(t: Transcript, item: QueuedMessage): Transcript = t.copy(sending = t.sending + Sending(item))

    /** The hub answered the send of [id]: it waits (until the hub's list has it), or it leaves. */
    fun answered(t: Transcript, id: String, result: SendResult?, now: Long = System.currentTimeMillis()): Transcript =
        t.copy(sending = PendingQueue.answered(t.sending, id, result, now))

    /** Remove: the waiting message leaves at once. */
    fun removed(t: Transcript, id: String): Transcript =
        t.copy(queue = t.queue.filterNot { it.id == id }, sending = t.sending.filterNot { it.item.id == id })

    /** The hub refused to remove [id]: the list as it was ([before]), unless a newer one came meanwhile. */
    fun unremoved(t: Transcript, before: Transcript, id: String): Transcript {
        val queue = if (t.queueVersion == before.queueVersion) before.queue else t.queue
        val mine = before.sending.firstOrNull { it.item.id == id }?.takeIf { t.sending.none { s -> s.item.id == id } }
        return t.copy(queue = queue, sending = if (mine != null) t.sending + mine else t.sending)
    }

    /**
     * After a rewind or a restore the hub cut the history: the transcript
     * starts empty, so the next load reads everything again (a merge after
     * the old last seq would keep the cut messages on screen).
     */
    fun rewound(t: Transcript): Transcript = Transcript(t.sessionId)

    /**
     * Where a reload after a reconnect starts: just before the last reply
     * when it is still open here (it may have ended meanwhile, and that
     * update was missed), else after the newest message. Null loads everything,
     * as after a gap ([Transcript.stale]): the newest page replaces the history.
     */
    fun reloadAfter(t: Transcript): Long? {
        if (t.stale) return null
        val last = t.messages.lastOrNull { it.role == Role.ASSISTANT && it.kind == MessageKind.NORMAL }
        val open = last?.takeIf { it.stopReason == null }
        return (open?.let { it.seq - 1 } ?: t.lastSeq).takeIf { it > 0 }
    }

    fun apply(t: Transcript, event: EngineEvent, now: Long = System.currentTimeMillis()): Transcript = when (event) {
        // your message took a waiting one's place: the bubble goes in the same copy, so both never show
        is EngineEvent.MessageCreated -> if (event.message.sessionId == t.sessionId) dropTaken(upsert(t, event.message), listOf(event.message)) else t
        is EngineEvent.MessageUpdated -> if (event.message.sessionId == t.sessionId) dropTaken(upsert(t, event.message), listOf(event.message)) else t
        // a refused reply the next model replaces, or an empty one: it leaves at once, not on the next load
        is EngineEvent.MessageDeleted -> if (event.sessionId == t.sessionId) remove(t, event.messageId) else t
        is EngineEvent.SessionQueue -> if (event.sessionId == t.sessionId) {
            t.copy(queue = event.queue, sending = PendingQueue.afterHubList(t.sending, event.queue), queueVersion = t.queueVersion + 1)
        } else t
        is EngineEvent.MessageDelta -> if (event.sessionId == t.sessionId) applyDelta(t, event) else t
        is EngineEvent.ToolStarted -> if (event.sessionId == t.sessionId) {
            t.copy(runningTools = t.runningTools + event.toolUseId, toolStarted = t.toolStarted + (event.toolUseId to (t.toolStarted[event.toolUseId] ?: now)))
        } else t
        is EngineEvent.ToolProgress -> if (event.sessionId == t.sessionId) {
            t.copy(
                toolProgress = t.toolProgress + (event.toolUseId to event.text),
                toolOutput = t.toolOutput + (event.toolUseId to ((t.toolOutput[event.toolUseId] ?: "") + event.text).takeLast(20_000)),
            )
        } else t
        is EngineEvent.ToolCompleted -> if (event.sessionId == t.sessionId) {
            t.copy(
                toolResults = t.toolResults + (event.toolUseId to event.result),
                runningTools = t.runningTools - event.toolUseId,
                toolProgress = t.toolProgress - event.toolUseId,
                toolStarted = t.toolStarted - event.toolUseId,
                toolOutput = t.toolOutput - event.toolUseId,
            )
        } else t
        is EngineEvent.TodoUpdated -> if (event.sessionId == t.sessionId) t.copy(todos = event.todos) else t
        // its own, and those of its subagents and workflow agents (Asks.kt): they wait on you here too
        is EngineEvent.ApprovalRequested -> if (Asks.showsIn(event.approval, t.sessionId)) {
            t.copy(approvals = t.approvals.filterNot { it.id == event.approval.id } + event.approval)
        } else t
        is EngineEvent.ApprovalResolved -> t.copy(approvals = t.approvals.filterNot { it.id == event.id })
        is EngineEvent.QuestionAsked -> if (Asks.showsIn(event.question, t.sessionId)) {
            t.copy(questions = t.questions.filterNot { it.id == event.question.id } + event.question)
        } else t
        is EngineEvent.QuestionAnswered -> t.copy(questions = t.questions.filterNot { it.id == event.id })
        is EngineEvent.SessionUpdated -> if (event.session.id == t.sessionId && event.session.status == SessionStatus.IDLE) {
            // Turn ended: nothing can still be running.
            t.copy(runningTools = emptySet(), toolProgress = emptyMap(), toolStarted = emptyMap(), toolOutput = emptyMap())
        } else t
        else -> t
    }

    /** Without the waiting messages these messages took the place of; the same copy when none. */
    private fun dropTaken(t: Transcript, messages: List<Message>): Transcript {
        if (t.queue.isEmpty() && t.sending.isEmpty()) return t
        val taken = messages.flatMapTo(HashSet()) { PendingQueue.pendingIds(it) }
        if (taken.isEmpty()) return t
        val queue = t.queue.filterNot { it.id in taken }
        val sending = t.sending.filterNot { it.item.id in taken }
        return if (queue.size == t.queue.size && sending.size == t.sending.size) t else t.copy(queue = queue, sending = sending)
    }

    /** Without message [id]; its calls stop counting as running. The same copy when it is not here. */
    private fun remove(t: Transcript, id: String): Transcript {
        val gone = t.messages.firstOrNull { it.id == id } ?: return t
        val calls = gone.content.filterIsInstance<ToolUseBlock>().map { it.id }.toSet()
        return t.copy(
            messages = t.messages.filterNot { it.id == id },
            runningTools = t.runningTools - calls,
            toolProgress = t.toolProgress - calls,
            toolStarted = t.toolStarted - calls,
            toolOutput = t.toolOutput - calls,
        )
    }

    /** Where message [id] is; the last one first, where streaming and updates land. */
    private fun indexOf(t: Transcript, id: String): Int =
        if (t.messages.lastOrNull()?.id == id) t.messages.lastIndex else t.messages.indexOfFirst { it.id == id }

    private fun upsert(t: Transcript, m: Message): Transcript {
        val idx = indexOf(t, m.id)
        val list = if (idx >= 0) {
            t.messages.toMutableList().also { it[idx] = m }
        } else {
            t.messages + m
        }
        return t.copy(messages = list.sortedBy { it.seq }, toolResults = t.toolResults + collectResults(listOf(m)))
    }

    /** Append streamed text to block [EngineEvent.MessageDelta.index] of the right message. */
    private fun applyDelta(t: Transcript, d: EngineEvent.MessageDelta): Transcript {
        val idx = indexOf(t, d.messageId)
        val base = if (idx >= 0) {
            t.messages[idx]
        } else {
            // Delta for a message we have not seen yet: start a placeholder at the end.
            Message(
                id = d.messageId,
                sessionId = d.sessionId,
                seq = t.lastSeq + 1,
                role = Role.ASSISTANT,
                kind = MessageKind.NORMAL,
                createdAt = System.currentTimeMillis(),
            )
        }
        val content = base.content.toMutableList()
        while (content.size <= d.index) content.add(emptyBlockFor(d.kind))
        content[d.index] = appendTo(content[d.index], d)
        val updated = base.copy(content = content)
        val list = if (idx >= 0) t.messages.toMutableList().also { it[idx] = updated } else t.messages + updated
        return t.copy(messages = list)
    }

    private fun emptyBlockFor(kind: DeltaKind): ContentBlock = when (kind) {
        DeltaKind.TEXT -> TextBlock("")
        DeltaKind.THINKING -> ThinkingBlock("")
        DeltaKind.TOOL_INPUT -> ToolUseBlock()
    }

    private fun appendTo(block: ContentBlock, d: EngineEvent.MessageDelta): ContentBlock = when (d.kind) {
        DeltaKind.TEXT -> when (block) {
            is TextBlock -> block.copy(text = block.text + d.text)
            else -> TextBlock(d.text)
        }
        DeltaKind.THINKING -> when (block) {
            is ThinkingBlock -> block.copy(thinking = block.thinking + d.text)
            else -> ThinkingBlock(d.text)
        }
        DeltaKind.TOOL_INPUT -> when (block) {
            is ToolUseBlock -> block.copy(partialInput = block.partialInput + d.text)
            else -> ToolUseBlock(partialInput = d.text)
        }
    }

    /**
     * Both copies of a reply still open: the hub stores streamed text only on
     * a flush (harness.ts), so the page can hold less than streamed here. A
     * block on screen never gets shorter; the page's copy wins otherwise.
     */
    private fun keepStreamed(local: Message?, page: Message): Message {
        if (local == null || local.stopReason != null || page.stopReason != null) return page
        val content = List(maxOf(local.content.size, page.content.size)) { i ->
            val p = page.content.getOrNull(i)
            val l = local.content.getOrNull(i)
            when {
                p == null -> l!!
                l != null && l::class == p::class && streamedLength(l) > streamedLength(p) -> l
                else -> p
            }
        }
        return page.copy(content = content)
    }

    private fun streamedLength(b: ContentBlock): Int = when (b) {
        is TextBlock -> b.text.length
        is ThinkingBlock -> b.thinking.length
        else -> -1
    }

    private fun collectResults(messages: List<Message>): Map<String, ToolResultBlock> {
        val out = HashMap<String, ToolResultBlock>()
        for (m in messages) for (b in m.content) if (b is ToolResultBlock) out[b.toolUseId] = b
        return out
    }
}
