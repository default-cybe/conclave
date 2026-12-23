package dev.conclave.app.ui.review

import androidx.lifecycle.viewModelScope
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.isMissingRoute
import dev.conclave.client.logic.Finding
import dev.conclave.client.logic.Findings
import dev.conclave.client.logic.ReviewBoard
import dev.conclave.client.logic.ReviewDesk
import dev.conclave.client.logic.ReviewReport
import dev.conclave.client.model.ReviewRow
import dev.conclave.client.reviewFindings
import dev.conclave.client.saveReviewNote
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * Notes on rows the hub does not keep (an imported file, an older hub, an
 * incognito session), per session id, in this app's memory only: as the
 * web's, they never leave the phone and go when the app does.
 */
object ReviewNotesMemory {
    private val notes = HashMap<String, Map<String, ReviewDesk.Note>>()

    @Synchronized
    fun of(sessionId: String): Map<String, ReviewDesk.Note> = notes[sessionId].orEmpty()

    @Synchronized
    fun save(sessionId: String, key: String, n: ReviewDesk.Note) {
        val all = notes[sessionId].orEmpty().toMutableMap()
        if (n.isEmpty) all.remove(key) else all[key] = n
        notes[sessionId] = all
    }
}

/** What is typed in a row's fields, the revision it was typed over, and the saved text it started from (web hubRows Draft). */
data class NoteDraft(val note: String, val fix: String, val rev: Long, val fromNote: String, val fromFix: String) {
    val dirty: Boolean get() = note != fromNote || fix != fromFix

    companion object {
        fun of(r: ReviewRow) = NoteDraft(r.note, r.fix, r.revision, r.note, r.fix)
    }
}

/** Where a load stands; UNAVAILABLE: a hub from before review rows (404, 405, 501). */
enum class Load { IDLE, LOADING, READY, UNAVAILABLE, ERROR }

/**
 * The hub's review rows and the notes on them. Unsaved drafts are kept here
 * across views; a save goes over the draft's revision, and a 409 reads the
 * latest so both show and nothing is overwritten until you choose.
 */
abstract class ReviewRowsViewModel(hub: HubRepository) : HubViewModel(hub) {
    val rows = MutableStateFlow<List<ReviewRow>>(emptyList())
    val drafts = MutableStateFlow<Map<String, NoteDraft>>(emptyMap())
    val saving = MutableStateFlow<Set<String>>(emptySet())
    /** A row's last save problem, said under its fields. */
    val saveError = MutableStateFlow<Map<String, String>>(emptyMap())
    val sessionLoads = MutableStateFlow<Map<String, Load>>(emptyMap())
    /** Sessions whose every page was read. */
    val complete = MutableStateFlow<Set<String>>(emptySet())
    val sessionErrors = MutableStateFlow<Map<String, String>>(emptyMap())

    /** The finding notice of a row by message id once its transcript was read; null: not in it. */
    val evidence = MutableStateFlow<Map<String, Finding?>>(emptyMap())
    val evidenceLoading = MutableStateFlow<Set<String>>(emptySet())

    protected fun unavailable(e: Exception) = e.isMissingRoute()

    /** Every row of one session, up to [ReviewBoard.SESSION_PAGES] pages. [force] reads it again. Null: nothing to read, or a read is on its way. */
    fun loadSession(sessionId: String, force: Boolean = false): Job? {
        val held = sessionLoads.value[sessionId]
        if (held == Load.LOADING || (!force && (held == Load.READY || held == Load.UNAVAILABLE))) return null
        sessionLoads.value += sessionId to Load.LOADING
        return viewModelScope.launch {
            try {
                var cursor: String? = null
                val got = mutableListOf<ReviewRow>()
                for (n in 0 until ReviewBoard.SESSION_PAGES) {
                    val page = hub.api { it.reviewFindings(cursor, sessionId) }
                    // a hub that ignores sessionId must not mix other sessions in
                    got += page.items.filter { it.sessionId == sessionId }
                    cursor = page.next
                    if (cursor == null) break
                }
                rows.value = ReviewBoard.merge(rows.value, got)
                complete.value = if (cursor == null) complete.value + sessionId else complete.value - sessionId
                sessionLoads.value += sessionId to Load.READY
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                sessionErrors.value += sessionId to errorText(e)
                sessionLoads.value += sessionId to if (unavailable(e)) Load.UNAVAILABLE else Load.ERROR
            }
        }
    }

