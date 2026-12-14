package dev.conclave.client

import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.Limits
import dev.conclave.client.logic.PendingQueue
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.ChatParticipant
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.LimitWindow
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The composer send path parity (#460, #463, #465, #466, #468, #469): heads-up, drop, queue Edit, Ask aside, Just talk. */
class ComposerSendTest {
    private val h = 3_600_000L
    private val utc = ZoneId.of("UTC")
    private val main = AccountDto("neu", label = "Neu Max", vendor = "anthropic", prefix = "neu")
    private val next = AccountDto("api", label = "Anthropic API", vendor = "anthropic", kind = "api")

    private fun fam(withNext: Boolean) = listOf(
        Limits.Family(
            "anthropic", "Claude",
            listOfNotNull(Limits.FamilyAccount(main, "claude-opus-5-5", Limits.Role.MAIN), if (withNext) Limits.FamilyAccount(next, "claude-opus-5-5", Limits.Role.NEXT) else null),
        ),
    )

    // a 5h window from 0 to 5h, the reset at 5h
    private fun lim(used: Double) = listOf(LimitState("cliproxy", account = "neu", windows = listOf(LimitWindow(name = "5h", usedPercent = used, resetsAt = 5 * h, windowMs = 5 * h, kind = "session"))))

    @Test
    fun headsUpAtFaultNamesTheNextPlan() {
        val r = Limits.headsUp(fam(withNext = true), lim(92.0), fault = 90, now = 3 * h, zone = utc)!!
        assertTrue(r.text.startsWith("neu's 5-hour limit is 92% used, resets "), r.text)
        assertTrue(r.text.endsWith("(in 2h). Then calls go to Anthropic API."), r.text)
        assertEquals("neu:5h:${5 * h}", r.key)
    }

    @Test
    fun headsUpWithoutFallbackSaysTheChatWaits() {
        assertTrue(Limits.headsUp(fam(withNext = false), lim(95.0), fault = 90, now = 3 * h, zone = utc)!!.text.endsWith("Then this chat waits."))
    }

    @Test
    fun noHeadsUpUnderFaultOrAtFull() {
        // 50% at 3h of 5h: fills at 6h, after the reset
        assertNull(Limits.headsUp(fam(true), lim(50.0), fault = 90, now = 3 * h, zone = utc))
        // 100%: the limit notice says it
        assertNull(Limits.headsUp(fam(true), lim(100.0), fault = 90, now = 3 * h, zone = utc))
    }

    @Test
    fun headsUpWhenThePaceFillsItWithin30Minutes() {
        // 89% at 4h of 5h: full at about 4h30m, before the reset and within 30 minutes
        assertTrue(Limits.headsUp(fam(true), lim(89.0), fault = 90, now = 4 * h, zone = utc) != null)
    }

    @Test
    fun windowWordsMatchTheWeb() {
        assertEquals("5-hour", Limits.windowWords("5h"))
        assertEquals("weekly", Limits.windowWords("7d"))
        assertEquals("week, opus", Limits.windowWords("weekly opus"))
        assertEquals("neu", Limits.markedName(main))
        assertEquals("Anthropic API", Limits.markedName(next))
    }

    @Test
    fun askAsideTurnsTheBoxIntoABtwQuestion() {
        assertEquals("/btw why this file?", PendingQueue.asideDraft("  why this file?"))
        assertEquals("/btw ", PendingQueue.asideDraft(""))
        assertTrue(PendingQueue.showsAskAside("why"))
        assertFalse(PendingQueue.showsAskAside("/btw why"))
        assertFalse(PendingQueue.showsAskAside("/BTW"))
    }

    @Test
    fun queueEditJoinsTheBoxOnANewLine() {
        assertEquals("fix it", PendingQueue.editInto("", "fix it"))
        assertEquals("draft\nfix it", PendingQueue.editInto("draft", "fix it"))
    }

    @Test
    fun steerItemsKeepTheirWord() {
        val i = PendingQueue.item("a_1", "go left", emptyList(), "steer", 0)
        assertEquals("steer", i.whenBusy)
        assertEquals(PendingQueue.STEERING, PendingQueue.pendingWord(i.whenBusy))
    }

    @Test
    fun sharedWhenAnyoneIsInOrInvited() {
        assertTrue(PendingQueue.isShared(listOf(ChatParticipant("maya", state = "invited"))))
        assertTrue(PendingQueue.isShared(listOf(ChatParticipant("maya", state = "active"))))
        assertFalse(PendingQueue.isShared(listOf(ChatParticipant("maya", state = "left"), ChatParticipant("sam", state = "removed"))))
        assertFalse(PendingQueue.isShared(emptyList()))
    }

    @Test
    fun dropTakesFilesNotText() {
        assertTrue(Attach.isFileDrag(listOf("image/png")))
        assertTrue(Attach.isFileDrag(listOf("application/pdf")))
        assertFalse(Attach.isFileDrag(listOf("text/plain")))
        assertFalse(Attach.isFileDrag(listOf("text/uri-list", "text/html")))
        assertFalse(Attach.isFileDrag(emptyList()))
    }
}
