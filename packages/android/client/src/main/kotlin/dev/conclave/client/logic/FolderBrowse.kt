package dev.conclave.client.logic

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** Where Browse… is, why the folder could not be read ([error]) or added as a project ([addError]), and an Add and select in flight. */
data class BrowseState(val path: String, val error: String? = null, val busy: Boolean = false, val addError: String? = null)

/**
 * Browse… in Code's folder sheet (web FolderPicker.tsx FolderBrowser): the
 * folder shown and Add and select (POST /api/projects).
 */
class FolderBrowse(start: String) {
    val state = MutableStateFlow(BrowseState(start))

    /** Into a folder or up one; not while Add and select is in flight, so it selects the folder it added. */
    fun go(to: String) {
        if (!state.value.busy) state.value = BrowseState(to)
    }

    fun read(error: String?) = state.update { it.copy(error = error) }

    /** Select (or Add and select) can go: the folder read, nothing in flight, a name when adding. A failed add does not count. */
    fun canSelect(adding: String?): Boolean = state.value.let { it.error == null && !it.busy } && (adding == null || adding.isNotBlank())

    /** The name was edited or the add closed: the last write's error is old news. */
    fun clearAddError() = state.update { it.copy(addError = null) }

    /** New folder failed: said under the buttons, the folder still reads. */
    fun writeFailed(error: String) = state.update { it.copy(addError = error) }

    /** Adds the folder as a project with [add], then gives the folder to select; null when it failed. */
    suspend fun addAndSelect(add: suspend (String) -> Unit, errorOf: (Exception) -> String): String? {
        val at = state.value.path
        state.update { it.copy(busy = true, addError = null) }
        return try {
            add(at)
            at
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            state.update { it.copy(addError = errorOf(e)) }
            null
        } finally {
            state.update { it.copy(busy = false) }
        }
    }
}
