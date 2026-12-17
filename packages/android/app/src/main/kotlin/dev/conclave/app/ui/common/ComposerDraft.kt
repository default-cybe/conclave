package dev.conclave.app.ui.common

import dev.conclave.client.logic.DraftStore
import dev.conclave.client.model.Attachment
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.dropWhile
import kotlinx.coroutines.launch
import kotlin.concurrent.thread

/**
 * Keeps a composer's [text] and [files] for [sessionId] in [drafts], so they
 * survive Android closing the app: read back once, then every change is
 * saved (text after a 300 ms pause). Used by the session screen and the Chat
 * tab. [failed] shows why a draft could not be kept. [incognito] is the
 * chat's privacy, null while not known yet: an incognito draft stays in
 * memory only and any older copy on disk goes, as the web's (chat/draft.ts).
 * Once it is known, that happens at once: incognito drops the copy on disk
 * (and the chat's line comments), ordinary saves what waited in memory.
 */
class ComposerDraft(
    scope: CoroutineScope,
    private val drafts: DraftStore,
    private val sessionId: String,
    private val text: MutableStateFlow<String>,
    private val files: MutableStateFlow<List<Attachment>>,
    private val incognito: Flow<Boolean?>,
    private val failed: (String) -> Unit,
) {
    /** True once the saved draft is read, false again when the chat is deleted: nothing writes the disk outside that. */
    @Volatile private var keep = false

    /** The store's sign-in this draft belongs to: after sign out every save is refused. */
    @Volatile private var generation = -1

    /** The chat's privacy as last seen; null while not known yet. */
    @Volatile private var secret: Boolean? = null

    /** True once the saved draft is read: a share into this chat waits for it, so it adds to the draft instead of losing it. */
    val ready = MutableStateFlow(false)

    init {
        scope.launch(Dispatchers.IO) {
            generation = drafts.generation
            val t = drafts.text(sessionId)
            val f = drafts.files(sessionId)
            // anything typed or attached before the read wins
            text.compareAndSet("", t)
            files.compareAndSet(emptyList(), f)
            keep = true
            ready.value = true
            // a send clears the box and a failed send puts it back, so both reach the disk from here
            launch { text.dropWhile { it == t }.collectLatest { delay(300); save { drafts.saveText(sessionId, it, generation) } } }
            launch { files.dropWhile { it == f }.collect { save { drafts.saveFiles(sessionId, it, generation) } } }
            launch {
                incognito.distinctUntilChanged().collect { now ->
                    secret = now
                    when (now) {
                        // clear also refuses the chat's later saves (its line comments too)
                        true -> drafts.clear(sessionId)
                        // what was typed or attached before the chat was known
                        false -> save {
                            drafts.saveText(sessionId, text.value, generation)
                            drafts.saveFiles(sessionId, files.value, generation)
                        }
                        null -> Unit
                    }
                }
            }
        }
    }

    /** The chat was deleted: its draft is not written again. */
    fun forget() {
        keep = false
    }

    /** Leaving the chat cancels a text save still waiting out its pause: save it now, off the main thread. */
    fun flush() {
        if (!keep) return
        val t = text.value
        thread(name = "draft-flush") { runCatching { if (secret == false) drafts.saveText(sessionId, t, generation) } }
    }

    private fun save(write: () -> Unit) {
        // only a chat known not to be incognito is written; not known yet, it stays in memory until it is
        if (!keep || secret != false) return
        try {
            write()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            // Throwable: encoding many big files can run out of memory, which must not crash the app
            failed("Draft not kept: the phone could not store it (too big, or storage is full). Send it before you close the app.")
        }
    }
}
