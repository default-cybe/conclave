package dev.conclave.app.ui.common

import androidx.compose.runtime.staticCompositionLocalOf
import dev.conclave.client.logic.DiffLine
import dev.conclave.client.logic.DraftStore
import dev.conclave.client.logic.LineComment
import dev.conclave.client.logic.LineComments
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * A session's comments on diff lines (web lineComments.ts), waiting in the
 * tray over the composer until Send to agent. Kept on disk beside the draft
 * (DraftStore), so they outlive the app closing; a deleted chat and a sign
 * out drop them.
 */
class SessionComments(private val scope: CoroutineScope, private val drafts: DraftStore, private val sessionId: String) {
    val list = MutableStateFlow<List<LineComment>>(emptyList())
    private val generation = drafts.generation

    init {
        scope.launch(Dispatchers.IO) {
            val saved = drafts.comments(sessionId)
            // one added before the read stays after the saved ones
            list.update { saved + it }
        }
    }

    private fun change(fn: (List<LineComment>) -> List<LineComment>) {
        list.update(fn)
        val now = list.value
        scope.launch(Dispatchers.IO) { runCatching { drafts.saveComments(sessionId, now, generation) } }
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
}

/** Where a diff's line comments go: the session on screen's tray. Null where no session takes them. */
val LocalCommentOn = staticCompositionLocalOf<((path: String, lines: List<DiffLine>, text: String) -> Unit)?> { null }
