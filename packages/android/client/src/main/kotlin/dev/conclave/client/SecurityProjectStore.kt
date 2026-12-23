package dev.conclave.client

import dev.conclave.client.logic.SecurityProjects
import dev.conclave.client.model.SecurityLogin
import dev.conclave.client.model.SecurityLoginInput
import dev.conclave.client.model.SecurityProject
import dev.conclave.client.model.SecurityProjectDetail
import dev.conclave.client.model.SecurityProjectPatch
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** A hub from before a route: it does not know the path, or not the method on it. */
fun Throwable.isMissingRoute(): Boolean = this is ConclaveApiException && status in setOf(404, 405, 501)

/** Runs a call on the paired hub. */
interface HubCalls {
    suspend fun <T> api(block: suspend (ConclaveClient) -> T): T
}

/**
 * One Security project as this app holds it (web features/review/projects.ts).
 * It keeps its own [id], so an answer for one project never lands on another,
 * and a read that began before a save never puts the old values back. Role
 * login values pass through [saveLogin] and are not kept. Call from one thread.
 */
class SecurityProjectStore(val id: String, private val hub: HubCalls) {
    /** GONE: this hub keeps projects, but not this one. UNAVAILABLE: a hub from before projects. */
    enum class Status { LOADING, READY, GONE, UNAVAILABLE, ERROR }

    /** [error] with a [detail]: the last read failed, so it may be old. */
    data class State(val status: Status = Status.LOADING, val detail: SecurityProjectDetail? = null, val error: Exception? = null)

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private val reading = Mutex()
    private var clock = 0
    private var lastStart = 0

    /** Logins have no one time to compare, and a removed one has none: a read that began before a change keeps the list held here. */
    private var loginEdits = 0

    /** Reads the project. One read at a time; asked for during one, it reads once more, so the last answer is never an old one. */
    suspend fun load() {
        val asked = ++clock
        reading.withLock {
            if (lastStart > asked) return
            lastStart = ++clock
            read()
        }
    }

    private suspend fun read() {
        val edits = loginEdits
        try {
            val d = SecurityProjects.clean(id, hub.api { it.securityProject(id) })
            _state.update { s ->
                val held = s.detail
                State(
                    Status.READY,
                    d.copy(
                        project = if (held != null && held.project.updatedAt > d.project.updatedAt) held.project else d.project,
                        logins = if (held != null && edits != loginEdits) held.logins else d.logins,
                    ),
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e.isMissingRoute()) _state.value = missing() else failed(e)
        }
    }

    private fun failed(e: Exception) = _state.update { if (it.detail != null) it.copy(error = e) else State(Status.ERROR, error = e) }

    /** An old hub and a deleted project both answer 404: the list tells them apart. */
    private suspend fun missing(): State = try {
        hub.api { it.securityProjects() }
        State(Status.GONE)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        if (e.isMissingRoute()) State(Status.UNAVAILABLE) else State(Status.ERROR, error = e)
    }

    /** Saves a change. On a 409 the latest copy is read before this throws, so [state] shows what changed. */
    suspend fun patch(p: SecurityProjectPatch): SecurityProject {
        val saved = try {
            hub.api { it.updateSecurityProject(id, p) }
        } catch (e: ConclaveApiException) {
            if (e.status == 409) load()
            throw e
        }
        check(saved.id == id) { "The hub answered for another project" }
        change { it.copy(project = saved) }
        return saved
    }

    suspend fun saveLogin(input: SecurityLoginInput, loginId: String?): SecurityLogin {
        val saved = hub.api { it.saveSecurityLogin(id, input, loginId) }
        loginEdits++
        change { d ->
            val list = d.logins.orEmpty()
            d.copy(logins = if (list.any { it.id == saved.id }) list.map { if (it.id == saved.id) saved else it } else list + saved)
        }
        return saved
    }

    suspend fun removeLogin(loginId: String) {
        try {
            hub.api { it.removeSecurityLogin(id, loginId) }
        } catch (e: ConclaveApiException) {
            // gone already is what was asked for
            if (e.status != 404) throw e
        }
        loginEdits++
        change { d -> d.copy(logins = d.logins?.filter { it.id != loginId }) }
    }

    private fun change(f: (SecurityProjectDetail) -> SecurityProjectDetail) = _state.update { s -> s.copy(detail = s.detail?.let(f)) }
}
