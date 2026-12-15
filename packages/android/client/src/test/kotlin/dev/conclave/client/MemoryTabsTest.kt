package dev.conclave.client

import dev.conclave.client.logic.MemoryConnectionForm
import dev.conclave.client.logic.MemoryConnectionWords
import dev.conclave.client.logic.MemoryFileWords
import dev.conclave.client.logic.MemoryTime
import dev.conclave.client.model.MemoryConnection
import dev.conclave.client.model.MemoryConnectionPreset
import dev.conclave.client.model.MemoryConnectionStatus
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.MemoryFileImport
import dev.conclave.client.model.MemoryGraph
import dev.conclave.client.model.MemoryGraphNode
import dev.conclave.client.model.MemoryKind
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.ZoneOffset
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Memory Notes, Connections, Share, Import & export and the map's time (iPad MemoryConnectionFormTests, MemoryFilesTests). */
class MemoryTabsTest {
    @Test
    fun profileFirstByImportanceThenUse() {
        val a = MemoryEntry(id = "a", kind = MemoryKind.FACT)
        val b = MemoryEntry(id = "b", kind = MemoryKind.PROFILE, importance = 0.2)
        val c = MemoryEntry(id = "c", kind = MemoryKind.PROFILE, importance = 0.9)
        assertEquals(listOf("c", "b", "a"), MemoryConnectionWords.ordered(listOf(a, b, c)).map { it.id })
        // equally important: the more used one first, whatever the input order
        val less = MemoryEntry(id = "less", kind = MemoryKind.PROFILE, importance = 0.5, useCount = 1)
        val more = MemoryEntry(id = "more", kind = MemoryKind.PROFILE, importance = 0.5, useCount = 7)
        assertEquals(listOf("more", "less"), MemoryConnectionWords.ordered(listOf(less, more)).map { it.id })
    }

    @Test
    fun originNamesTheConnectionAndDropsItsTags() {
        val conns = listOf(MemoryConnection(id = "bm1", name = "Basic Memory"))
        assertEquals("Basic Memory" to listOf("x"), MemoryConnectionWords.origin(listOf("imported", "source:bm1", "x"), conns))
        assertEquals("Goals" to emptyList<String>(), MemoryConnectionWords.origin(listOf("source:@goals", "goal"), conns))
        assertEquals("Codex memory files" to listOf("y"), MemoryConnectionWords.origin(listOf("codex", "y"), conns))
        assertEquals(null to listOf("z"), MemoryConnectionWords.origin(listOf("z"), conns))
    }

    @Test
    fun stateWords() {
        val now = 1_000L
        assertEquals("ok", MemoryConnectionWords.state(MemoryConnectionStatus(state = "ok"), now).word)
        assertEquals("failed", MemoryConnectionWords.state(MemoryConnectionStatus(state = "backoff", retryAt = 500), now).word)
        assertEquals("resting until 00:00", MemoryConnectionWords.state(MemoryConnectionStatus(state = "backoff", retryAt = 5_000), now, ZoneOffset.UTC).word)
    }

    @Test
    fun formBuildsInputAndFlagsFields() {
        val p = MemoryConnectionPreset(
            key = "custom", type = "mcp", label = "Custom",
            template = JsonObject(mapOf("options" to JsonObject(mapOf("preset" to JsonPrimitive("custom"))))),
            fields = listOf("url", "headers?", "searchArgs?", "writeTool?"),
        )
        val (input, errors) = MemoryConnectionForm.build(p, "", "mirror", true, "100", mapOf("url" to "", "headers?" to "", "headers" to "Bad line", "searchArgs" to "{"))
        assertEquals(setOf("url", "headers", "searchArgs", "timeoutMs"), errors.keys)
        assertTrue(MemoryConnectionForm.readOnly(input))
        val (ok, none) = MemoryConnectionForm.build(p, "Mine", "read", true, "3000", mapOf("url" to "http://x/mcp", "headers" to "Authorization: Bearer t", "searchArgs" to "{\"q\":\"{{query}}\"}"))
        assertTrue(none.isEmpty())
        assertEquals("Mine", (ok["name"] as JsonPrimitive).content)
        assertEquals(3000, (ok["timeoutMs"] as JsonPrimitive).content.toInt())
    }

    @Test
    fun fileWords() {
        assertEquals("~/.claude/CLAUDE.md", MemoryFileWords.tilde("/home/kai/.claude/CLAUDE.md"))
        assertEquals("~/x", MemoryFileWords.tilde("/root/x"))
        assertEquals("2 new, 1 change" to true, MemoryFileWords.status(MemoryFileImport.File(status = "preview", added = 2, updated = 1)))
        assertEquals("Import 1 note and 2 changes", MemoryFileWords.importLabel(MemoryFileImport(proposed = listOf(MemoryFileImport.Proposed()), proposedUpdates = List(2) { MemoryFileImport.Update() })))
        assertNull(MemoryFileWords.importLabel(MemoryFileImport()))
        assertEquals("Nothing new on studio.", MemoryFileWords.imported(MemoryFileImport(), "studio"))
        assertEquals(listOf("a", "b.md"), MemoryFileWords.safeParts("../a/./b.md"))
    }

    @Test
    fun timeScrubber() {
        val g = MemoryGraph(nodes = listOf(MemoryGraphNode(id = "1", at = 100), MemoryGraphNode(id = "2", at = 200), MemoryGraphNode(id = "3")))
        assertEquals(100L to 200L, MemoryTime.span(g))
        assertEquals(2, MemoryTime.existed(g, 150))
        assertEquals(3, MemoryTime.existed(g, null))
        // within 1% of the right end is everything, as the web's settle
        assertNull(MemoryTime.settle(995, 0, 1000))
        assertEquals(990L, MemoryTime.settle(990, 0, 1000))
        assertEquals(150L, MemoryTime.settle(150, 100, 200))
        assertEquals("Everything", MemoryTime.label(null))
    }
}
