package dev.conclave.client

import dev.conclave.client.logic.DesignDirections
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.SlashPick
import dev.conclave.client.logic.SlashSection
import dev.conclave.client.logic.SlashSheet
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.FileEntry
import dev.conclave.client.model.SkillDef
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The "/" menu, "@" files and /design, the same as the web's slash.ts and Composer.tsx. */
class SlashTest {
    private val skills = listOf(SkillDef("pdf", "Read PDFs"), SkillDef("caveman", "Talk short", source = "plugin", plugin = "caveman"))
    private val commands = listOf(
        CommandDef("compact", "hub's", source = "builtin"),
        CommandDef("commit-push", "Commit and push", argumentHint = "[msg]", source = "project"),
        CommandDef("status", "a custom one named like a built-in"),
    )

    @Test fun codeItemsHaveSectionsInOrderAndBuiltinsWin() {
        val items = Slash.slashItems(chat = false, skills, commands, agent = null)
        assertEquals(listOf(SlashSection.COMMANDS, SlashSection.SKILLS, SlashSection.CUSTOM), Slash.sectionsOf(items).map { it.first })
        assertEquals(listOf("commit-push"), items.filter { it.section == SlashSection.CUSTOM }.map { it.name })
        assertEquals(listOf("caveman", "pdf"), items.filter { it.section == SlashSection.SKILLS }.map { it.name })
        assertEquals("caveman", items.first { it.name == "caveman" }.source)
        assertTrue(items.any { it.name == "design" && it.sheet == SlashSheet.DESIGN })
    }

    @Test fun chatModeKeepsTheSmallSet() {
        val names = Slash.builtinCommands(chat = true).map { it.name }
        assertTrue("design" !in names && "mcp" !in names && "hooks" !in names)
        assertTrue("rewind" in names && "new" in names && "resume" in names)
    }

    @Test fun bareSlashListsTopCommandsThenMoreThenSkills() {
        val items = Slash.slashItems(chat = false, skills, commands, agent = null)
        val shown = Slash.menuList(items, "")
        val more = shown.first { it.more != null }
        assertEquals(Slash.TOP_COMMANDS, shown.takeWhile { it.more == null }.map { it.name })
        assertEquals(Slash.builtinCommands(false).size - Slash.TOP_COMMANDS.size, more.more)
        assertEquals("/agents, /hooks, /skills, /memory", more.description)
        assertEquals(SlashSection.SKILLS, shown[shown.indexOf(more) + 1].section)
        // all: every command, no more row
        assertTrue(Slash.menuList(items, "", all = true).none { it.more != null })
        // typing searches everything, no cap at 8
        assertTrue(Slash.menuList(items, "c").size > 8)
    }

    @Test fun aliasAndPickActions() {
        val items = Slash.slashItems(chat = false, skills, commands, agent = null)
        assertEquals("agents", Slash.findSlash(items, "Agent")?.name)
        assertEquals("agents", Slash.filterSlash(items, "agent").first().name)
        assertEquals(SlashPick.SHEET, Slash.pickAction(items.first { it.name == "mcp" }))
        assertEquals(SlashPick.FILL, Slash.pickAction(items.first { it.name == "btw" }))
        assertEquals(SlashPick.FILL, Slash.pickAction(items.first { it.name == "pdf" }))
        assertEquals(SlashPick.FILL, Slash.pickAction(items.first { it.name == "commit-push" }))
        assertEquals(SlashPick.RUN, Slash.pickAction(items.first { it.name == "rewind" }))
        assertEquals(SlashPick.MORE, Slash.pickAction(Slash.menuList(items, "").first { it.more != null }))
        assertEquals("compact" to "keep the plan", Slash.command(" /compact keep the plan"))
        assertNull(Slash.command("compact"))
    }

    @Test fun skillsFollowTheAgentsTools() {
        val noSkill = AgentDef("a", tools = listOf("Read"))
        val denies = AgentDef("b", disallowedTools = listOf("Skill"))
        assertTrue(Slash.skillItems(chat = false, skills, noSkill).isEmpty())
        // chat mode loads skills into the turn unless Skill is refused
        assertEquals(2, Slash.skillItems(chat = true, skills, noSkill).size)
        assertTrue(Slash.skillItems(chat = true, skills, denies).isEmpty())
    }

    @Test fun chatMenuHasItsOwnWordsAndSkills() {
        val menu = Slash.chatMenu(skills, agent = null)
        assertEquals("Start a new chat", menu.first { it.name == "new" }.description)
        assertTrue(menu.none { it.sheet != null })
        assertEquals(listOf("pdf"), Slash.chatMatches(menu, "/pd").map { it.name })
        assertTrue(Slash.chatMatches(menu, "/pdf now").isEmpty())
        assertEquals(SlashPick.RUN, Slash.chatPick(menu.first { it.name == "rewind" }))
        assertEquals(SlashPick.FILL, Slash.chatPick(menu.first { it.name == "pdf" }))
        // a typed chat command or skill runs; a session-only command goes as a message
        assertEquals("compact" to "keep the code", Slash.command("/compact keep the code"))
        assertEquals(SlashSection.SKILLS, Slash.findSlash(menu, "PDF")?.section)
        assertEquals(null, Slash.findSlash(menu, "cwd"))
    }

    @Test fun atFiles() {
        assertEquals("src/au", Slash.atQuery("look at @src/au", 15))
        assertEquals("", Slash.atQuery("@", 1))
        assertNull(Slash.atQuery("mail@host", 9))
        assertNull(Slash.atQuery("@a b", 4))
        assertEquals("/w/p/src" to "au", Slash.browseFor("/w/p/", "src/au"))
        assertEquals("~" to "", Slash.browseFor("", ""))
        val list = listOf(FileEntry("b.ts", "/w/b.ts"), FileEntry("src", "/w/src", "dir"), FileEntry("a.ts", "/w/a.ts"))
        assertEquals(listOf("src", "a.ts", "b.ts"), Slash.fileMatches(list, "").map { it.name })
        assertEquals(listOf("a.ts"), Slash.fileMatches(list, "a.").map { it.name })
        assertEquals("see @src/ x" to 9, Slash.insertFile("see @sr x", 7, FileEntry("src", "/w/src", "dir"), "/w"))
        assertEquals("@/etc/hosts " to 12, Slash.insertFile("@ho", 3, FileEntry("hosts", "/etc/hosts"), "/w"))
    }

    @Test fun fuzzyMatchesTheWeb() {
        assertTrue(Slash.fuzzy("cmp", "compact") > 0)
        assertEquals(-1.0, Slash.fuzzy("zz", "compact"))
        assertTrue(Slash.fuzzy("com", "compact") > Slash.fuzzy("com", "commit-push"))
    }

    @Test fun designPick() {
        assertNull(DesignDirections.read(null))
        val meta = buildJsonObject {
            putJsonObject("design") {
                put("direction", "reference")
                put("url", "https://example.com")
                putJsonObject("image") { put("name", "shot.png"); put("mediaType", "image/png") }
            }
        }
        assertEquals(DesignDirections.Pick("reference", "https://example.com", "shot.png"), DesignDirections.read(meta))
        assertNull(DesignDirections.read(buildJsonObject { putJsonObject("design") { put("direction", "nope") } }))
        assertEquals("Set for this session", DesignDirections.plusDetail(meta))
        assertEquals("How UI changes should look", DesignDirections.plusDetail(null))
        assertEquals("Design direction: Minimal. The agent reads it on its next turn.", DesignDirections.savedWords("minimal"))
        assertEquals("Design direction cleared.", DesignDirections.savedWords(null))
    }
}
