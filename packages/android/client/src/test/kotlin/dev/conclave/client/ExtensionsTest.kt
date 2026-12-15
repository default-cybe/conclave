package dev.conclave.client

import kotlinx.serialization.builtins.ListSerializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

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
    fun aLaterCatalogPageAddsOnlyNewItems() {
        val a = CatalogItem("a")
        val b = CatalogItem("b")
        assertEquals(listOf("a", "b", "c"), ExtensionWords.appendPage(listOf(a, b), listOf(b, CatalogItem("c"))).map { it.id })
    }

    @Test
    fun aCommandRowFindsItsOwnDefinition() {
        val defs = listOf(dev.conclave.client.model.CommandDef("ship", body = "user copy", path = "/h/.conclave/commands/ship.md"))
        assertEquals("user copy", ExtensionWords.defFor(InventoryItem(kind = "command", name = "ship", path = "/h/.conclave/commands/ship.md"), defs)?.body)
        // the project copy is another file: its preview reads that file, not the user's text
        assertNull(ExtensionWords.defFor(InventoryItem(kind = "command", name = "ship", path = "/r/.claude/commands/ship.md"), defs))
        assertNull(ExtensionWords.defFor(InventoryItem(kind = "command", name = "other"), defs))
    }

    @Test
    fun extensionsLinksKeepTheTabAndOpenOnlyForTheOwner() {
        fun ext(tab: String? = null) = dev.conclave.client.logic.DeepLink.Extensions(tab)
        assertEquals(ext(), dev.conclave.client.logic.DeepLink.parse("conclave://extensions"))
        val skills = dev.conclave.client.logic.DeepLink.parse("https://hub.example/extensions/skills") as dev.conclave.client.logic.DeepLink.Extensions
        assertEquals("skills", skills.tab)
        assertEquals("extensions?tab=skills", skills.route(isOwner = true))
        assertEquals(ext("hooks"), dev.conclave.client.logic.DeepLink.parse("conclave://extensions/hooks"))
        assertEquals(ext(), dev.conclave.client.logic.DeepLink.parse("/extensions/nope"))
        assertEquals("extensions", ext().route(true))
        // a member, or a hub that has not said who this is yet, gets nowhere
        assertNull(skills.route(isOwner = false))
        assertNull(skills.route(isOwner = null))
    }
}
