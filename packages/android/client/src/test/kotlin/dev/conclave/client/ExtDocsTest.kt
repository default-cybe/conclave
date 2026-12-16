package dev.conclave.client

import dev.conclave.client.logic.ExtFormat
import dev.conclave.client.logic.HookDocs
import dev.conclave.client.logic.RecipeWords
import java.time.ZoneOffset
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ExtDocsTest {
    @Test
    fun durationMatchesWebFormat() {
        assertEquals("820ms", ExtFormat.duration(820))
        assertEquals("1.2s", ExtFormat.duration(1200))
        assertEquals("14s", ExtFormat.duration(14_000))
        assertEquals("2m 5s", ExtFormat.duration(125_000))
    }

    @Test
    fun relTimeAndAgo() {
        val now = 1_700_000_000_000L
        assertEquals("just now", ExtFormat.ago(now - 10_000, now))
        assertEquals("5m ago", ExtFormat.ago(now - 5 * 60_000, now))
        assertEquals("3h", ExtFormat.relTime(now - 3 * 3_600_000, now, ZoneOffset.UTC))
        assertEquals("1 tool", ExtFormat.plural(1, "tool"))
        assertEquals("adds about 1,200 tokens per session", ExtFormat.tokenWords(1200))
        assertEquals(null, ExtFormat.tokenWords(0))
    }

    @Test
    fun everyEventHasADocAndPhase() {
        assertEquals(12, HookDocs.DOCS.size)
        assertTrue(HookDocs.DOCS.values.all { d -> HookDocs.PHASES.any { it.first == d.phase } })
        assertTrue(HookDocs.isToolEvent("PermissionRequest"))
        assertFalse(HookDocs.isToolEvent("Stop"))
    }

    @Test
    fun recipesSortRecommendedFirstWithinGoal() {
        val list = listOf(
            HookRecipe("b", category = "memory"),
            HookRecipe("a", category = "safety", recommended = true),
            HookRecipe("c", category = "ctf"),
        )
        assertEquals(listOf("a", "b", "c"), RecipeWords.sorted(list, "all").map { it.id })
        assertEquals(listOf("c"), RecipeWords.sorted(list, "other").map { it.id })
        assertEquals("this hub", RecipeWords.installWords(RecipeInstall(scope = "user")))
        assertEquals("project ~/code/x", RecipeWords.installWords(RecipeInstall(scope = "project", cwd = "/home/kai/code/x")))
        assertEquals("Codex on box", RecipeWords.installWords(RecipeInstall(scope = "codex", device = "box")))
        assertEquals("'it'\\''s'", RecipeWords.shq("it's"))
        assertFalse(RecipeWords.goodEnv("a;rm"))
    }

    @Test
    fun aCliOnlyRecipeGoesToACliOnADevice() {
        assertEquals(listOf("claude-code", "codex"), RecipeWords.cliTargets(listOf("claude-code", "conclave", "codex")))
        assertEquals(
            """{"scope":"user","env":{"MAX":"3"},"target":{"cli":"codex","device":"box"}}""",
            RecipeWords.installRequest("cli", "/r", mapOf("MAX" to "3"), "codex", "box", false).toString(),
        )
        assertEquals("""{"scope":"project","cwd":"/r","env":{},"force":true}""", RecipeWords.installRequest("project", "/r", emptyMap(), "codex", "box", true).toString())
    }
}
