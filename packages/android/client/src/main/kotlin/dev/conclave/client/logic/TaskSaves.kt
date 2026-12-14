package dev.conclave.client.logic

import dev.conclave.client.model.Task
import dev.conclave.client.model.TaskInput

/** A task's PATCHes, and Start or Review from the task sheet. */
class TaskSaves(private val update: suspend (String, TaskInput) -> Task) {
    suspend fun save(id: String, patch: TaskInput): Task = update(id, patch)

    /** Runs [go] with the task; [edits] gives its typed text not saved yet. */
    suspend fun <R> launch(current: () -> Task, edits: (Task) -> TaskInput?, go: suspend (Task) -> R): R? = go(current())
}
