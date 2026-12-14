package dev.conclave.client

import dev.conclave.client.logic.Palette
import dev.conclave.client.logic.Palette.Group
import dev.conclave.client.logic.Palette.Item
import kotlin.test.Test
import kotlin.test.assertEquals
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

    @Test fun bestGroupFirstAndMemoryNeedsTwoLetters() {
        assertEquals(Group.PAGES, Palette.shown(items, "inbox", emptyList()).first().first)
        assertTrue(Palette.shown(items, "p", emptyList()).none { it.first == Group.MEMORY })
    }
}
