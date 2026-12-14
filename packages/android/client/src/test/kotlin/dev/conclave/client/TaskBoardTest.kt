package dev.conclave.client

import dev.conclave.client.logic.StateTone
import dev.conclave.client.logic.TaskBoard
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.Task
import dev.conclave.client.model.TaskStatus
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TaskBoardTest {
    private val utc = ZoneId.of("UTC")
    private fun at(s: String) = LocalDateTime.parse(s).atZone(utc).toInstant().toEpochMilli()

    // Wednesday 2026-12-16 10:00 UTC
    private val now = at("2026-12-16T10:00")

    @Test
    fun dueWordsMatchTheWeb() {
        assertNull(TaskBoard.dueWords(null, false, now, utc))
        assertEquals(TaskBoard.Due("due 18:00", StateTone.WARN), TaskBoard.dueWords(at("2026-12-16T18:00"), false, now, utc))
        assertEquals(TaskBoard.Due("due tomorrow", StateTone.WARN), TaskBoard.dueWords(at("2026-12-17T09:00"), false, now, utc))
        assertEquals(TaskBoard.Due("due tomorrow", StateTone.DIM), TaskBoard.dueWords(at("2026-12-17T12:00"), false, now, utc))
        assertEquals(TaskBoard.Due("due Mon", StateTone.DIM), TaskBoard.dueWords(at("2026-12-21T09:00"), false, now, utc))
        assertEquals(TaskBoard.Due("due 3 Jan", StateTone.DIM), TaskBoard.dueWords(at("2027-01-03T09:00"), false, now, utc))
        assertEquals(TaskBoard.Due("overdue", StateTone.FAULT), TaskBoard.dueWords(at("2026-12-16T09:00"), false, now, utc))
        assertEquals(TaskBoard.Due("overdue 2d", StateTone.FAULT), TaskBoard.dueWords(at("2026-12-14T09:00"), false, now, utc))
        assertEquals(TaskBoard.Due("was due yesterday", StateTone.DIM), TaskBoard.dueWords(at("2026-12-15T09:00"), true, now, utc))
    }

    @Test
    fun areasCountProjectAndLabelsOnce() {
        val tasks = listOf(
            Task("a", project = "uni", labels = listOf("uni", "exam")),
            Task("b", labels = listOf("homelab")),
            Task("c", project = "homelab"),
            Task("d", labels = listOf("exam")),
        )
        assertEquals(listOf("exam" to 2, "homelab" to 2, "uni" to 1), TaskBoard.areas(tasks))
        assertTrue(TaskBoard.inArea(tasks[0], "exam"))
        assertTrue(TaskBoard.inArea(tasks[2], "homelab"))
        assertFalse(TaskBoard.inArea(tasks[1], "uni"))
        assertTrue(TaskBoard.inArea(tasks[1], "all"))
    }

    @Test
    fun filterFindsLettersInOrder() {
        val t = Task("a", title = "Fix backup script", project = "homelab", agent = "coder")
        assertTrue(TaskBoard.matches(t, ""))
        assertTrue(TaskBoard.matches(t, "backup"))
        assertTrue(TaskBoard.matches(t, "bkp"))
        assertTrue(TaskBoard.matches(t, "home coder"))
        assertFalse(TaskBoard.matches(t, "zz"))
    }

    @Test
    fun sortsByPriorityDueThenRecency() {
        val list = listOf(
            Task("low", priority = 1, updatedAt = 9),
            Task("late", priority = 2, due = 200, updatedAt = 1),
            Task("soon", priority = 2, due = 100, updatedAt = 1),
            Task("nodue", priority = 2, updatedAt = 5),
        )
        assertEquals(listOf("soon", "late", "nodue", "low"), TaskBoard.sorted(list, TaskStatus.TODO).map { it.id })
        assertEquals(listOf("low", "nodue", "late", "soon"), TaskBoard.sorted(list, TaskStatus.DONE).map { it.id })
    }

    @Test
    fun summaryAndMetaWords() {
        val tasks = listOf(
            Task("a", status = TaskStatus.DOING),
            Task("b", status = TaskStatus.REVIEW, due = now + 1000),
            Task("c", status = TaskStatus.DONE, due = now + 1000),
        )
        assertEquals("1 in progress, 1 to review, 1 due within a day", TaskBoard.summary(tasks, now))
        assertNull(TaskBoard.summary(emptyList(), now))
        assertEquals(listOf("urgent", "uni", "exam", "coder"), TaskBoard.meta(Task("x", priority = 3, project = "uni", labels = listOf("uni", "exam", "more"), agent = "coder")))
        assertEquals(listOf("uni"), TaskBoard.meta(Task("x", status = TaskStatus.DONE, priority = 3, project = "uni", agent = "uni")))
        assertEquals(listOf("homelab", "uni"), TaskBoard.labels(" homelab, ,uni ,"))
    }

    @Test
    fun liveSessionPutsWaitingFirst() {
        val run = Session("r", status = SessionStatus.RUNNING, updatedAt = 9)
        val ask = Session("w", status = SessionStatus.WAITING_INPUT, updatedAt = 1)
        val idle = Session("i", updatedAt = 20)
        assertEquals("w", TaskBoard.liveSession(listOf(run, idle, ask))?.id)
        assertEquals("answer" to StateTone.WARN, TaskBoard.sessionState(ask, now, utc))
        assertEquals("running 4m" to StateTone.SIGNAL, TaskBoard.sessionState(run.copy(createdAt = now - 240_000), now, utc))
        assertNull(TaskBoard.sessionState(idle, now, utc))
    }

    @Test
    fun reviewPromptAsTheWeb() {
        assertEquals(
            "Review the work done for the task \"Ship it\".\n\nAll of it\n\nRead the diff, run the tests, and list bugs first.",
            TaskBoard.reviewPrompt(Task("x", title = "Ship it", description = "All of it")),
        )
    }
}
