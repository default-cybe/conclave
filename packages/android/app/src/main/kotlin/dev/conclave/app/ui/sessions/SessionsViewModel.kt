package dev.conclave.app.ui.sessions

import androidx.lifecycle.viewModelScope
import dev.conclave.app.data.HubRepository
import dev.conclave.app.data.SettingsStore
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.client.logic.ListGroup
import dev.conclave.client.logic.Lists
import dev.conclave.client.logic.SortBy
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.SearchHit
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.SessionPatch
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class SessionsUi(
    val groups: List<ListGroup> = emptyList(),
    val total: Int = 0,
    val messageHits: List<SearchHit> = emptyList(),
)

/**
 * The Chats list ([chats]) or the Code list, or the archive of either
 * ([archived]): a search over titles, and over messages from three letters.
 */
@OptIn(FlowPreview::class)
class SessionsViewModel(hub: HubRepository, private val chats: Boolean?, private val archived: Boolean, private val settings: SettingsStore? = null) : HubViewModel(hub) {
    val query = MutableStateFlow("")

    /** All conversations ([chats] null): its List options (web SessionList.tsx), kept on this phone. */
    data class AllView(val group: Lists.AllGroup = Lists.AllGroup.DATE, val sort: SortBy = SortBy.ACTIVITY, val pinnedOnly: Boolean = false, val archived: Boolean = false)
    val view: StateFlow<AllView> = (settings?.state ?: MutableStateFlow(null))
        .map { s -> s?.let { AllView(Lists.AllGroup.from(it.allGroup), it.allSort, it.allPinned, it.allArchived) } ?: AllView() }
        .stateIn(viewModelScope, SharingStarted.Eagerly, AllView())

    fun setView(v: AllView) {
        viewModelScope.launch { settings?.setAllView(v.group.wire, v.sort, v.pinnedOnly, v.archived) }
    }

    /** This list shows the archive: the Archived page, or All conversations with Archived on. */
    private fun showsArchive() = archived || (chats == null && view.value.archived)
    val refreshing = MutableStateFlow(false)
    private val archive = MutableStateFlow<List<Session>>(emptyList())
    private val messageHits = MutableStateFlow<List<SearchHit>>(emptyList())

    val ui: StateFlow<SessionsUi> = combine(hub.sessions, archive, query, messageHits, view) { live, arch, q, hits, v ->
        val groups = if (chats == null) {
            val tasks = hub.tasks.value.associate { it.id to it.title }
            Lists.all(if (v.archived) arch else live, v.group, v.sort, v.pinnedOnly, q, hub.projects.value, hub.devices.value, tasks, archived = v.archived)
        } else {
            Lists.groups(if (archived) arch else live, chats, q, archived)
        }
        val mine = live.associateBy { it.id }
        SessionsUi(
            groups = groups,
            total = groups.sumOf { it.sessions.size },
            // a hit belongs to this list when its session does (one the app does not hold yet counts for Code); All keeps its view's (Pinned only)
            messageHits = when {
                q.trim().length < 3 || archived || (chats == null && v.archived) -> emptyList()
                chats == null -> Lists.allHits(hits, live, v.pinnedOnly)
                else -> hits.filter { h -> mine[h.sessionId]?.let { it.isChat == chats } ?: !chats }
            },
        )
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SessionsUi())

    init {
        viewModelScope.launch {
            query.debounce(400).distinctUntilChanged().collect { q ->
                messageHits.value = if (q.trim().length >= 3 && !archived) {
                    try {
                        hub.api { it.search(q.trim()) }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        emptyList()
                    }
                } else {
                    emptyList()
                }
            }
        }
        if (archived) viewModelScope.launch { loadArchive() }
        // All conversations reads the archive when Archived is turned on
        if (chats == null) viewModelScope.launch { view.map { it.archived }.distinctUntilChanged().collect { if (it) loadArchive() } }
        if (archived || chats == null) {
            viewModelScope.launch {
                hub.events.collect { e -> if (showsArchive() && (e is EngineEvent.SessionUpdated || e is EngineEvent.SessionDeleted)) loadArchive() }
            }
        }
    }

    private suspend fun loadArchive() {
        try {
            archive.value = hub.api { it.listSessions(archived = true, limit = 200, kind = when (chats) { true -> SessionKind.CHAT; false -> SessionKind.AGENT; null -> null }) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(errorText(e))
        }
    }

    fun refresh() {
        viewModelScope.launch {
            refreshing.value = true
            try {
                hub.refreshAll()
                if (showsArchive()) loadArchive()
            } finally {
                refreshing.value = false
            }
        }
    }

    fun archive(s: Session, archive: Boolean = true) = action(if (archive) "Archived." else "Restored.") {
        val updated = hub.api { it.updateSession(s.id, SessionPatch(archived = archive)) }
        hub.putSession(updated)
        if (showsArchive()) loadArchive()
    }

    fun togglePin(s: Session) = action {
        hub.putSession(hub.api { it.updateSession(s.id, SessionPatch(pinned = !s.pinned)) })
    }

    fun rename(s: Session, title: String) = action {
        if (title.isBlank()) return@action
        val updated = hub.api { it.updateSession(s.id, SessionPatch(title = title.trim())) }
        if (!updated.archived) hub.putSession(updated)
        if (showsArchive()) loadArchive()
    }

    fun delete(s: Session) = action("Deleted.") {
        hub.api { it.deleteSession(s.id) }
        hub.sessions.value = hub.sessions.value.filterNot { it.id == s.id }
        archive.value = archive.value.filterNot { it.id == s.id }
    }
}
