package dev.conclave.client

import dev.conclave.client.logic.Transcript
import dev.conclave.client.logic.TranscriptReducer
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Message
import dev.conclave.client.model.QueuedMessage
import dev.conclave.client.model.Role
import dev.conclave.client.model.TextBlock
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolUseBlock
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The hub could not replay what the app missed (a gap, or it restarted):
 * the chat's newest page replaces its history, so a rewind or a delete
 * that happened meanwhile leaves the screen (logic/Transcript.kt resynced).
 */
class ResyncTest {
    private fun msg(seq: Long, vararg content: dev.conclave.client.model.ContentBlock) =
        Message(id = "m$seq", sessionId = "s1", seq = seq, role = Role.ASSISTANT, content = content.toList().ifEmpty { listOf(TextBlock("$seq")) })

    private fun held(vararg seqs: Long) = Transcript("s1", messages = seqs.map { msg(it) })

    @Test
    fun `messages rewound during the gap leave`() {
        val t = held(1, 2, 3, 4, 5)
        val fresh = listOf(msg(1), msg(2), msg(3))
        // an incremental merge cannot remove them
        assertEquals(listOf("m1", "m2", "m3", "m4", "m5"), TranscriptReducer.loaded(t, fresh, paged = true).messages.map { it.id })
        val r = TranscriptReducer.resynced(t, fresh, before = t.messages.associateBy { it.id })
        assertEquals(listOf("m1", "m2", "m3"), r.messages.map { it.id })
    }

    @Test
    fun `an empty page empties the chat`() {
        val t = held(1, 2)
        assertEquals(2, TranscriptReducer.loaded(t, emptyList(), paged = true).messages.size)
        assertTrue(TranscriptReducer.resynced(t, emptyList(), before = t.messages.associateBy { it.id }).messages.isEmpty())
    }

    @Test
    fun `a message that came live while the page was out stays`() {
        val t = held(1, 2)
        val r = TranscriptReducer.resynced(t, listOf(msg(1)), before = t.messages.take(1).associateBy { it.id })
        assertEquals(listOf("m1", "m2"), r.messages.map { it.id })
    }

    @Test
    fun `waiting messages stay and calls of messages gone stop running`() {
        val kept = msg(1, ToolUseBlock(id = "t1"))
        val gone = msg(2, ToolUseBlock(id = "t2"))
        val t = Transcript(
            "s1",
            messages = listOf(kept, gone),
            runningTools = setOf("t1", "t2"),
            toolProgress = mapOf("t1" to "a", "t2" to "b"),
            queue = listOf(QueuedMessage("q1", "next")),
        )
        val r = TranscriptReducer.resynced(t, listOf(kept), before = t.messages.associateBy { it.id })
        assertEquals(setOf("t1"), r.runningTools)
        assertEquals(mapOf("t1" to "a"), r.toolProgress)
        assertEquals(listOf("q1"), r.queue.map { it.id })
    }

    @Test
    fun `older follows the page`() {
        val full = (1L..TranscriptReducer.PAGE.toLong()).map { msg(it) }
        assertTrue(TranscriptReducer.resynced(held(1), full, emptyMap()).older)
        assertFalse(TranscriptReducer.resynced(held(1).copy(older = true), listOf(msg(1)), emptyMap()).older)
    }

    @Test
    fun `a delta lands on the last message and on an earlier one`() {
        var t = held(1, 2)
        t = TranscriptReducer.apply(t, EngineEvent.MessageDelta("s1", "m2", text = "!"))
        t = TranscriptReducer.apply(t, EngineEvent.MessageDelta("s1", "m1", text = "?"))
        t = TranscriptReducer.apply(t, EngineEvent.MessageDelta("s1", "m3", text = "new"))
        assertEquals(listOf("1?", "2!", "new"), t.messages.map { (it.content.single() as TextBlock).text })
    }

    @Test
    fun `a message deleted while the page was out stays deleted`() {
        val t = held(1, 2)
        val before = t.messages.associateBy { it.id }
        val now = TranscriptReducer.apply(t, EngineEvent.MessageDeleted("s1", "m2"))
        assertEquals(listOf("m1"), TranscriptReducer.resynced(now, listOf(msg(1), msg(2)), before).messages.map { it.id })
    }

    @Test
    fun `a reply that ended while the page was out keeps its end`() {
        val t = held(1, 2)
        val before = t.messages.associateBy { it.id }
        val ended = msg(2).copy(content = listOf(TextBlock("done")), stopReason = "end_turn")
        val now = TranscriptReducer.apply(t, EngineEvent.MessageUpdated(ended))
        val r = TranscriptReducer.resynced(now, listOf(msg(1), msg(2)), before)
        assertEquals("end_turn", r.messages.last().stopReason)
        assertEquals("done", (r.messages.last().content.single() as TextBlock).text)
    }

    @Test
    fun `text streamed here and not stored yet stays`() {
        // the hub stores streamed text on a flush: its page can hold less than came live
        val t = Transcript("s1", messages = listOf(msg(1, TextBlock("Hello wor"))))
        val r = TranscriptReducer.resynced(t, listOf(msg(1, TextBlock(""))), t.messages.associateBy { it.id })
        assertEquals("Hello wor", (r.messages.single().content.single() as TextBlock).text)
        // a plain load keeps it too
        assertEquals("Hello wor", (TranscriptReducer.loaded(t, listOf(msg(1, TextBlock("Hel"))), paged = true).messages.single().content.single() as TextBlock).text)
    }

    @Test
    fun `an idle session or a stored result ends a call missed during the gap`() {
        val m = msg(1, ToolUseBlock(id = "t1"), ToolUseBlock(id = "t2"))
        val t = Transcript("s1", messages = listOf(m), runningTools = setOf("t1", "t2"))
        val before = t.messages.associateBy { it.id }
        val withResult = Message(id = "m2", sessionId = "s1", seq = 2, role = Role.USER, content = listOf(ToolResultBlock(toolUseId = "t1")))
        assertEquals(setOf("t2"), TranscriptReducer.resynced(t, listOf(m, withResult), before).runningTools)
        assertTrue(TranscriptReducer.resynced(t, listOf(m), before, idle = true).runningTools.isEmpty())
    }

    @Test
    fun `after a gap every load replaces the history until one lands`() {
        val t = TranscriptReducer.gap(held(1, 2, 3))
        // a retry reads the newest page, not what came after the last message
        assertEquals(null, TranscriptReducer.reloadAfter(t))
        // an older page asked before the gap is not laid in
        assertEquals(null, TranscriptReducer.olderBefore(t.copy(older = true)))
        assertEquals(t, TranscriptReducer.olderPage(t, listOf(msg(0))))
        // nor a load asked before the gap
        assertEquals(t, TranscriptReducer.loaded(t, listOf(msg(4)), paged = false))
        val r = TranscriptReducer.loaded(t, listOf(msg(1)), paged = true, before = t.messages.associateBy { it.id })
        assertEquals(listOf("m1"), r.messages.map { it.id })
        assertFalse(r.stale)
        // without a gap a reload reads from the open reply on
        assertEquals(2L, TranscriptReducer.reloadAfter(held(1, 2, 3)))
    }
}
