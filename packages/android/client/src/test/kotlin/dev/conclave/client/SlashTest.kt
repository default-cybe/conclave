package dev.conclave.client

import dev.conclave.client.logic.DesignDirections
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.SlashPick
import dev.conclave.client.logic.SlashSection
import dev.conclave.client.logic.SlashSheet
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.Device
import dev.conclave.client.model.FileEntry
import dev.conclave.client.model.HookEventInfo
import dev.conclave.client.model.HookGroup
import dev.conclave.client.model.HooksOverview
import dev.conclave.client.model.Message
import dev.conclave.client.model.Project
import dev.conclave.client.model.ProjectLocation
import dev.conclave.client.model.Role
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionMode
import dev.conclave.client.model.SkillDef
import dev.conclave.client.model.TextBlock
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

    @Test fun atDeviceRowAndWhyAFolderDidNotList() {
        val devs = listOf(Device("win", "zeta"), Device("local", "madx"), Device("mac", "Air"))
        assertEquals(listOf("mac", "local", "win"), Slash.deviceOrder(devs, "mac").map { it.id })
        assertEquals(listOf("mac", "local", "win"), Slash.deviceOrder(devs, null).map { it.id })
        assertEquals("Offline", Slash.browseReason(ConclaveApiException(409, "device win is offline")))
        assertEquals("Folder not found", Slash.browseReason(ConclaveApiException(404, "ENOENT: no such file or directory, scandir '~'")))
        assertEquals("Device not connected", Slash.browseReason(ConclaveApiException(404, "unknown device x")))
        assertEquals("Refused: forbidden", Slash.browseReason(ConclaveApiException(403, "forbidden")))
        assertEquals("socket closed", Slash.browseReason(java.io.IOException("socket closed")))
        val a = Slash.deviceAttachment("zeta", "C:\\Users\\k\\notes.txt", "hi")
        assertEquals("zeta: notes.txt", a.name)
        assertEquals("text/plain", a.mediaType)
        assertEquals("aGk=", a.data)
        assertEquals("madx: a.md", Slash.deviceAttachment("madx", "~/docs/a.md", "").name)
        // the route reads text: an image, a PDF or undecodable bytes are refused, not attached mangled
        assertEquals(null, Slash.deviceFileRefusal("notes.txt", "hi"))
        assertEquals(Slash.TEXT_ONLY, Slash.deviceFileRefusal("shot.PNG"))
        assertEquals(Slash.TEXT_ONLY, Slash.deviceFileRefusal("report.pdf"))
        assertEquals(Slash.TEXT_ONLY, Slash.deviceFileRefusal("blob", "PK\u0003\u0004\u0000"))
        assertEquals(Slash.TEXT_ONLY, Slash.deviceFileRefusal("data", "ok \uFFFD"))
        // a folder picked on another device goes on from its home: "~/docs/" not the whole path
        assertEquals("@docs/" to 6, Slash.insertFile("@do", 3, FileEntry("docs", "~/docs", "dir"), "~"))
    }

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

    @Test fun aFolderOnAnotherDeviceIsListedAgain() {
        assertTrue(Slash.listKey("mac", "/w/p") != Slash.listKey("hub", "/w/p"))
        assertEquals(Slash.listKey("mac", "/w/p"), Slash.listKey("mac", "/w/p"))
    }

    private fun msg(seq: Long, role: Role, text: String) = Message("m$seq", seq = seq, role = role, content = listOf(TextBlock(text)))

    @Test fun rewindDropsTheLastPromptToo() {
        // the hub keeps seq <= the one sent, so the prompt itself needs seq - 1; a hub reminder is not a prompt
        val list = listOf(msg(1, Role.USER, "hi"), msg(2, Role.ASSISTANT, "hello"), msg(3, Role.USER, "fix it"), msg(4, Role.ASSISTANT, "done"), msg(5, Role.USER, "<system-reminder>x</system-reminder>"))
        assertEquals(2L, Slash.rewindSeq(list))
        assertNull(Slash.rewindSeq(listOf(msg(1, Role.ASSISTANT, "hello"))))
    }

    @Test fun juryAndDebateSetTheModeThenAsk() {
        assertEquals(SessionMode.DEBATE, Slash.modeOf("debate"))
        assertEquals(SessionMode.JURY, Slash.modeOf("jury"))
        assertNull(Slash.modeOf("review"))
    }

    @Test fun exportTakesTheFormat() {
        assertEquals("json" to "application/json", Slash.exportFormat("json"))
        assertEquals("md" to "text/markdown", Slash.exportFormat(""))
        assertEquals("md" to "text/markdown", Slash.exportFormat("md"))
    }

    @Test fun hooksSaysWhyItListsNone() {
        assertEquals("No hooks run in this session.", Slash.hooksLine(Result.success(HooksOverview())))
        val used = HooksOverview(listOf(HookEventInfo("Stop", groups = listOf(HookGroup()))))
        assertNull(Slash.hooksLine(Result.success(used)))
        assertEquals("Only the hub's owner can see its hooks.", Slash.hooksLine(Result.failure(ConclaveApiException(403, "forbidden"))))
        assertEquals("Could not load hooks: down", Slash.hooksLine(Result.failure(java.io.IOException("down"))))
    }

    @Test fun resumeMatchesTheWeb() {
        val proj = Project("p1", name = "fernway", locations = listOf(ProjectLocation("p1", device = "mac", path = "/w/fernway")))
        val me = Session("me", cwd = "/w/fernway", device = "mac", updatedAt = 1)
        val other = listOf(
            Session("sub", cwd = "/w/fernway/src", device = "mac", updatedAt = 9), // another folder of the project
            Session("flow", cwd = "/w/fernway", device = "mac", updatedAt = 8, meta = buildJsonObject { putJsonObject("workflow") { put("runId", "r1") } }),
            Session("child", cwd = "/w/fernway", device = "mac", updatedAt = 7, parentId = "me"),
            Session("moved", cwd = "/w/fernway", device = "mac", updatedAt = 6, parentId = "me", meta = buildJsonObject { putJsonObject("movedFrom") { put("x", 1) } }),
            Session("else", cwd = "/w/other", device = "mac", updatedAt = 5),
        )
        val groups = Slash.resumeGroups(me, other, listOf(proj), emptyList())
        assertEquals(listOf("In fernway" to listOf("sub", "moved"), "Recent" to listOf("else")), groups.map { (k, v) -> k to v.map { it.id } })
        // no folder: no "In" group
        val home = Session("h", cwd = "~", device = "mac")
        assertEquals(listOf("Recent"), Slash.resumeGroups(home, other, listOf(proj), emptyList()).map { it.first })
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
