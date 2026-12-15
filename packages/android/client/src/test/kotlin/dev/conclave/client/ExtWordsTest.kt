package dev.conclave.client

import dev.conclave.client.logic.HookWords
import dev.conclave.client.logic.McpWords
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ExtWordsTest {
    private val ov = ConclaveJson.decodeFromString(
        HooksOverview.serializer(),
        """{"events":[{"event":"PreToolUse","matcherValue":"tool name","groups":[
          {"matcher":"Bash","source":"config","index":0,"active":true,"editable":true,"hooks":[{"type":"command","command":"a.sh","timeout":5,"plugin":"x","tokensPerSession":9},{"type":"command","command":"b.sh"}]},
          {"source":"plugin","plugin":"p","index":0,"active":true,"editable":false,"hooks":[{"type":"command","command":"p.sh"}]},
          {"matcher":"Edit","source":"project","path":"/r/.conclave/settings.json","index":0,"active":false,"editable":true,"hooks":[{"type":"prompt","prompt":"check"}]}
        ],"last":[{"label":"a.sh","result":"block","at":1}]}]}""",
    )

    private fun hooks(cfg: Map<String, List<JsonObject>>, ev: String, g: Int) = (cfg[ev]!![g]["hooks"] as JsonArray).map { it.jsonObject["command"]?.toString() }

    @Test
    fun scopeConfigKeepsOnlyThatScopeAndStripsHubFields() {
        val user = HookWords.scopeConfig(ov, "user")
        assertEquals(1, user["PreToolUse"]!!.size)
        val first = (user["PreToolUse"]!![0]["hooks"] as JsonArray)[0].jsonObject
        assertEquals(setOf("type", "command", "timeout"), first.keys)
        assertEquals(1, HookWords.scopeConfig(ov, "project")["PreToolUse"]!!.size)
    }

    @Test
    fun placeAndRemoveHandlers() {
        val user = HookWords.scopeConfig(ov, "user")
        val added = HookWords.placeHandler(user, "PreToolUse", " Bash ", HookHandler(command = "c.sh"))
        assertEquals(listOf("\"a.sh\"", "\"b.sh\"", "\"c.sh\""), hooks(added, "PreToolUse", 0))
        val newGroup = HookWords.placeHandler(user, "Stop", "", HookHandler(command = "s.sh"))
        assertTrue("matcher" !in newGroup["Stop"]!![0])
        // editing to another matcher moves it out of the old group
        val ref = HookWords.HandlerRef("user", "PreToolUse", 0, 1)
        val moved = HookWords.placeHandler(user, "PreToolUse", "Write", HookHandler(command = "b2.sh"), ref)
        assertEquals(listOf("\"a.sh\""), hooks(moved, "PreToolUse", 0))
        assertEquals(listOf("\"b2.sh\""), hooks(moved, "PreToolUse", 1))
        val inPlace = HookWords.placeHandler(user, "PreToolUse", "Bash", HookHandler(command = "b3.sh"), ref)
        assertEquals(listOf("\"a.sh\"", "\"b3.sh\""), hooks(inPlace, "PreToolUse", 0))
        val gone = HookWords.removeHandler(HookWords.removeHandler(user, ref), HookWords.HandlerRef("user", "PreToolUse", 0, 0))
        assertTrue(gone.isEmpty())
    }

    @Test
    fun editingKeepsMcpToolAndCommandArgs() {
        val mcp = HookHandler(type = "mcp_tool", server = "notes", tool = "search", input = ConclaveJson.parseToJsonElement("""{"q":"x"}""").jsonObject, allowWrite = true)
        // the form opens on handlerText, "mcp notes search"; changing only the timeout must keep the tool call
        val saved = HookWords.strip(HookWords.edited(mcp, "mcp_tool", HookWords.handlerText(mcp), 9.0, false))
        assertEquals("mcp_tool", (saved["type"] as kotlinx.serialization.json.JsonPrimitive).content)
        assertEquals(setOf("type", "server", "tool", "input", "allowWrite", "timeout"), saved.keys)
        val cmd = HookHandler(command = "node", args = listOf("hook.js", "--strict"))
        val kept = HookWords.strip(HookWords.edited(cmd, "command", "node", 5.0, false))
        assertEquals("""["hook.js","--strict"]""", kept["args"].toString())
        assertEquals(null, HookWords.strip(HookWords.edited(cmd, "prompt", "check it", null, false))["args"])
    }

    @Test
    fun handlerTestRunsOnlyItsGroup() {
        val g = ov.events[0].groups[2]
        assertEquals("""{"source":"project","index":0,"path":"/r/.conclave/settings.json"}""", HookWords.onlyOf(g).toString())
        assertEquals("""{"source":"plugin","plugin":"p","index":0}""", HookWords.onlyOf(ov.events[0].groups[1]).toString())
    }

    @Test
    fun aHalfDoneMoveSaysItRunsInBothAndReloads() = kotlinx.coroutines.test.runTest {
        val from = HookWords.HandlerRef("user", "PreToolUse", 0, 1)
        val writes = mutableListOf<String>()
        val r = HookWords.saveHandler(ov, from, "project", "PreToolUse", "Bash", HookHandler(command = "b.sh")) { s, _ ->
            writes += s
            if (s == "user") "disk full" else null
        }
        assertEquals(listOf("project", "user"), writes)
        assertTrue(r.wrote)
        assertTrue(r.error!!.contains("runs in both") && r.error!!.contains("disk full"))
        val first = HookWords.saveHandler(ov, from, "project", "PreToolUse", "Bash", HookHandler(command = "b.sh")) { _, _ -> "denied" }
        assertEquals(HookWords.Saved("denied", false), first)
        assertEquals(HookWords.Saved(null, true), HookWords.saveHandler(ov, from, "project", "PreToolUse", "Bash", HookHandler(command = "b.sh")) { _, _ -> null })
    }

    @Test
    fun runsWordsAndFiles() {
        val h = ov.events[0].groups[0].hooks[0]
        assertEquals(1, HookWords.runsFor(ov.events[0].last, h).size)
        assertEquals("blocked", HookWords.resultWord("block"))
        assertEquals("~/.claude/settings.json", HookWords.fileWords("/home/sam/.claude/settings.json"))
        assertEquals(".conclave/settings.json", HookWords.groupFile(ov.events[0].groups[2]))
        assertTrue(HookWords.networkWithoutTimeout(HookHandler(command = "curl https://x")))
        assertEquals("git-saver", HookWords.recipeOf(HookHandler(command = "bash ~/.conclave/hooks/recipes/git-saver.sh")))
        assertEquals("Every tool", HookWords.anyWords("PreToolUse", "tool name"))
    }

    @Test
    fun mcpWords() {
        assertEquals(listOf("uvx", "basic memory", "mcp"), McpWords.splitCommand("uvx \"basic memory\" mcp"))
        val cfg = ConclaveJson.parseToJsonElement("""{"command":"npx","args":["-y","a b"]}""").jsonObject
        assertEquals("npx -y \"a b\"", McpWords.joinCommand(cfg))
        assertTrue(McpWords.advice("Executable not found in \$PATH: \"npx\"", cfg).startsWith("Install Node.js"))
        assertEquals(listOf("gh"), McpWords.missingSecrets(listOf("Bearer \${secret:gh}", "\${secret:ok}"), listOf("ok")))
        val schema = ConclaveJson.parseToJsonElement("""{"properties":{"q":{"type":"string"},"n":{"type":"integer"}},"required":["q","n"]}""").jsonObject
        assertEquals("""{"q":"","n":0}""", McpWords.argsTemplate(schema))
        assertTrue(McpWords.SERVER_NAME.matches("basic-memory") && !McpWords.SERVER_NAME.matches("a b"))
    }
}
