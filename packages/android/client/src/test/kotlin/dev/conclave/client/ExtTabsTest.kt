package dev.conclave.client

import dev.conclave.client.logic.ExtTabs
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.McpStatus
import kotlin.test.Test
import kotlin.test.assertEquals

class ExtTabsTest {
    private fun tool(name: String, group: String, vararg agents: Pair<String, Boolean>) =
        ToolDetail(name = name, group = group, agents = agents.map { ToolAgentAccess(it.first, it.second) })

    @Test
    fun syncAndPreviewBothWaitWhileEitherRuns() {
        assertEquals(true, ExtTabs.canSync(null, offline = false))
        assertEquals(false, ExtTabs.canSync("sync", offline = false))
        assertEquals(false, ExtTabs.canSync("preview", offline = false))
        assertEquals(false, ExtTabs.canSync(null, offline = true))
    }

    @Test
    fun toolGroupsKeepBuiltInOrderThenServersSorted() {
        val g = ExtTabs.toolGroups(listOf(tool("x", "zeta"), tool("Bash", "shell"), tool("Read", "file"), tool("y", "alpha"), tool("Edit", "file")))
        assertEquals(listOf("file", "shell", "alpha", "zeta"), g.map { it.first })
        assertEquals(listOf("Read", "Edit"), g[0].second.map { it.name })
    }

    @Test
    fun agentsWordCountsAndNamesOne() {
        val t = tool("Bash", "shell", "a" to true, "b" to false, "c" to true)
        assertEquals("2 of 3 agents", ExtTabs.agentsWord(t, null))
        assertEquals("b cannot", ExtTabs.agentsWord(t, "b"))
        assertEquals("a can use", ExtTabs.agentsWord(t, "a"))
        assertEquals("all agents", ExtTabs.agentsWord(tool("R", "file", "a" to true), null))
        assertEquals("no agents", ExtTabs.agentsWord(tool("R", "file"), null))
        assertEquals("no agents", ExtTabs.agentsWord(tool("R", "file", "a" to false), "zz"))
    }

    @Test
    fun firstSentenceFoldsAndCuts() {
        assertEquals("Reads a file.", ExtTabs.firstSentence("Reads  a\nfile. Then more."))
        assertEquals("v1.2 is out", ExtTabs.firstSentence("v1.2 is out"))
        assertEquals("", ExtTabs.firstSentence(null))
        assertEquals("abcd…", ExtTabs.firstSentence("abcdefgh", 5))
    }

    @Test
    fun conflictsPickWinnerAndShadowed() {
        val items = listOf(
            InventoryItem(kind = "skill", name = "b", source = "user", active = true),
            InventoryItem(kind = "skill", name = "b", source = "builtin", active = false),
            InventoryItem(kind = "agent", name = "a", source = "project", active = false),
            InventoryItem(kind = "agent", name = "a", source = "user", active = true),
            InventoryItem(kind = "skill", name = "solo"),
        )
        val c = ExtTabs.conflicts(items)
        assertEquals(listOf("agent" to "a", "skill" to "b"), c.map { it.kind to it.name })
        assertEquals("user", c[0].winner?.source)
        assertEquals(listOf("project"), c[0].shadowed.map { it.source })
        assertEquals(listOf("builtin"), c[1].shadowed.map { it.source })
    }

    @Test
    fun syncGroupsBySkillFolderAndDropMarkers() {
        val g = ExtTabs.syncGroups(
            listOf(
                "/home/u/.codex/AGENTS.md",
                "/home/u/.codex/skills/pdf/SKILL.md",
                "/home/u/.codex/skills/pdf/ref.md",
                "/home/u/.codex/skills/.conclave-managed",
            ),
        ) { it.replace("/home/u", "~") }
        assertEquals(listOf("~/.codex" to listOf("AGENTS.md"), "~/.codex/skills" to listOf("pdf/SKILL.md", "pdf/ref.md")), g)
    }

    @Test
    fun mcpWordMatchesWebStatusWord() {
        assertEquals("Connecting" to StateTone.SIGNAL, ExtTabs.mcpWord(McpStatus("s", status = "connecting", auth = "needs-auth")))
        assertEquals("not connected" to StateTone.DIM, ExtTabs.mcpWord(McpStatus("s", status = "failed", auth = "needs-auth")))
        assertEquals("failed" to StateTone.FAULT, ExtTabs.mcpWord(McpStatus("s", status = "failed")))
        assertEquals("off" to StateTone.DIM, ExtTabs.mcpWord(McpStatus("s", status = "disabled", auth = "needs-auth")))
        assertEquals("connected" to StateTone.OK, ExtTabs.mcpWord(McpStatus("s", status = "connected")))
    }
}
