package dev.conclave.client

import dev.conclave.client.logic.PrepExtras
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class PrepExtrasTest {
    @Test
    fun prepareWaitsForTheUntickToReachTheHub() = runTest {
        val gate = CompletableDeferred<Unit>()
        val calls = mutableListOf<String>()
        val extras = PrepExtras { ids -> gate.await(); calls += "put $ids" }
        extras.confirmed = listOf("ses_private", "ses_ok")
        launch { extras.set(listOf("ses_ok")) }
        runCurrent()
        launch { extras.after { calls += "prepare" } }
        runCurrent()
        assertEquals(emptyList<String>(), calls)
        gate.complete(Unit)
        runCurrent()
        assertEquals(listOf("put [ses_ok]", "prepare"), calls)
        assertEquals(listOf("ses_ok"), extras.confirmed)
    }

    @Test
    fun aFailedWriteKeepsTheListTheHubHas() = runTest {
        val extras = PrepExtras { throw IllegalStateException("offline") }
        extras.confirmed = listOf("ses_a")
        assertFailsWith<IllegalStateException> { extras.set(listOf("ses_a", "ses_b")) }
        assertEquals(listOf("ses_a"), extras.confirmed)
    }
}
