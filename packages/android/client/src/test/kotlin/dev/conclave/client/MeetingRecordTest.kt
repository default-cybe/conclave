package dev.conclave.client

import dev.conclave.client.logic.MeetingRecord
import dev.conclave.client.model.MeetingAnswer
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** A meeting's answers, Add to chat and Settings, Meetings; expected values come from the web code (overlay/model.ts, MeetingPage.tsx). */
class MeetingRecordTest {
    private val spoken = MeetingAnswer(
        createdAt = 1000, speechEndAt = 1000, finalAt = 1200, receivedAt = 1300, requestAt = 1350,
        firstTokenAt = 1800, paintedAt = 1900, doneAt = 3400, segmentEndAt = 1000, model = "anthropic/haiku-5-5",
    )
    private val asked = MeetingAnswer(createdAt = 5000, firstTokenAt = 5600, doneAt = 17000)

    @Test
    fun timingsMatchTheWeb() {
        assertEquals("First word 0.9 s after they stopped, done in 2.4 s, haiku-5-5", MeetingRecord.answerTimings(spoken))
        assertEquals("Speech end, final 0.2 s, hub 0.3 s, request 0.3 s, first token 0.8 s, painted 0.9 s", MeetingRecord.answerSteps(spoken))
        assertEquals("First word 0.6 s after you asked, done in 12 s", MeetingRecord.answerTimings(asked))
        assertEquals("Asked, first token 0.6 s", MeetingRecord.answerSteps(asked))
        assertEquals("Speech end to first word: p50 0.9 s, p95 1.5 s (2)", MeetingRecord.latencyLine(listOf(spoken, spoken.copy(paintedAt = 2500), asked)))
        assertNull(MeetingRecord.latencyLine(listOf(asked)))
        assertNull(MeetingRecord.answerTimings(MeetingAnswer(createdAt = 1)))
        assertEquals("0.8 s", MeetingRecord.seconds(850))
        assertEquals("12 s", MeetingRecord.seconds(12_400))
    }

    @Test
    fun parsesAnAnswer() {
        val p = MeetingRecord.parseAnswer("Say this:\n- First point\n  goes on\n* Second\nSource: notes.md\n")
        assertEquals(listOf("First point goes on", "Second"), p.bullets)
        assertEquals("notes.md", p.source)
        assertEquals("", p.rest)
        val plain = MeetingRecord.parseAnswer("Plain text\nmore")
        assertEquals(emptyList(), plain.bullets)
        assertNull(plain.source)
        assertEquals("Plain text more", plain.rest)
    }

    @Test
    fun recentChatsAreTopLevelAndNewestFirst() {
        val list = listOf(
            Session(id = "old", kind = SessionKind.CHAT, updatedAt = 1),
            Session(id = "new", kind = SessionKind.AGENT, updatedAt = 5),
            Session(id = "gone", kind = SessionKind.CHAT, updatedAt = 9, archived = true),
            Session(id = "sub", updatedAt = 8, parentId = "new"),
        )
        assertEquals(listOf("new", "old"), MeetingRecord.recentChats(list).map { it.id })
        assertEquals(listOf("new"), MeetingRecord.recentChats(list, limit = 1).map { it.id })
    }

    @Test
    fun speechToTextChoice() {
        val secrets: JsonElement = Json.parseToJsonElement("""{"values":["stt.assemblyai","github.token"],"providers":["anthropic"]}""")
        val values = MeetingRecord.secretValues(secrets)
        assertEquals(setOf("stt.assemblyai", "github.token"), values)
        assertEquals("assemblyai", MeetingRecord.memberStt(values))
        assertEquals("deepgram", MeetingRecord.memberStt(values + "stt.deepgram"))
        assertEquals("local", MeetingRecord.chosenStt("local", member = false, values = values))
        assertEquals("assemblyai", MeetingRecord.chosenStt("local", member = true, values = values))
        assertEquals("assemblyai", MeetingRecord.chosenStt(null, member = false, values = values))
        val keyed = { p: String -> p == "local" || MeetingRecord.sttSecret(p) in values }
        assertEquals("Deepgram, once you save a key. Until then the overlay says no key is set; it never switches to Local by itself.", MeetingRecord.sttInUse("deepgram", keyed))
        assertEquals("AssemblyAI. If it cannot connect, the overlay says why with a Retry and keeps trying; it never switches to Local by itself.", MeetingRecord.sttInUse("assemblyai", keyed))
        assertEquals("Local, on this computer (slower, uses your computer).", MeetingRecord.sttInUse("local", keyed))
        assertEquals("console.deepgram.com", MeetingRecord.host("https://console.deepgram.com/signup"))
    }
}
