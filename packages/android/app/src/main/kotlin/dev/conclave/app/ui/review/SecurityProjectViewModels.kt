package dev.conclave.app.ui.review

import androidx.lifecycle.viewModelScope
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.SecurityProjectStore
import dev.conclave.client.bugs
import dev.conclave.client.createSecurityProject
import dev.conclave.client.isMissingRoute
import dev.conclave.client.logic.ReviewBoard
import dev.conclave.client.logic.SecurityProjects
import dev.conclave.client.logic.Start
import dev.conclave.client.mailAccounts
import dev.conclave.client.model.MailAccount
import dev.conclave.client.model.MePatch
import dev.conclave.client.model.SecurityBug
import dev.conclave.client.model.SecurityLoginInput
import dev.conclave.client.model.SecurityProjectInput
import dev.conclave.client.model.SecurityProjectItem
import dev.conclave.client.model.SecurityProjectPatch
import dev.conclave.client.securityProjects
import dev.conclave.client.updateMe
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [error] with READY: the last read failed, so [items] may be old. */
data class ProjectsLoad(val load: Load = Load.LOADING, val items: List<SecurityProjectItem> = emptyList(), val error: String? = null)

/** The list of projects, last worked in first, as the hub sends it. */
class SecurityProjectsViewModel(hub: HubRepository) : HubViewModel(hub) {
    val list = MutableStateFlow(ProjectsLoad())
    private var reading: Job? = null

    /** Reads again; a read still on its way is dropped, so an old answer never lands over a newer one. */
    fun refresh() {
        reading?.cancel()
        reading = viewModelScope.launch {
            try {
                list.value = ProjectsLoad(Load.READY, hub.api { it.securityProjects() })
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                list.update {
                    when {
                        e.isMissingRoute() -> ProjectsLoad(Load.UNAVAILABLE)
                        it.load == Load.READY -> it.copy(error = errorText(e))
                        else -> ProjectsLoad(Load.ERROR, error = errorText(e))
                    }
                }
            }
        }
    }
}

/** [error] with READY: the last read failed, so [items] may be old. */
data class BugsLoad(val load: Load = Load.LOADING, val items: List<SecurityBug> = emptyList(), val error: String? = null)

/** The Bug dashboard's list. */
class BugsViewModel(hub: HubRepository) : HubViewModel(hub) {
    val list = MutableStateFlow(BugsLoad())
    private var reading: Job? = null

    /** Security back on for the account, as its row in Settings does. */
    fun turnOn() = action {
        val me = hub.me.value ?: return@action
        val modes = Start.modesWith(me.preferences, "security", true)
        hub.api { it.updateMe(MePatch(modes = modes)) }
        hub.me.value = me.copy(preferences = me.preferences.copy(modes = modes))
    }

    fun refresh() {
        reading?.cancel()
        list.update { if (it.load == Load.ERROR) BugsLoad() else it }
        reading = viewModelScope.launch {
            try {
                list.value = BugsLoad(Load.READY, hub.api { it.bugs() })
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                list.update {
                    when {
                        e.isMissingRoute() -> BugsLoad(Load.UNAVAILABLE)
                        it.load == Load.READY -> it.copy(error = reason(e))
                        else -> BugsLoad(Load.ERROR, error = reason(e))
                    }
                }
            }
        }
    }
}

/** What is wrong with the New project form. [open]: the project this folder is already. */
data class NewProjectProblem(val on: On, val text: String, val open: String? = null) {
    enum class On { NAME, FOLDER, IN_SCOPE, OUT_OF_SCOPE, HUB }
}

class NewProjectViewModel(hub: HubRepository) : HubViewModel(hub) {
    val busy = MutableStateFlow(false)
    val problem = MutableStateFlow<NewProjectProblem?>(null)

