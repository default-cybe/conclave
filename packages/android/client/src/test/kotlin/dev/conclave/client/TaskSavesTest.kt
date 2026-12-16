package dev.conclave.client

import dev.conclave.client.logic.TaskBoard
import dev.conclave.client.logic.TaskSaves
import dev.conclave.client.model.Task
import dev.conclave.client.model.TaskInput
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class TaskSavesTest {
    private val task = Task(id = "task_1", title = "Ship", description = "old text", project = "uni", due = 1_800_000_000_000)

    @Test
    fun aClearedProjectIsAnEditAndClearsWhenApplied() {
        assertEquals(TaskInput(project = ""), TaskBoard.edits(task, "Ship", "old text", "", " "))
        assertNull(TaskBoard.edits(task.copy(project = null), "Ship", "old text", "", ""))
        val cleared = TaskBoard.apply(task, TaskInput(project = "", due = 0), now = 5)
        assertNull(cleared.project)
        assertNull(cleared.due)
        assertEquals("uni", TaskBoard.apply(task, TaskInput(title = "x"), now = 5).project)
    }

    @Test
    fun startSavesTheTypedTextFirstAndRunsFromTheReturnedTask() = runTest {
        val calls = mutableListOf<String>()
        val saves = TaskSaves { id, p -> calls += "patch"; TaskBoard.apply(task, p).copy(id = id) }
        var typed = "new text"
        val got = saves.launch({ task }, { t -> TaskBoard.edits(t, t.title, typed, "", t.project.orEmpty()) }) { t -> calls += "start"; t.description }
        assertEquals("new text", got)
        assertEquals(listOf("patch", "start"), calls)
    }

    @Test
    fun startWaitsForASaveStillOnItsWay() = runTest {
        val gate = CompletableDeferred<Unit>()
        val calls = mutableListOf<String>()
        val saves = TaskSaves { _, p -> gate.await(); calls += "patch"; TaskBoard.apply(task, p) }
        launch { saves.save(task.id, TaskInput(description = "new text")) }
        runCurrent()
        launch { saves.launch({ task }, { null }) { calls += "start" } }
        runCurrent()
        assertEquals(emptyList<String>(), calls)
        gate.complete(Unit)
        runCurrent()
        assertEquals(listOf("patch", "start"), calls)
    }

    @Test
    fun aSecondTapWhileOneStartsIsDropped() = runTest {
        val gate = CompletableDeferred<Unit>()
        var starts = 0
        val saves = TaskSaves { _, p -> TaskBoard.apply(task, p) }
        launch { saves.launch({ task }, { null }) { starts++; gate.await() } }
        runCurrent()
        assertNull(saves.launch({ task }, { null }) { starts++ })
        gate.complete(Unit)
        runCurrent()
        assertEquals(1, starts)
    }
}