    fun live(id: String): ReviewRow? = rows.value.firstOrNull { it.id == id }

    fun draftOf(r: ReviewRow): NoteDraft = drafts.value[r.id] ?: NoteDraft.of(r)

    /** Typing: kept while it differs from the saved text. */
    fun edit(r: ReviewRow, note: String = draftOf(r).note, fix: String = draftOf(r).fix) {
        val d = draftOf(r).copy(note = note.take(ReviewDesk.NOTE_MAX), fix = fix.take(ReviewDesk.NOTE_MAX))
        drafts.value = if (d.dirty) drafts.value + (r.id to d) else drafts.value - r.id
        saveError.value -= r.id
    }

    /** Use the saved version (Discard, or a conflict lost on purpose). */
    fun discard(id: String) {
        drafts.value -= id
        saveError.value -= id
    }

    /** Keep mine: the typed text over the latest revision. */
    fun keepMine(r: ReviewRow) {
        val d = draftOf(r).copy(rev = r.revision, fromNote = r.note, fromFix = r.fix)
        drafts.value += r.id to d
        save(r)
    }

    fun save(r: ReviewRow) {
        val d = drafts.value[r.id] ?: return
        if (r.id in saving.value || !d.dirty) return
        saving.value += r.id
        viewModelScope.launch {
            try {
                val saved = ReviewBoard.clean(hub.api { it.saveReviewNote(r.id, d.note, d.fix, d.rev) })
                if (saved == null || saved.id != r.id) {
                    saveError.value += r.id to "The hub sent back something else. Nothing was changed here."
                    return@launch
                }
                rows.value = ReviewBoard.merge(rows.value, listOf(saved))
                // text typed while the save was on the way stays, over the new revision
                val cur = drafts.value[r.id] ?: d
                val next = cur.copy(rev = saved.revision, fromNote = saved.note, fromFix = saved.fix)
                drafts.value = if (next.dirty) drafts.value + (r.id to next) else drafts.value - r.id
                say("Saved on the hub.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                when {
                    e is ConclaveApiException && e.status == 409 -> {
                        loadSession(r.sessionId, force = true)
                        // the conflict shows once the newer revision is read
                    }
                    unavailable(e) -> saveError.value += r.id to "This hub cannot keep notes yet."
                    else -> saveError.value += r.id to errorText(e)
                }
            } finally {
                saving.value -= r.id
            }
        }
    }

    /**
     * Closes or reopens a finding: what went wrong, or null. The saved notes go
     * along unchanged, so text typed below stays a draft. Runs on when the page is left.
     */
    suspend fun saveStatus(row: ReviewRow, status: String, reason: String?): String? = viewModelScope.async {
        val r = live(row.id) ?: row
        try {
            val saved = ReviewBoard.clean(hub.api { it.saveReviewNote(r.id, r.note, r.fix, r.revision, status, reason) })
            if (saved == null || saved.id != r.id) return@async "The hub sent back something else. Nothing was changed here."
            rows.value = ReviewBoard.merge(rows.value, listOf(saved))
            val d = drafts.value[r.id]
            if (d != null && d.rev == r.revision) drafts.value += r.id to d.copy(rev = saved.revision)
            if ((saved.status ?: "open") == status) null else "This hub cannot close findings yet. Update the hub."
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e !is ConclaveApiException || e.status != 409) return@async errorText(e)
            loadSession(r.sessionId, force = true)?.join()
            if ((live(r.id)?.revision ?: 0) > r.revision) "This finding was saved elsewhere first. The latest version is shown now. Try again to change it."
            else "Someone saved first, and the latest version could not be read. Try again in a moment."
        }
    }.await()

    /** Reads the row's session transcript for its runs and evidence (web Load the evidence). */
    fun loadEvidence(row: ReviewRow) {
        if (row.id in evidence.value || row.sessionId in evidenceLoading.value) return
        evidenceLoading.value += row.sessionId
        viewModelScope.launch {
            try {
                val found = hub.api { it.messages(row.sessionId) }.mapNotNull { m -> Findings.of(m)?.let { m.id to it } }.toMap()
                evidence.value += rows.value.filter { it.sessionId == row.sessionId }.associate { it.id to found[it.id] }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                say("Could not read the evidence. ${errorText(e)}")
            } finally {
                evidenceLoading.value -= row.sessionId
            }
        }
    }
}

