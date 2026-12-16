package dev.conclave.client

import dev.conclave.client.logic.ListenEpoch
import dev.conclave.client.logic.ListenWords
import dev.conclave.client.logic.MeetingSegment
import dev.conclave.client.logic.SegmentOutbox
import dev.conclave.client.logic.SegmentSeq
import dev.conclave.client.logic.SttError
import dev.conclave.client.logic.SttMapper
import dev.conclave.client.logic.SttToken
import dev.conclave.client.logic.SttTurn
import dev.conclave.client.model.Meeting
import dev.conclave.client.model.Segment
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Listen on this device; expected values match the iPad's MeetingListenTests.swift and desktop cloud.rs. */
class MeetingListenTest {
    @Test
    fun tokenRequestAddsFormatAndAuth() {
        val dg = SttToken("deepgram", "wss://api.deepgram.com/v1/listen?model=nova-3", "a.b.c").request()!!
        assertEquals("https", dg.url.scheme)
        assertEquals("16000", dg.url.queryParameter("sample_rate"))
        assertEquals("linear16", dg.url.queryParameter("encoding"))
        assertEquals("1", dg.url.queryParameter("channels"))
        assertEquals("Bearer a.b.c", dg.header("Authorization"))
        assertEquals("Token k1", SttToken("deepgram", "wss://x/v1/listen", "k1").request()!!.header("Authorization"))

        val aai = SttToken("assemblyai", "wss://streaming.assemblyai.com/v3/ws?sample_rate=8000", "t").request()!!
        assertEquals("8000", aai.url.queryParameter("sample_rate"))
        assertEquals("pcm_s16le", aai.url.queryParameter("encoding"))
        assertEquals("t", aai.url.queryParameter("token"))
        assertNull(aai.header("Authorization"))
        assertNull(SttToken("deepgram", "https://x", "t").request())
        assertFalse(SttToken("deepgram", "wss://x", "secret").toString().contains("secret"))
        assertEquals("""{"type":"KeepAlive"}""", SttToken("deepgram", "", "").keepAlive)
        assertNull(SttToken("assemblyai", "", "").keepAlive)
    }

    @Test
    fun assemblyTurns() {
        val m = SttMapper("assemblyai", "wss://x/v3/ws?format_turns=true")
        val words = """[{"text":"hello","start":100,"end":300},{"text":"there","start":320,"end":500}]"""
        assertEquals(SttTurn("hello there", false, 100, 500), m.on("""{"type":"Turn","transcript":"hello","end_of_turn":false,"words":$words}"""))
        // unformatted end of turn is not final when format_turns is on
        assertFalse(m.on("""{"type":"Turn","transcript":"hello there","end_of_turn":true,"turn_is_formatted":false,"words":$words}""")!!.final)
        assertEquals(SttTurn("Hello there.", true, 100, 500), m.on("""{"type":"Turn","transcript":"Hello there.","end_of_turn":true,"turn_is_formatted":true,"words":$words}"""))
        assertNull(m.on("""{"type":"Begin"}"""))
        assertFailsWith<SttError> { m.on("""{"error":"bad token"}""") }
        assertFailsWith<SttError> { m.on("not json") }
    }

    @Test
    fun deepgramTurns() {
        val m = SttMapper("deepgram", null)
        fun r(t: String, fin: Boolean, speech: Boolean, start: Double) =
            """{"type":"Results","start":$start,"duration":1.0,"is_final":$fin,"speech_final":$speech,"channel":{"alternatives":[{"transcript":"$t"}]}}"""
        assertEquals(SttTurn("hi", false, 0, 1000), m.on(r("hi", false, false, 0.0)))
        assertEquals(SttTurn("hi all", false, 0, 1000), m.on(r("hi all", true, false, 0.0)))
        assertEquals(SttTurn("hi all how", false, 0, 2000), m.on(r("how", false, false, 1.0)))
        assertEquals(SttTurn("hi all how are you", true, 0, 2000), m.on(r("how are you", true, true, 1.0)))
        assertNull(m.on("""{"type":"UtteranceEnd"}"""))
        assertNull(m.on(r("", false, false, 3.0)))
    }

