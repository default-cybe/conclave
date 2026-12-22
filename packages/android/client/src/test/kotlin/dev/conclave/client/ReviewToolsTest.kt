package dev.conclave.client

import dev.conclave.client.logic.DiffRow
import dev.conclave.client.logic.DiffRow.Cell
import dev.conclave.client.logic.ReviewTools
import dev.conclave.client.logic.ReviewTools.formatJson
import dev.conclave.client.logic.ReviewTools.sideBySide
import dev.conclave.client.logic.ToolResult
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class ReviewToolsTest {
    private val utc = ZoneId.of("UTC")
    private fun time(text: String) = ReviewTools.convertTime(text, utc)
    private fun <T> ToolResult<T>.value(): T = when (this) {
        is ToolResult.Ok -> value
        is ToolResult.Err -> error(error)
    }

    @Test
    fun formatsAndMinifies() {
        assertEquals("{\n  \"a\": [\n    1,\n    2\n  ],\n  \"b\": null\n}", formatJson("""{"a":[1,2],"b":null}""").value())
        assertEquals("""{"a":1}""", formatJson("""{ "a" : 1 }""", 0).value())
        assertEquals("{\n  \"a\": 1\n}", formatJson("""{"a":1}""").value())
    }

    @Test
    fun rejectsEmptyInvalidExecutableAndOversizeJson() {
        assertEquals(ToolResult.Err("Paste some JSON first."), formatJson("  "))
        for (bad in listOf("{a:1}", "{bad", "globalThis.__ranLocalTools = true", "undefined")) {
            assertTrue(assertIs<ToolResult.Err>(formatJson(bad)).error.startsWith("Not valid JSON:"))
        }
        val max = ReviewTools.JSON_MAX_CHARS
        assertEquals(ToolResult.Err("Too long: the limit is 200,000 characters."), formatJson("\"${"x".repeat(max)}\""))
        assertEquals(max, formatJson("\"${"x".repeat(max - 2)}\"").value().length)
    }

    @Test
    fun secondsMillisAndIsoDates() {
        assertEquals("2023-11-14T22:13:20.000Z", time("1700000000").value().iso)
        val ms = time("1700000000123").value()
        assertEquals(1700000000L, ms.seconds)
        assertEquals(1700000000123L, ms.millis)
        val noon = time(" 2026-01-31T12:00:00Z ").value()
        assertEquals(1769860800L, noon.seconds)
        assertEquals(noon, time("2026-01-31T13:00:00+01:00").value())
        assertEquals(noon, time("2026-01-31T12:00:00").value())
        assertEquals("2026-01-31T00:00:00.000Z", time("2026-01-31").value().iso)
        assertEquals("1970-01-01T00:00:00.000Z", time("0").value().iso)
        assertEquals(-1L, time("-0.001").value().seconds)
        assertEquals(100000000000L, time("100000000000.9").value().millis)
    }

    @Test
    fun rejectsInvalidTimes() {
        assertEquals(ToolResult.Err("Type a Unix time or a date."), time(""))
        for (input in listOf("not a date", "99999999999999999999", "8640000000000001")) {
            assertEquals(ToolResult.Err("Not a time this can read. Try 1700000000 or 2026-01-31T12:00:00Z."), time(input))
        }
        assertEquals(ToolResult.Err("Too long, the limit is 64 characters."), time("1".repeat(ReviewTools.TIME_MAX_CHARS + 1)))
    }

    @Test
    fun pairsChangesAndNumbersEachSide() {
        val rows = sideBySide("a\nb\nc", "a\nB\nc\nd").value()
        assertEquals(listOf("same", "changed", "same", "added"), rows.map { it.kind })
        assertEquals(DiffRow("changed", Cell(2, "b"), Cell(2, "B")), rows[1])
        assertEquals(DiffRow("added", null, Cell(4, "d")), rows[3])
        assertEquals(DiffRow("removed", Cell(2, "y"), null), sideBySide("x\ny", "x").value()[1])
        assertEquals(listOf("added", "same", "removed"), sideBySide("a\r\nb", "b\na").value().map { it.kind })
    }

    @Test
    fun markupStaysText() {
        val html = "<img src=x onerror=alert(1)>"
        assertTrue(sideBySide(html, html).value().all { it.kind == "same" })
        val rows = sideBySide("same\n<b>old</b>", "same\nnew").value()
        assertEquals(listOf("same", "changed"), rows.map { it.kind })
        assertEquals("<b>old</b>", rows[1].left?.text)
    }

    @Test
    fun capsCharactersAndLines() {
        val chars = sideBySide("x".repeat(ReviewTools.DIFF_MAX_CHARS + 1), "")
        assertEquals(ToolResult.Err("Too long: each side holds at most 50,000 characters."), chars)
        val max = ReviewTools.DIFF_MAX_LINES
        val lines = sideBySide("", List(max + 1) { "l" }.joinToString("\n"))
        assertEquals(ToolResult.Err("Too many lines: each side holds at most 500."), lines)
        assertEquals(max, sideBySide(List(max) { "a" }.joinToString("\n"), List(max) { "b" }.joinToString("\n")).value().size)
    }
}