/**
 * One Security session's review desk (web ReviewDesk.tsx): its hub rows
 * (notes saved there), an imported report, filters and the picked row. Kept
 * while the session is open, so Chat and back loses nothing; the imported
 * file goes with it.
 */
class ReviewDeskViewModel(hub: HubRepository, val sessionId: String, val incognito: Boolean) : ReviewRowsViewModel(hub) {
    val imported = MutableStateFlow<ReviewDesk.Imported?>(null)
    val importError = MutableStateFlow<String?>(null)
    val source = MutableStateFlow(ReviewDesk.Source.SESSION)
    val group = MutableStateFlow(ReviewDesk.ALL)
    val query = MutableStateFlow("")
    val picked = MutableStateFlow<String?>(null)
    val memory = MutableStateFlow(ReviewNotesMemory.of(sessionId))
    private var imports = 0

    fun pickSource(s: ReviewDesk.Source) {
        source.value = s
        group.value = ReviewDesk.ALL
        picked.value = null
    }

    /** A parsed file replaces the last one. */
    fun setImport(name: String, report: ReviewReport) {
        imported.value = ReviewDesk.Imported(name, report, ReviewDesk.importItems(report, ++imports))
        importError.value = null
        pickSource(ReviewDesk.Source.IMPORT)
    }

    fun importFailed(name: String, message: String) {
        importError.value = "$name was not imported: $message. Nothing on the desk changed."
    }

    fun removeImport() {
        imported.value = null
        pickSource(ReviewDesk.Source.SESSION)
    }

    /** A note kept on this phone only. */
    fun saveLocal(key: String, n: ReviewDesk.Note) {
        ReviewNotesMemory.save(sessionId, key, n)
        memory.value = ReviewNotesMemory.of(sessionId)
    }

    /** The notes on screen and in the draft: the hub's for its rows, this phone's for the rest. */
    fun notes(findings: List<ReviewDesk.Item>, rows: List<ReviewRow>, memory: Map<String, ReviewDesk.Note>): Map<String, ReviewDesk.Note> {
        val out = memory.toMutableMap()
        if (!incognito) for (f in findings) {
            val r = rows.firstOrNull { it.id == f.messageId && it.sessionId == sessionId } ?: continue
            if (r.note.isNotEmpty() || r.fix.isNotEmpty()) out[f.key] = ReviewDesk.Note(r.note, r.fix, r.revision) else out.remove(f.key)
        }
        return out
    }
}

/**
 * Findings across projects (GET /api/review/findings): pages latest first,
 * filters by project and session, a comparison of two sessions of one
 * project with each read whole, and a row's evidence from its transcript.
 */
class ReviewInboxViewModel(hub: HubRepository) : ReviewRowsViewModel(hub) {
    val inbox = MutableStateFlow(Load.IDLE)
    val inboxIds = MutableStateFlow<List<String>>(emptyList())
    val next = MutableStateFlow<String?>(null)
    val loadingMore = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)

    init {
        refresh()
    }

    /** The newest page again, from the top. */
    fun refresh() {
        if (inbox.value == Load.LOADING) return
        inbox.value = Load.LOADING
        viewModelScope.launch {
            try {
                val page = hub.api { it.reviewFindings() }
                rows.value = ReviewBoard.merge(rows.value, page.items)
                inboxIds.value = page.items.mapNotNull { ReviewBoard.clean(it)?.id }
                next.value = page.next?.takeIf { it.isNotEmpty() }
                error.value = null
                inbox.value = Load.READY
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error.value = errorText(e)
                inbox.value = if (unavailable(e)) Load.UNAVAILABLE else Load.ERROR
            }
        }
    }

    fun loadMore() {
        val cursor = next.value ?: return
        if (loadingMore.value) return
        loadingMore.value = true
        viewModelScope.launch {
            try {
                val page = hub.api { it.reviewFindings(cursor) }
                rows.value = ReviewBoard.merge(rows.value, page.items)
                inboxIds.value = (inboxIds.value + page.items.mapNotNull { ReviewBoard.clean(it)?.id }).distinct()
                next.value = page.next?.takeIf { it.isNotEmpty() }
                error.value = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // a failed Load more keeps the rows already shown
                error.value = errorText(e)
            } finally {
                loadingMore.value = false
            }
        }
    }
}
