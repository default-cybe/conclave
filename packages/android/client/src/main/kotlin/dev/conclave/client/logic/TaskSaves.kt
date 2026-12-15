package dev.conclave.client.logic

import dev.conclave.client.model.Task
import dev.conclave.client.model.TaskInput
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * A task's PATCHes, and Start or Review from the task sheet. Every PATCH waits
 * for the one before it; Start and Review first save the typed text, then run
 * from the task the hub returned, so a session never gets stale text. A second
 * tap while one launches is dropped.
 */
class TaskSaves(private val update: suspend (String, TaskInput) -> Task) {
    private val lock = Mutex()
    private var launching = false

    suspend fun save(id: String, patch: TaskInput): Task = lock.withLock { update(id, patch) }

    /** Runs [go] with the saved task, or returns null when a launch is already running; [edits] gives its typed text not saved yet. */
    suspend fun <R> launch(current: () -> Task, edits: (Task) -> TaskInput?, go: suspend (Task) -> R): R? {
        if (launching) return null
        launching = true
        try {
            val t = lock.withLock {
                val cur = current()
                edits(cur)?.let { update(cur.id, it) } ?: cur
            }
            return go(t)
        } finally {
            launching = false
        }
    }
}