    @Test
    fun seqAndOutbox() {
        val seq = SegmentSeq()
        val a = seq.segment(SttTurn("a", false, 0, 10), 1000, 5)
        val b = seq.segment(SttTurn("ab", true, 0, 20), 1000, 6)
        val c = seq.segment(SttTurn("c", false, 30, 20), 1000, 7)
        assertEquals(listOf(0, 0, 1), listOf(a.seq, b.seq, c.seq))
        assertEquals(1000L to 1010L, a.startMs to a.endMs)
        assertEquals(6L, b.finalAt)
        assertNull(a.speechEndAt)
        assertEquals(1030L, c.endMs) // never before its start

        val box = SegmentOutbox()
        box.push(a)
        box.push(b)
        assertEquals(listOf(b), box.items) // the final replaced the waiting partial
        repeat(300) { box.push(MeetingSegment.of(it + 10, 0, 0, "x", final = it % 2 == 0)) }
        assertEquals(SegmentOutbox.CAPACITY, box.items.size)
        assertTrue(box.dropped > 0)
        val batch = box.take()
        assertEquals(32, batch.size)
        box.putBack(batch)
        assertEquals(SegmentOutbox.CAPACITY, box.items.size)
        assertEquals(2000, MeetingSegment.of(0, 0, 0, "y".repeat(3000), true).text.length)

        // 20 segments of 4,120 counted bytes: the 48 KiB cap stops the batch at 11, before the 32 limit
        val big = SegmentOutbox()
        repeat(20) { big.push(MeetingSegment.of(it, 0, 0, "z".repeat(2000), true)) }
        assertEquals((0 until 11).toList(), big.take().map { it.seq })
        assertEquals((11 until 20).toList(), big.items.map { it.seq })
    }

    @Test
    fun resumeGoesOnAfterTheStoredFinals() {
        val seq = SegmentSeq()
        // the hub keeps "them" finals up to 4; a partial and the "me" channel do not count
        seq.resume(listOf(Segment(seq = 2), Segment(seq = 4), Segment(seq = 9, final = false), Segment(seq = 7, channel = "me")))
        assertEquals(5, seq.segment(SttTurn("again", true, 0, 1), 0, 0).seq)
        seq.resume(emptyList())
        assertEquals(6, seq.next)
        seq.resume(listOf(Segment(seq = 1)))
        assertEquals(6, seq.next) // never back
    }

    @Test
    fun drainPostsEveryBatchAndKeepsAFailedOne() = runTest {
        val box = SegmentOutbox()
        repeat(70) { box.push(MeetingSegment.of(it, 0, 0, "w", true)) }
        val posted = mutableListOf<Int>()
        box.drain { b -> posted += b.map { it.seq } }
        assertEquals((0 until 70).toList(), posted)
        assertTrue(box.items.isEmpty())

        repeat(70) { box.push(MeetingSegment.of(100 + it, 0, 0, "w", true)) }
        var calls = 0
        assertFailsWith<IllegalStateException> {
            box.drain { if (++calls == 2) error("offline") }
        }
        // the first batch went up; the failed one is back in front of the rest
        assertEquals((132 until 170).toList(), box.items.map { it.seq })
    }

    @Test
    fun staleEpochNeverOpens() {
        val e = ListenEpoch()
        val start = e.next()
        assertTrue(e.isCurrent(start))
        e.next() // pause or stop while the token was on its way
        assertFalse(e.isCurrent(start))
    }

    @Test
    fun listenWords() {
        val m = Meeting(id = "m", status = "live")
        assertTrue(ListenWords.canListen(m, null, "me"))
        assertTrue(ListenWords.canListen(m, "me", "me"))
        assertFalse(ListenWords.canListen(m, "desk", "me"))
        assertTrue(ListenWords.canListen(m.copy(status = "ready"), "desk", "me"))
        assertFalse(ListenWords.canListen(m.copy(status = "ended"), null, "me"))
        assertTrue(ListenWords.tokenLocal(ConclaveApiException(409, "local")))
        assertFalse(ListenWords.tokenLocal(ConclaveApiException(500, "x")))
        assertTrue(ListenWords.stops(ConclaveApiException(404, "gone")))
        assertFalse(ListenWords.stops(ConclaveApiException(503, "busy")))
        assertTrue(listOf("ending", "ended", "failed").all(ListenWords::over))
        assertFalse(listOf("scheduled", "preparing", "ready", "live", "paused").any(ListenWords::over))
    }

    @Test
    fun segmentJsonLeavesOutNulls() {
        val s = ConclaveJson.encodeToString(MeetingSegment.serializer(), MeetingSegment.of(1, 0, 5, "hi", false))
        assertEquals("""{"seq":1,"channel":"them","startMs":0,"endMs":5,"text":"hi","final":false}""", s)
    }
}