    fun create(name: String, device: String, cwd: String?, inside: String, outside: String, brief: String, onDone: (String) -> Unit) {
        if (busy.value) return
        val inWrong = SecurityProjects.hostsProblem(inside)
        val outWrong = SecurityProjects.hostsProblem(outside)
        problem.value = when {
            name.isBlank() -> NewProjectProblem(NewProjectProblem.On.NAME, "Give the project a name.")
            cwd.isNullOrBlank() -> NewProjectProblem(NewProjectProblem.On.FOLDER, "Pick a folder for the project.")
            inWrong != null -> NewProjectProblem(NewProjectProblem.On.IN_SCOPE, inWrong)
            outWrong != null -> NewProjectProblem(NewProjectProblem.On.OUT_OF_SCOPE, outWrong)
            else -> null
        }
        if (problem.value != null || cwd == null) return
        busy.value = true
        viewModelScope.launch {
            try {
                val input = SecurityProjectInput(name.trim(), device, cwd.trim(), brief.trim().ifEmpty { null }, SecurityProjects.hostsOf(inside), SecurityProjects.hostsOf(outside))
                onDone(hub.api { it.createSecurityProject(input) }.id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                problem.value = refused(e, device, cwd)
            } finally {
                busy.value = false
            }
        }
    }

    /** A 409 can mean the folder is a project already: the list says which. */
    private suspend fun refused(e: Exception, device: String, cwd: String): NewProjectProblem {
        val text = if (e.isMissingRoute()) "This hub does not keep Security projects yet. Update the hub." else errorText(e)
        val held = if (e !is ConclaveApiException || e.status != 409) null else try {
            hub.api { it.securityProjects() }.firstOrNull { SecurityProjects.samePlace(it.device, it.cwd, device, cwd) || it.id in text }
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            null
        }
        return NewProjectProblem(NewProjectProblem.On.HUB, if (held == null) text else "This folder is the project ${held.name} already${if (held.archived) ", in Archived" else ""}.", held?.id)
    }
}

/** One open project: its data and saves are [store]'s, its finding rows and their notes the review desk's. */
class SecurityProjectViewModel(hub: HubRepository, id: String) : ReviewRowsViewModel(hub) {
    val store = SecurityProjectStore(id, hub)

    /** The accounts a test inbox can be; null until read. */
    val mail = MutableStateFlow<List<MailAccount>?>(null)
    val mailError = MutableStateFlow<String?>(null)

    init {
        viewModelScope.launch {
            // a note saved here is newer than a read that began before it: merge keeps the higher revision
            store.state.collect { s -> s.detail?.let { rows.value = ReviewBoard.merge(rows.value, it.findings) } }
        }
        followChats()
    }

    /** Reads again once the project's chats go quiet: a hunt posts in bursts. */
    @OptIn(FlowPreview::class)
    private fun followChats() {
        viewModelScope.launch {
            hub.sessions.map { all ->
                val d = store.state.value.detail ?: return@map emptyList()
                val own = d.sessions.mapTo(HashSet()) { it.id }
                all.filter { it.id in own || SecurityProjects.samePlace(it.device, it.cwd, d.project.device, d.project.cwd) }.map { listOf(it.id, it.status, it.title, it.updatedAt) }
            }.distinctUntilChanged().drop(1).debounce(2000).collect { store.load() }
        }
    }

    fun refresh() {
        viewModelScope.launch { store.load() }
    }

    /** Saves a change: what went wrong, or null. */
    suspend fun patch(p: SecurityProjectPatch, done: String? = null): String? = saving(done) { store.patch(p) }

    fun archive(archived: Boolean) {
        val name = store.state.value.detail?.project?.name.orEmpty()
        viewModelScope.launch { patch(SecurityProjectPatch(archived = archived), if (archived) "Archived $name" else "Restored $name")?.let(::say) }
    }

    /** [input] is not kept once the hub has it. */
    suspend fun saveLogin(input: SecurityLoginInput, loginId: String?): String? = saving("Saved the login") { store.saveLogin(input, loginId) }

    suspend fun removeLogin(loginId: String): String? = saving("Removed the login") { store.removeLogin(loginId) }

    fun loadMail() {
        mailError.value = null
        viewModelScope.launch {
            try {
                mail.value = hub.api { it.mailAccounts() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mailError.value = errorText(e)
            }
        }
    }

    /** Runs on when the form that asked is closed, so the page shows what the hub has. */
    private suspend fun saving(done: String?, block: suspend () -> Unit): String? = viewModelScope.async {
        try {
            block()
            if (done != null) say(done)
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            errorText(e)
        }
    }.await()
}
