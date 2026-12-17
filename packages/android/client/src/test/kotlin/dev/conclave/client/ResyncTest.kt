package dev.conclave.client

import dev.conclave.client.logic.Transcript
import dev.conclave.client.logic.TranscriptReducer
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Message
import dev.conclave.client.model.QueuedMessage
import dev.conclave.client.model.Role
import dev.conclave.client.model.TextBlock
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
        val r = TranscriptReducer.resynced(t, fresh, before = t.messages.map { it.id }.toSet())
        assertEquals(listOf("m1", "m2", "m3"), r.messages.map { it.id })
    }

    @Test
    fun `an empty page empties the chat`() {
        val t = held(1, 2)
        assertEquals(2, TranscriptReducer.loaded(t, emptyList(), paged = true).messages.size)
        assertTrue(TranscriptReducer.resynced(t, emptyList(), before = setOf("m1", "m2")).messages.isEmpty())
    }

    @Test
    fun `a message that came live while the page was out stays`() {
        val t = held(1, 2)
        val r = TranscriptReducer.resynced(t, listOf(msg(1)), before = setOf("m1"))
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
        val r = TranscriptReducer.resynced(t, listOf(kept), before = setOf("m1", "m2"))
        assertEquals(setOf("t1"), r.runningTools)
        assertEquals(mapOf("t1" to "a"), r.toolProgress)
        assertEquals(listOf("q1"), r.queue.map { it.id })
    }

    @Test
    fun `older follows the page`() {
        val full = (1L..TranscriptReducer.PAGE.toLong()).map { msg(it) }
        assertTrue(TranscriptReducer.resynced(held(1), full, emptySet()).older)
        assertFalse(TranscriptReducer.resynced(held(1).copy(older = true), listOf(msg(1)), emptySet()).older)
    }

    @Test
    fun `a delta lands on the last message and on an earlier one`() {
        var t = held(1, 2)
        t = TranscriptReducer.apply(t, EngineEvent.MessageDelta("s1", "m2", text = "!"))
        t = TranscriptReducer.apply(t, EngineEvent.MessageDelta("s1", "m1", text = "?"))
        t = TranscriptReducer.apply(t, EngineEvent.MessageDelta("s1", "m3", text = "new"))
        assertEquals(listOf("1?", "2!", "new"), t.messages.map { (it.content.single() as TextBlock).text })
    }
}
