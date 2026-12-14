package dev.conclave.client.logic

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * "Also include chats" in a meeting's prep (web ExtraChats). Writes go to the
 * hub one at a time in tap order, and Prepare waits for them, so an unticked
 * private chat never reaches a prep. A failed write keeps [confirmed].
 */
class PrepExtras(private val write: suspend (List<String>) -> Unit) {
    private val lock = Mutex()

    /** The list the hub has. */
    var confirmed: List<String> = emptyList()

    suspend fun set(ids: List<String>) = lock.withLock {
        write(ids)
        confirmed = ids
    }

    /** Runs [block], such as Prepare, once every write before it is done. */
    suspend fun <T> after(block: suspend () -> T): T = lock.withLock { block() }
}
