package dev.conclave.client

import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.Limits
import dev.conclave.client.logic.PendingQueue
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.Attachment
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
        // a .txt file says text/plain too: the drop decides by its URI
        assertTrue(Attach.isFileDrag(listOf("text/plain")))
        assertFalse(Attach.isFileDrag(listOf("text/uri-list")))
        assertFalse(Attach.isFileDrag(emptyList()))
        assertTrue(Attach.isFileUri("content"))
        assertTrue(Attach.isFileUri("file"))
        assertFalse(Attach.isFileUri("https"))
        assertFalse(Attach.isFileUri(null))
    }

    private val pdf = Attachment(mediaType = "application/pdf", data = "AA==", name = "a.pdf")

    @Test
    fun steerSendsIntoTheRunningTurnButNeverAnAside() {
        val r = PendingQueue.busyInput("a_1", "go left", listOf(pdf), "steer")
        assertEquals("steer", r.whenBusy)
        assertEquals("a_1", r.pendingId)
        assertEquals(listOf(pdf), r.attachments)
        assertNull(PendingQueue.busyInput("a_2", "later", emptyList(), "queue").attachments)
        assertTrue(PendingQueue.steers("go left", running = true))
        assertFalse(PendingQueue.steers("go left", running = false))
        // Steer on a /btw question routes it as the side question, never into the turn
        assertFalse(PendingQueue.steers("/btw why this file?", running = true))
        assertFalse(PendingQueue.steers("  /BTW why", running = true))
    }

    @Test
    fun ctrlOrCmdEnterSteersWhileATurnRuns() {
        assertEquals("steer", PendingQueue.keySend(enter = true, ctrlOrMeta = true, running = true, canSteer = true))
        assertEquals("send", PendingQueue.keySend(enter = true, ctrlOrMeta = true, running = true, canSteer = false))
        assertEquals("send", PendingQueue.keySend(enter = true, ctrlOrMeta = true, running = false, canSteer = true))
        // plain Enter stays a new line on Android
        assertNull(PendingQueue.keySend(enter = true, ctrlOrMeta = false, running = true, canSteer = true))
        assertNull(PendingQueue.keySend(enter = false, ctrlOrMeta = true, running = true, canSteer = true))
    }

    @Test
    fun askAsideTakesNoFiles() {
        assertFalse(PendingQueue.showsAskAside("why", files = 1))
        assertTrue(PendingQueue.showsAskAside("why", files = 0))
        assertTrue(PendingQueue.asideRefusal("/btw why", files = 1)!!.startsWith("Ask aside takes no files"))
        assertNull(PendingQueue.asideRefusal("/btw why", files = 0))
        assertNull(PendingQueue.asideRefusal("why", files = 2))
    }

    @Test
    fun queuedEditOnlyWhenEveryFileCanComeBack() {
        val withFile = PendingQueue.item("a_1", "see this", listOf(pdf), "queue", 0)
        // after a restart or from another device: the hub lists the file, this app has no bytes
        assertFalse(PendingQueue.canEdit(withFile, null))
        assertFalse(PendingQueue.canEdit(withFile, emptyList()))
        assertTrue(PendingQueue.canEdit(withFile, listOf(pdf)))
        assertTrue(PendingQueue.canEdit(PendingQueue.item("a_2", "words", emptyList(), "queue", 0), null))
    }

    @Test
    fun aRefusedSendComesBackWholeAndNeverMixesWithNewTyping() {
        val png = Attachment(mediaType = "image/png", data = "AA==", name = "b.png")
        val a = PendingQueue.Unsent("A", listOf(pdf))
        // an empty box takes it back whole
        assertEquals(Triple("A", listOf(pdf), emptyList()), PendingQueue.restore("", emptyList(), emptyList(), a))
        assertEquals(Triple("A", listOf(pdf), emptyList()), PendingQueue.restore("  ", emptyList(), emptyList(), a))
        // B and its picture typed while A was on its way: the box keeps only B, A waits apart with only its PDF
        val (t, f, held) = PendingQueue.restore("B", listOf(png), emptyList(), a)
        assertEquals("B" to listOf(png), t to f)
        assertEquals(listOf(a), held)
        // a file alone is typing too
        assertEquals(listOf(a), PendingQueue.restore("", listOf(png), emptyList(), a).third)
        // a second refusal joins the first, each its own
        val c = PendingQueue.Unsent("C", emptyList())
        assertEquals(listOf(a, c), PendingQueue.restore("B", listOf(png), listOf(a), c).third)
    }

    @Test
    fun aSendClearsOnlyTheBoxItSent() {
        val png = Attachment(mediaType = "image/png", data = "AA==", name = "b.png")
        val a = PendingQueue.Unsent("A", listOf(pdf))
        assertTrue(PendingQueue.isSent("A ", listOf(pdf), a))
        // words or a file added while it went: the box stays
        assertFalse(PendingQueue.isSent("A and more", listOf(pdf), a))
        assertFalse(PendingQueue.isSent("A", listOf(pdf, png), a))
        // the loss choice is about A: B in the box is never A
        assertFalse(PendingQueue.isSent("B", listOf(png), a))
    }

    @Test
    fun previewsOnlyKeepMessagesTheQueueStillHolds() {
        val waiting = PendingQueue.item("a_1", "w", listOf(pdf), "queue", 0)
        val previews = mapOf("a_1" to listOf(pdf), "a_2" to listOf(pdf))
        // a_2 ran: the hub's list no longer has it, so its files go
        assertEquals(mapOf("a_1" to listOf(pdf)), PendingQueue.livePreviews(previews, listOf(waiting)))
        assertEquals(emptyMap(), PendingQueue.livePreviews(previews, emptyList()))
        assertTrue(PendingQueue.livePreviews(previews, listOf(waiting, PendingQueue.item("a_2", "w", emptyList(), "queue", 0))) === previews)
    }

    @Test
    fun justTalkRefusesFilesBeforeAnythingGoes() {
        assertTrue(PendingQueue.talkRefusal(1)!!.startsWith("Just talk does not take files"))
        assertNull(PendingQueue.talkRefusal(0))
    }
}
