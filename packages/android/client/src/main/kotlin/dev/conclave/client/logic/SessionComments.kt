package dev.conclave.client.logic

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * A session's comments on diff lines (web lineComments.ts), waiting in the
 * tray over the composer until Send to agent. Kept on disk beside the draft
 * (DraftStore), so they outlive the app closing; a deleted chat and a sign
 * out drop them.
 *
 * The disk read and every save run one at a time, in order, and a save
 * writes the list as it is when it runs: a comment added before the read
 * keeps the saved ones, and an older save never lands after a newer one.
 *
 * [incognito] is the chat's privacy, null while not known yet: as the
 * composer's draft (ComposerDraft), an incognito chat's comments stay in
 * memory, and ones made before it was known are saved once it is ordinary.
 */
class SessionComments(
    private val scope: CoroutineScope,
    private val drafts: DraftStore,
    private val sessionId: String,
    private val io: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
    private val incognito: Flow<Boolean?> = flowOf(false),
) {
    val list = MutableStateFlow<List<LineComment>>(emptyList())
    val sending = MutableStateFlow(false)
    private val generation = drafts.generation

    @Volatile private var secret: Boolean? = null

    init {
        scope.launch(io) {
            val saved = drafts.comments(sessionId)
            // one added before the read stays after the saved ones
            list.update { saved + it }
            incognito.distinctUntilChanged().collect { secret = it; if (it != null) save() }
        }
    }

    private fun save() {
        when (secret) {
            // clear also drops an older copy and refuses saves still on their way
            true -> runCatching { drafts.clear(sessionId) }
            false -> runCatching { drafts.saveComments(sessionId, list.value, generation) }
            null -> Unit
        }
    }

    private fun change(fn: (List<LineComment>) -> List<LineComment>) {
        list.update(fn)
        scope.launch(io) { save() }
    }

    fun add(path: String, lines: List<DiffLine>, text: String) {
        val c = LineComments.on(path, lines, text, LineComments.newId()) ?: return
        change { it + c }
    }

    fun edit(id: String, text: String) {
        if (text.isBlank()) return
        change { l -> l.map { if (it.id == id) it.copy(text = text.trim()) else it } }
    }

    fun remove(ids: Collection<String>) = change { l -> l.filterNot { it.id in ids } }

    /**
     * Send to agent: the tray's comments as one message through [post].
     * Only the ones that went, unchanged, leave the tray: one edited while
     * it sent stays with its new words.
     */
    suspend fun send(post: suspend (String) -> Unit) {
        val sent = list.value
        if (sent.isEmpty() || !sending.compareAndSet(false, true)) return
        try {
            post(LineComments.format(sent))
            // same id and words: an edit made while it sent keeps the comment
            change { l -> l.filterNot { it in sent } }
        } finally {
            sending.value = false
        }
    }
}
