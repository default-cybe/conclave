package dev.conclave.client

import dev.conclave.client.logic.LiveRate
import dev.conclave.client.logic.Speed
import dev.conclave.client.model.DeltaKind
import dev.conclave.client.model.Message
import dev.conclave.client.model.Usage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** Generation speed (logic/Speed.kt): the words, the exact turn figure and the live estimate. */
class SpeedTest {
    private fun msg(id: String, out: Long, ttft: Long?, stream: Long?) =
        Message(id = id, usage = Usage(outputTokens = out, ttftMs = ttft, streamMs = stream))

    @Test
    fun rateWords() {
        assertEquals("", Speed.rateWords(0.0))
        assertEquals("", Speed.rateWords(0.4))
        assertEquals("42 tok/s", Speed.rateWords(41.6))
        assertEquals("", Speed.rateWords(Double.NaN))
    }

    @Test
    fun secs() {
        assertEquals("4.2", Speed.secs(4200))
        assertEquals("12", Speed.secs(12400))
    }

    @Test
    fun turnSumsCallsAndSkipsOnesWithoutTimes() {
        val s = assertNotNull(
            Speed.turn(
                listOf(
                    msg("a", 300, 1200, 4200),
                    msg("b", 999, null, 5000),
                    msg("c", 312, 800, 6800),
                ),
            ),
        )
        assertEquals(612L, s.tokens)
        assertEquals(9000L, s.genMs)
        assertEquals(1200L, s.ttftMs)
        assertEquals(68.0, s.rate)
        assertEquals("612 output tokens in 9.0 s, first token after 1.2 s", s.detail)
    }

    @Test
    fun turnTooFastOrUnknownIsNull() {
        assertNull(Speed.turn(listOf(msg("a", 50, 1000, 1200))))
        assertNull(Speed.turn(listOf(msg("a", 50, null, null))))
        assertNull(Speed.turn(listOf(msg("a", 0, 1000, 5000))))
    }

    @Test
    fun liveRateCountsTextAndThinkingNotToolInput() {
        val r = LiveRate()
        r.add(DeltaKind.TEXT, 400, 0)
        r.add(DeltaKind.THINKING, 400, 500)
        r.add(DeltaKind.TOOL_INPUT, 4000, 600)
        // 800 chars = 200 tokens over a 5 s window: 40 tok/s, the first tick takes it whole
        assertEquals(40.0, r.tick(1000))
        // nothing new and the samples out of the window: halves, then drops to 0
        assertEquals(20.0, r.tick(6000))
        assertEquals(10.0, r.tick(7000))
        repeat(6) { r.tick(8000L + it * 1000) }
        assertEquals(0.0, r.tick(20000))
    }
}
