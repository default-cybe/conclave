package dev.conclave.client

import dev.conclave.client.logic.Palette
import dev.conclave.client.logic.Palette.Group
import dev.conclave.client.logic.Palette.Item
import dev.conclave.client.logic.InboxFilter
import dev.conclave.client.logic.SharedChatWords
import dev.conclave.client.model.ChatInviteCard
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

    @Test fun bestGroupFirstAndMemoryNeedsTwoLetters() {
        assertEquals(Group.PAGES, Palette.shown(items, "inbox", emptyList()).first().first)
        assertTrue(Palette.shown(items, "p", emptyList()).none { it.first == Group.MEMORY })
    }
}
