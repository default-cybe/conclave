package dev.conclave.client.logic

import dev.conclave.client.model.Session
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Commands that outlive the screen that started them, and lists that run one by one. */
object Commands {
    /**
     * Runs [block] in [scope]: the app's, so closing Search does not cancel a
     * call on its way (a routine started, a new chat to open). A cancel is
     * passed on, never shown as an error.
     */
    fun launch(scope: CoroutineScope, onError: (Throwable) -> Unit, block: suspend () -> Unit): Job = scope.launch {
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            onError(e)
        }
    }

    /** [act] on each id in turn; one that fails stays for a retry and the rest still run. The ids left, and the first error. */
    suspend fun each(ids: List<String>, act: suspend (String) -> Unit): Pair<List<String>, Throwable?> {
        val left = mutableListOf<String>()
        var first: Throwable? = null
        for (id in ids) {
            try {
                act(id)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                left += id
                if (first == null) first = e
            }
        }
        return left to first
    }
}

/** The session list after a reload: a shared chat's session, fetched on its own, stays whichever load lands last. */
object SharedSessions {
    fun merge(fresh: List<Session>, previous: List<Session>, shared: Set<String>): List<Session> =
        (fresh + previous.filter { it.id in shared }).distinctBy { it.id }

    /** The main list landed before the imported and delegated groups: those keep what they showed until their own reload. */
    fun mainFirst(top: List<Session>, previous: List<Session>, shared: Set<String>): List<Session> =
        merge(top + previous.filter(::grouped), previous, shared)

    /** Then the imported and delegated groups land: only they are replaced, so a chat made or deleted live meanwhile stays as it is. */
    fun groupsLanded(groups: List<Session>, current: List<Session>): List<Session> {
        val ids = groups.map { it.id }.toSet()
        return current.filterNot { grouped(it) || it.id in ids } + groups
    }

    private fun grouped(s: Session) = "delegated" in s.tags || Imported.inImported(s)
}

/**
 * Which sign in is in use (HubRepository): a reply for an older one is dropped.
 * The check and the write run as one step against a switch, so a late reply
 * can never land after the switch cleared the lists.
 */
class SignInGate {
    @Volatile
    var current = 0
        private set

    /** A sign in, sign out or account switch: replies for the one before are refused from now on. */
    @Synchronized
    fun next(): Int = ++current

    /** Runs [write] only while [g] is still the sign in in use; false when it was dropped. */
    @Synchronized
    fun publish(g: Int, write: () -> Unit): Boolean {
        if (g != current) return false
        write()
        return true
    }
}

/** A message search hit opens its chat at that message: the ids each row of the list shows. */
object MessageFocus {
    fun ids(u: ChatUnit): List<String> = when (u) {
        is ChatUnit.User -> listOf(u.message.id)
        is ChatUnit.Reply -> u.messages.map { it.id }
        is ChatUnit.Aside -> listOf(u.message.id)
        is ChatUnit.Notice -> listOf(u.message.id)
        is ChatUnit.Switch -> emptyList()
    }

    fun ids(i: ChatItem): List<String> = when (i) {
        is ChatItem.User -> listOf(i.message.id)
        is ChatItem.Assistant -> listOf(i.message.id)
        is ChatItem.Aside -> listOf(i.message.id)
        is ChatItem.Notice -> listOf(i.message.id)
        is ChatItem.Summary -> listOf(i.message.id)
        is ChatItem.Jury -> i.answers.map { it.id } + listOfNotNull(i.verdict?.id)
        is ChatItem.Turn -> i.messages.map { it.id }
    }
}
