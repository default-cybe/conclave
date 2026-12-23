package dev.conclave.client

import kotlinx.serialization.builtins.ListSerializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ExtensionsTest {
    @Test
    fun conflictsOnOneNameMergeIntoOneRowAfterTheBrokenOnes() {
        val rows = ExtensionWords.problems(
            listOf(
                ExtensionProblem("conflict", "review", message = "skill defined in claude user is shadowed by user"),
                ExtensionProblem("conflict", "review", message = "skill defined in ~/.agents is shadowed by user"),
                ExtensionProblem("mcp", "github", message = "spawn npx ENOENT"),
                ExtensionProblem("hook", "fmt", "PostToolUse", "timed out after 10s"),
            ),
        )
        assertEquals(listOf("mcp", "hook", "conflict"), rows.map { it.kind })
        assertEquals("review is defined three times", rows[2].title)
        assertEquals("Skill. In use: the user copy. Shadowed: the Claude Code user copy and the shared ~/.agents copy.", rows[2].meta)
        assertEquals("timed out", rows[1].state)
        assertEquals("Spawn npx ENOENT.", rows[0].meta)
    }

    @Test
    fun pluginWordsMatchTheWeb() {
        val d = ConclaveJson.decodeFromString(
            PluginDetail.serializer(),
            """{"name":"hookify","source":"hookify@claude-plugins-official","manifest":{"name":"hookify","author":{"name":"A"}},"commands":[{"name":"help","body":"","source":"plugin"}],"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"x"},{"type":"command","command":"y"}]}]},"mcpServers":{"s":{"command":"node"}}}""",
        )
        assertEquals(listOf("1 command", "2 hooks", "1 MCP server"), ExtensionWords.pluginAdds(d))
        assertEquals("claude-plugins-official", ExtensionWords.pluginSource(d.source))
        assertEquals("local folder", ExtensionWords.pluginSource("~/plugins/x"))
        assertEquals("GitHub", ExtensionWords.pluginSource("obra/superpowers"))
        assertNull(ExtensionWords.marketplaceOf("git@github.com:a/b.git"))
    }

    @Test
    fun marketplaceSourcesAreCheckedBeforeSending() {
        for (ok in listOf("anthropics/skills", "https://x.dev/r.git", "git@github.com:a/b.git", "/srv/mkt", "~/mkt", "")) assertNull(ExtensionWords.marketplaceSourceError(ok), ok)
        assertEquals(true, ExtensionWords.marketplaceSourceError("just words") != null)
    }

    @Test
    fun curatedItemsSortMustThenRankThenStars() {
        val items = ConclaveJson.decodeFromString(
            ListSerializer(CatalogItem.serializer()),
            """[{"id":"a","stars":900},{"id":"b","recommended":true,"rank":2},{"id":"c","recommended":true,"rank":1},{"id":"d","must":true,"recommended":true,"rank":5},{"id":"e","stars":10}]""",
        )
        assertEquals(listOf("d", "c", "b", "a", "e"), items.sortedWith(ExtensionWords.curated).map { it.id })
    }

    @Test
    fun originCountsOnlyCopiesInUse() {
        val inv = listOf(
            InventoryItem("skill", "a", source = "plugin"),
            InventoryItem("skill", "b", source = "user"),
            InventoryItem("skill", "c", source = "claude"),
            InventoryItem("skill", "c", source = "codex", active = false),
        )
        assertEquals("1 from plugins, 1 yours, 1 from other CLIs", ExtensionWords.byOrigin(inv, "skill"))
    }

    @Test
    fun commandArgumentsFillLikeTheHub() {
        assertEquals("fix c and \"a b\" c", ExtensionWords.substitute("fix \$1 and \$ARGUMENTS", "\"a b\" c"))
        assertEquals("x y \$", ExtensionWords.substitute("\$1 \$2 \$\$", "x y", "numbered"))
        assertEquals("a rest of it", ExtensionWords.substitute("\$1 \$2", "a rest of it", "opencode"))
        assertEquals("do\n\nmore", ExtensionWords.substitute("do", "more", "opencode"))
    }

    @Test
    fun extensionsLinksKeepTheTabAndOpenOnlyForTheOwner() {
        val bare = dev.conclave.client.logic.DeepLink.parse("conclave://extensions")
        val skills = dev.conclave.client.logic.DeepLink.parse("https://hub.example/extensions/skills")
        assertEquals(dev.conclave.client.logic.DeepLink.Extensions(), bare)
        assertEquals(dev.conclave.client.logic.DeepLink.Extensions("skills"), skills)
        assertEquals(dev.conclave.client.logic.DeepLink.Extensions("commands"), dev.conclave.client.logic.DeepLink.parse("conclave://extensions/commands"))
        assertTrue(skills!!.opensFor(isOwner = true))
        assertFalse(skills.opensFor(isOwner = false))
        // other pages are not gated by this
        assertTrue(dev.conclave.client.logic.DeepLink.MapPage.opensFor(isOwner = false))
    }

    @Test
    fun compatSwitchesUseTheConfigKeysNotTheCliNames() {
        val o = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString(
            ExtensionsOverview.serializer(),
            """{"compat":{"claudeCode":true,"agentsMd":true,"codex":false,"opencode":false,"gemini":true},"clis":{"claude":"2.1.0","gemini":"0.9"}}""",
        )
        val shown = ExtensionWords.OTHER_CLIS.filter { it.compat in o.compat }
        assertEquals(listOf("claudeCode", "codex", "opencode", "gemini"), shown.map { it.compat })
        assertEquals("2.1.0", o.clis[ExtensionWords.OTHER_CLIS.first { it.compat == "claudeCode" }.cli])
    }

    @Test
    fun discoverKindsAreTheHubsWords() {
        val kinds = ExtensionWords.DISCOVER_KINDS.mapNotNull { it.first }
        assertTrue("subagent" in kinds)
        assertFalse("agent" in kinds)
    }

    @Test
    fun aFailedInstallIsNotAddedAndSaysWhy() {
        val failed = CatalogInstallResult(ok = false, test = McpTestResult(ok = false, error = "spawn uvx ENOENT"))
        assertEquals("The test connect failed: spawn uvx ENOENT. Nothing was saved.", ExtensionWords.installFailure(failed))
        assertNull(ExtensionWords.installFailure(CatalogInstallResult(ok = true)))
        assertEquals("The install did not finish.", ExtensionWords.installFailure(CatalogInstallResult(ok = false)))
    }

    @Test
    fun onlyTrackedInstallsGetRemoveAndUpdate() {
        val base = CatalogItem(id = "x", name = "x")
        val byName = base.copy(installed = CatalogInstalledRef(id = "i", matchedBy = "name"), updateAvailable = true)
        val byRecord = base.copy(installed = CatalogInstalledRef(id = "i", matchedBy = "record"), updateAvailable = true)
        assertFalse(ExtensionWords.canRemove(byName))
        assertTrue(ExtensionWords.canRemove(byRecord))
        assertEquals(ExtensionWords.PreviewAction.ADDED, ExtensionWords.previewAction(byName))
        assertEquals(ExtensionWords.PreviewAction.UPDATE, ExtensionWords.previewAction(byRecord))
        assertEquals(ExtensionWords.PreviewAction.ADD, ExtensionWords.previewAction(base))
    }

    @Test
    fun routineHandoffKeepsTheSuggestion() {
        assertEquals("daily brief", ExtensionWords.suggestOf("/routines?suggest=daily%20brief"))
        assertNull(ExtensionWords.suggestOf("/routines"))
    }

    @Test
    fun hugePlaceholdersFillWithNothingAndGeminiArgsFill() {
        assertEquals("a  b", ExtensionWords.substitute("a \$99999999999 b", "x", "opencode"))
        assertEquals("[]", ExtensionWords.substitute("[\$ARGUMENTS[99999999999]]", "x y", "claude"))
        assertEquals("x", ExtensionWords.substitute("\$1", "x", "opencode"))
        assertEquals("fix it now", ExtensionWords.substitute("fix {{args}}", "it now", "gemini"))
        assertEquals("!{grep 'a b'} a b", ExtensionWords.substitute("!{grep {{args}}} {{args}}", "a b", "gemini"))
        assertEquals("do\n\n/review x", ExtensionWords.substitute("do", "x", "gemini", "review"))
    }

    @Test
    fun riskWarningsReadAsFaults() {
        assertEquals(dev.conclave.client.logic.StateTone.FAULT, ExtensionWords.warningTone("risk"))
        assertEquals(dev.conclave.client.logic.StateTone.WARN, ExtensionWords.warningTone("warn"))
    }

    @Test
    fun trustSaysWhatItTurnsOnAndWhere() {
        val t = ProjectTrustInfo(cwd = "/home/me/p", hooks = 2, allow = 1, mcpServers = 3, files = listOf("/home/me/p/.claude/settings.json"))
        assertTrue(ExtensionWords.needsTrust(t))
        assertFalse(ExtensionWords.needsTrust(t.copy(hooks = 0, allow = 0)))
        assertTrue(ExtensionWords.needsTrust(t.copy(hooks = 0, allow = 0, hunt = true)))
        assertEquals("2 hooks and 1 allow rule", ExtensionWords.trustWhat(t))
        assertEquals(".claude/settings.json", ExtensionWords.inFolder(t.files[0], "/home/me/p"))
    }

    @Test
    fun projectCommandsReadFromTheirFiles() {
        val inv = InventoryItem(kind = "command", name = "ship", source = "project", path = "/p/.claude/commands/ship.md")
        assertNull(ExtensionWords.commandDef(inv, listOf(dev.conclave.client.model.CommandDef(name = "ship", path = "/home/me/.claude/commands/ship.md", body = "user copy"))))
        val f = ExtensionWords.commandFromFile("---\ndescription: Ship it\nargument-hint: [tag]\n---\nRelease \$1", "/p/ship.md")
        assertEquals("Release \$1", f.body)
        assertEquals("[tag]", f.argumentHint)
        assertEquals("Ship it", f.description)
        assertEquals("Go {{args}}", ExtensionWords.commandFromFile("description = \"d\"\nprompt = \"\"\"\nGo {{args}}\"\"\"", "/p/go.toml").body)
        assertEquals("gemini", ExtensionWords.commandStyle("gemini", null))
    }

    @Test
    fun pluginDetailsAreReadOnceEachAndAFailedOneKeepsItsListEntry() = kotlinx.coroutines.runBlocking {
        val server = mockwebserver3.MockWebServer()
        server.dispatcher = object : mockwebserver3.Dispatcher() {
            override fun dispatch(request: mockwebserver3.RecordedRequest) = when (request.url.encodedPath) {
                "/api/plugins" -> mockwebserver3.MockResponse(body = """[{"name":"a"},{"name":"b"}]""")
                "/api/plugins/a" -> mockwebserver3.MockResponse(body = """{"name":"a","commands":[{"name":"go","path":"/x/go.md","body":"go"}]}""")
                else -> mockwebserver3.MockResponse(code = 500, body = """{"error":"boom"}""")
            }
        }
        server.start()
        try {
            val got = ConclaveClient(server.url("/").toString(), "t").pluginsWithDetail()
            assertEquals(listOf("a", "b"), got.map { it.name })
            assertEquals(listOf("go"), got[0].commands.map { it.name })
            assertTrue(got[1].commands.isEmpty())
            assertEquals(3, server.requestCount)
        } finally {
            server.close()
        }
    }
}
