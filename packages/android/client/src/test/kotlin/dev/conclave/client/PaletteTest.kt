package dev.conclave.client

import dev.conclave.client.logic.Palette
import dev.conclave.client.logic.Palette.Group
import dev.conclave.client.logic.Palette.Item
import dev.conclave.client.logic.InboxFilter
import dev.conclave.client.logic.ChatItem
import dev.conclave.client.logic.ChatUnit
import dev.conclave.client.logic.Commands
import dev.conclave.client.logic.MessageFocus
import dev.conclave.client.logic.SharedChatWords
import dev.conclave.client.logic.SharedSessions
import dev.conclave.client.model.ChatInviteCard
import dev.conclave.client.model.Message
import dev.conclave.client.model.Session
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Search as the command palette: the web's lib/palette.ts and CommandPalette.tsx rules. */
class PaletteTest {
    private val items = listOf(
        Item("new:chat", Group.ACTIONS, "New chat", top = true),
        Item("theme", Group.ACTIONS, "Switch to dark theme", top = true),
        Item("c:1", Group.CHATS, "Trip plan", top = true),
        Item("s:2", Group.SESSIONS, "Fix login", top = true),
        Item("go:inbox", Group.PAGES, "Inbox", text = "Inbox page approvals"),
        Item("mem:9", Group.MEMORY, "Owner uses pnpm"),
    )

    @Test fun parsesPrefixes() {
        assertEquals('>' to "dark", Palette.parse("> dark"))
        assertEquals(null to "trip", Palette.parse(" trip "))
    }

    @Test fun wordsMatchInAnyOrder() {
        assertTrue(Palette.fuzzyWords("theme dark", "Switch to dark theme") > 0)
        assertEquals(-1.0, Palette.fuzzy("zzz", "Inbox"))
    }

    @Test fun pushRecentKeepsOneAtFrontAndCaps() {
        val list = (1..8).map { "x$it" }
        assertEquals(listOf("x3") + list.filter { it != "x3" }, Palette.pushRecent(list, "x3"))
        assertEquals(Palette.RECENT_MAX, Palette.pushRecent(list, "new").size)
    }

    @Test fun emptyQueryShowsRecentThenActions() {
        val g = Palette.shown(items, "", recent = listOf("go:inbox"))
        assertEquals(listOf(Group.RECENT, Group.ACTIONS), g.map { it.first })
        assertEquals(listOf("go:inbox", "c:1", "s:2"), g[0].second.map { it.id })
    }

    @Test fun prefixesLimitTheGroups() {
        assertEquals(setOf(Group.ACTIONS), Palette.shown(items, ">", emptyList()).map { it.first }.toSet())
        assertEquals(setOf(Group.CHATS, Group.SESSIONS), Palette.shown(items, "@", emptyList()).map { it.first }.toSet())
        assertEquals(listOf("mem:9"), Palette.shown(items, "#pnpm", emptyList()).flatMap { it.second }.map { it.id })
    }

    @Test fun conversationsUnderRecentAreNotRemembered() {
        val recentChat = Palette.shown(items, "", emptyList())[0].second.first { it.id == "c:1" }
        assertEquals(Group.RECENT, recentChat.group)
        assertFalse(Palette.remembered(recentChat))
        assertTrue(Palette.remembered(items[1]))
    }

    @Test fun sharedChatAndInviteWords() {
        val c = ChatInviteCard("x", title = "Trip", owner = "Maya", access = "viewer", history = "all")
        assertEquals("Maya's chat, Viewer", SharedChatWords.cardLine(c))
        assertEquals("Maya invited you as a Viewer, with earlier messages", SharedChatWords.inviteLine(c))
        assertEquals("Maya invited you as a Participant", SharedChatWords.inviteLine(c.copy(access = "participant", history = "joined")))
    }

    @Test fun inboxFilterParts() {
        assertTrue(InboxFilter.ALL.offers() && InboxFilter.ALL.approvals() && InboxFilter.ALL.friends())
        assertFalse(InboxFilter.FRIENDS.approvals() || InboxFilter.FRIENDS.offers())
        assertTrue(InboxFilter.RESULTS.results() && !InboxFilter.RESULTS.alerts())
    }

    // Search closes as soon as a row is picked: a command still waiting on the hub must finish, and say so
    @Test fun aCommandFinishesAfterSearchCloses() = runTest {
        val app = CoroutineScope(SupervisorJob() + StandardTestDispatcher(testScheduler))
        val screen = CoroutineScope(Job() + StandardTestDispatcher(testScheduler))
        var opened = false
        val errors = mutableListOf<Throwable>()
        Commands.launch(app, { errors += it }) {
            delay(500)
            opened = true
        }
        screen.cancel()
        advanceUntilIdle()
        assertTrue(opened)
        assertTrue(errors.isEmpty())
        app.cancel()
    }

    @Test fun aCancelIsPassedOnNotShownAsAnError() = runTest {
        val scope = CoroutineScope(Job() + StandardTestDispatcher(testScheduler))
        val errors = mutableListOf<Throwable>()
        val job = Commands.launch(scope, { errors += it }) { delay(1_000) }
        // started and waiting in delay; advanceUntilIdle would let the delay finish first
        runCurrent()
        job.cancel()
        advanceUntilIdle()
        assertTrue(job.isCancelled)
        assertTrue(errors.isEmpty())
    }

