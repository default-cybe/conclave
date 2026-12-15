package dev.conclave.client.logic

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Whole-value saves (a fallback list) one at a time. [show] gets each edit at once; a save's
 * answer is shown only while no newer edit waits, so a slow reply never puts back an older
 * list; a failed save shows the last value the hub confirmed. Runs on one thread (the UI's).
 */
class SerialSaver<T>(confirmed: T, private val show: (T) -> Unit) {
    private val lock = Mutex()
    private var latest = 0

    /** The last value the hub confirmed. */
    var confirmed: T = confirmed
        private set

    /** A fresh value from the hub, shown when no save is waiting. */
    fun loaded(value: T) {
        confirmed = value
        if (!lock.isLocked) show(value)
    }

    /** Show [next] now, then [call] saves it and answers the hub's value; throws what [call] threw. */
    suspend fun save(next: T, call: suspend (T) -> T) {
        val mine = ++latest
        show(next)
        lock.withLock {
            try {
                confirmed = call(next)
                if (mine == latest) show(confirmed)
            } catch (e: Exception) {
                if (mine == latest) show(confirmed)
                throw e
            }
        }
    }
}