    // Deny selected: one network error leaves that row checked, and the rest are still denied
    @Test fun bulkDenyKeepsOnlyTheFailedForRetry() = runTest {
        val denied = mutableListOf<String>()
        val (left, error) = Commands.each(listOf("a", "b", "c")) { if (it == "b") throw IOException("offline") else denied += it }
        assertEquals(listOf("a", "c"), denied)
        assertEquals(listOf("b"), left)
        assertTrue(error is IOException)
        assertEquals(emptyList<String>() to null, Commands.each(listOf("x")) {})
    }

    // the shared chat's session landed before the session list: the list must not drop it
    @Test fun sharedSessionsSurviveALateListReload() {
        val shared = Session(id = "sh", title = "Maya's trip")
        val stale = Session(id = "gone")
        val fresh = listOf(Session(id = "1"), Session(id = "2"))
        assertEquals(listOf("1", "2", "sh"), SharedSessions.merge(fresh, listOf(stale, shared), setOf("sh")).map { it.id })
        // the list first, then the shared one is put: nothing to keep yet
        assertEquals(listOf("1", "2"), SharedSessions.merge(fresh, emptyList(), setOf("sh")).map { it.id })
        // the list has it too: the fresh copy wins, once
        val renamed = Session(id = "sh", title = "Renamed")
        assertEquals(listOf("Renamed"), SharedSessions.merge(listOf(renamed), listOf(shared), setOf("sh")).filter { it.id == "sh" }.map { it.title })
    }

    // the main list loads before the delegated and imported groups: those do not blink out meanwhile
    @Test fun mainListFirstKeepsTheOtherGroups() {
        val delegated = Session(id = "d", tags = listOf("delegated"))
        val imported = Session(id = "i", tags = listOf("imported"), archived = true)
        val old = Session(id = "old")
        val top = listOf(Session(id = "1"))
        assertEquals(listOf("1", "d", "i"), SharedSessions.mainFirst(top, listOf(old, delegated, imported), emptySet()).map { it.id })
    }

    // a chat made live while the groups load stays; the groups' reply replaces only the groups
    @Test fun groupsLandingKeepLiveChanges() {
        val made = Session(id = "new")
        val oldDelegated = Session(id = "d0", tags = listOf("delegated"))
        val current = listOf(Session(id = "1"), made, oldDelegated)
        val groups = listOf(Session(id = "d", tags = listOf("delegated")), Session(id = "i", tags = listOf("imported"), archived = true))
        assertEquals(listOf("1", "new", "d", "i"), SharedSessions.groupsLanded(groups, current).map { it.id })
    }

    // a reply for the account before a switch never lands, and a switch waits for a write already running
    @Test fun aLateReplyForAnotherSignInIsDropped() {
        val gate = dev.conclave.client.logic.SignInGate()
        val a = gate.current
        var shown = "A"
        assertTrue(gate.publish(a) { shown = "A's list" })
        gate.next()
        assertFalse(gate.publish(a) { shown = "A's late list" })
        assertEquals("A's list", shown)
        val writing = java.util.concurrent.CountDownLatch(1)
        val t = Thread { gate.publish(gate.current) { writing.countDown(); Thread.sleep(200); shown = "B's list" } }
        t.start()
        writing.await()
        gate.next()
        // next() returned only after the write in progress ended
        assertEquals("B's list", shown)
        t.join()
    }

    // a member never finds Shares, Friends or Remote access, not even under Recent
    @Test fun memberSearchLeavesOutOwnerPages() {
        val keys = { owner: Boolean -> Palette.pages(owner, meetings = true).map { it.first } }
        assertTrue(keys(true).containsAll(listOf("shares", "friends", "remote")))
        assertTrue(keys(false).none { it in Palette.OWNER_PAGES })
        assertFalse("meetings" in Palette.pages(owner = true, meetings = false).map { it.first })
        val member = Palette.pages(owner = false, meetings = true).map { (k, l, w) -> Item("go:$k", Group.PAGES, l, text = "$l $w") }
        val shown = Palette.shown(member, "", recent = listOf("go:shares", "go:usage")).flatMap { it.second }.map { it.id }
        assertEquals(listOf("go:usage"), shown)
        assertTrue(Palette.shown(member, "shares", emptyList()).flatMap { it.second }.none { it.id == "go:shares" })
    }

    // a message hit names one message: the row that shows it is found, even inside a reply or a jury
    @Test fun aMessageHitFindsItsRow() {
        val reply = ChatUnit.Reply(listOf(Message(id = "a1"), Message(id = "a2")), user = null, model = null)
        assertTrue("a2" in MessageFocus.ids(reply))
        assertEquals(listOf("u1"), MessageFocus.ids(ChatUnit.User(Message(id = "u1"))))
        val jury = ChatItem.Jury("g", listOf(Message(id = "j1")), verdict = Message(id = "v"))
        assertEquals(listOf("j1", "v"), MessageFocus.ids(jury))
        assertEquals(listOf("t1", "t2"), MessageFocus.ids(ChatItem.Turn(listOf(Message(id = "t1"), Message(id = "t2")))))
    }

    @Test fun bestGroupFirstAndMemoryNeedsTwoLetters() {
        assertEquals(Group.PAGES, Palette.shown(items, "inbox", emptyList()).first().first)
        assertTrue(Palette.shown(items, "p", emptyList()).none { it.first == Group.MEMORY })
    }
}
