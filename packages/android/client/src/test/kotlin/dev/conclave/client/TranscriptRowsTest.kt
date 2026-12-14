package dev.conclave.client

import dev.conclave.client.logic.DiffLine
import dev.conclave.client.logic.Diffs
import dev.conclave.client.logic.DraftStore
import dev.conclave.client.logic.Findings
import dev.conclave.client.logic.LineComments
import dev.conclave.client.logic.Syntax
import dev.conclave.client.logic.ToolLines
import dev.conclave.client.logic.Transcript
import dev.conclave.client.logic.TranscriptReducer
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Message
import dev.conclave.client.model.MessageKind
import dev.conclave.client.model.Role
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolResultMeta
import dev.conclave.client.model.ToolUseBlock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Android transcript's tool rows, line comments and finding card (parity with web ToolRows, lineComments, FindingCard). */
class TranscriptRowsTest {

    private fun use(id: String, name: String, vararg pairs: Pair<String, String>) =
        ToolUseBlock(id, name, JsonObject(pairs.associate { (k, v) -> k to JsonPrimitive(v) }))

    @Test
    fun diffLinesGetTheirNumbersFromTheHunkHeaders() {
        val lines = Diffs.number(Diffs.parse("--- a/x\n+++ b/x\n@@ -10,3 +12,3 @@\n ctx\n-old\n+new\n tail\n"))
        assertEquals(listOf(null, null, null, 12, 11, 13, 14), lines.map { it.number })
        assertEquals(10, lines[3].oldNo)
        // an edit's own strings count from 1, each MultiEdit edit again
        val multi = Diffs.number(listOf(DiffLine(DiffLine.Kind.HUNK, "@@ edit 1 @@"), DiffLine(DiffLine.Kind.ADD, "+a"), DiffLine(DiffLine.Kind.HUNK, "@@ edit 2 @@"), DiffLine(DiffLine.Kind.DEL, "-b")))
        assertEquals(listOf(null, 1, null, 1), multi.map { it.number })
    }

    @Test
    fun aCommentQuotesTheLinesAndSaysWhereTheyAre() {
        val lines = Diffs.number(Diffs.parse("@@ -1,2 +1,3 @@\n keep\n-gone\n+one\n+two\n"))
        val picked = lines.subList(2, 5)
        assertEquals("lines 1-3", LineComments.spanWords(LineComments.span(lines.subList(1, 5))))
        val c = LineComments.on("src/a.ts", picked, "  why two?  ", id = "c1")!!
        assertEquals(2, c.line)
        assertEquals(3, c.endLine)
        assertNull(c.removed)
        assertEquals("-gone\n+one\n+two", c.quote)
        assertEquals("why two?", c.text)
        assertEquals("src/a.ts:2-3", LineComments.place(c))
        // removed lines only: the old file's numbers
        val gone = LineComments.on("src/a.ts", listOf(lines[2]), "keep it", id = "c2")!!
        assertEquals("src/a.ts:2 (removed)", LineComments.place(gone))
        assertEquals("line 2 (removed)", LineComments.spanWords(LineComments.span(listOf(lines[2]))))
        assertNull(LineComments.on("src/a.ts", picked, "   ", id = "c3"))
        assertEquals("src/a.ts:2 on branch wf/x", LineComments.place(gone.copy(removed = null, branch = "wf/x")))
    }

    @Test
    fun commentsGoAsOneMessage() {
        val a = LineComments.on("a.ts", listOf(DiffLine(DiffLine.Kind.ADD, "+x = 1", newNo = 4)), "rename x", id = "c1")!!
        val b = a.copy(id = "c2", quote = "+```", text = "fence")
        assertEquals("A comment on the diff:\n\na.ts:4\n```diff\n+x = 1\n```\nrename x", LineComments.format(listOf(a)))
        assertTrue(LineComments.format(listOf(a, b)).startsWith("2 comments on the diff:"))
        assertTrue(LineComments.format(listOf(b)).contains("````diff\n+```\n````"))
        assertEquals("1 comment on the diff", LineComments.trayWords(listOf(a)))
        assertEquals("2 comments on the diff", LineComments.trayWords(listOf(a, b)))
    }

    @Test
    fun commentsKeepOnDiskUntilTheChatGoes() {
        val dir = Files.createTempDirectory("comments").toFile()
        val c = LineComments.on("a.ts", listOf(DiffLine(DiffLine.Kind.ADD, "+x", newNo = 1)), "hm", id = "c1")!!
        DraftStore(dir).saveComments("s1", listOf(c))
        assertEquals(listOf(c), DraftStore(dir).comments("s1"))
        DraftStore(dir).clear("s1")
        assertEquals(emptyList(), DraftStore(dir).comments("s1"))
    }

    @Test
    fun syntaxColoursKnownLanguagesOnly() {
        val spans = Syntax.spans("val n = 42 // the answer", "src/A.kt")
        assertEquals(listOf(Syntax.Tok.KEYWORD, Syntax.Tok.NUMBER, Syntax.Tok.COMMENT), spans.map { it.tok })
        assertEquals("// the answer", "val n = 42 // the answer".substring(spans[2].start, spans[2].end))
        assertEquals(listOf(Syntax.Tok.KEYWORD, Syntax.Tok.STRING), Syntax.spans("return \"a\\\"b\"", "x.ts").map { it.tok })
        assertEquals(listOf(Syntax.Tok.COMMENT), Syntax.spans("# note", "run.sh").map { it.tok })
        assertEquals(listOf(Syntax.Tok.TYPE), Syntax.spans("Session x2", "a.swift").map { it.tok })
        assertTrue(Syntax.spans("val x = 1", "README.md").isEmpty())
        assertFalse(Syntax.knows(null))
    }

    @Test
    fun stepsSayDeniedAndTheExitCode() {
        val bash = use("b", "Bash", "command" to "make")
        val denied = ToolLines.step(bash, ToolResultBlock("b", JsonPrimitive("Denied by the owner"), isError = true))
        assertTrue(denied.denied)
        assertFalse(denied.failed)
        val failed = ToolLines.step(bash, ToolResultBlock("b", JsonPrimitive("boom"), isError = true, meta = ToolResultMeta(exitCode = 2)))
        assertTrue(failed.failed)
        assertEquals(2, failed.exitCode)
        assertTrue(ToolLines.step(bash, ToolResultBlock("b", JsonPrimitive("x"), isError = true, meta = ToolResultMeta(denied = true))).denied)
        assertFalse(ToolLines.step(bash, ToolResultBlock("b", JsonPrimitive("deniedness"), isError = true)).denied)
        assertEquals("1 failed, 2 denied", ToolLines.troubleWords(1, 2))
        assertEquals("1 denied", ToolLines.troubleWords(0, 1))
        assertEquals("", ToolLines.troubleWords(0, 0))
        assertEquals("c\nd", ToolLines.tail("a\nb\nc\nd\n\n", 2))
    }

    @Test
    fun anArtifactRowNamesItsTitle() {
        val made = ToolLines.step(use("a", "artifacts", "title" to "Chart", "content" to "<div/>"), null)
        assertEquals("Artifact:", made.verb)
        assertEquals("Chart", made.target)
        val update = ToolLines.step(use("a", "artifacts", "command" to "update", "title" to "Chart"), null)
        assertEquals("Updated", update.verb)
        assertEquals("an artifact: Chart", update.target)
    }

    @Test
    fun aRunningToolKeepsWhenItStarted() {
        var t = TranscriptReducer.apply(Transcript("s"), EngineEvent.ToolStarted("s", toolUseId = "b"), now = 1_000)
        t = TranscriptReducer.apply(t, EngineEvent.ToolStarted("s", toolUseId = "b"), now = 5_000)
        assertEquals(1_000L, t.toolStarted["b"])
        t = TranscriptReducer.apply(t, EngineEvent.ToolProgress("s", "b", "one\n"))
        t = TranscriptReducer.apply(t, EngineEvent.ToolProgress("s", "b", "two\n"))
        assertEquals("one\ntwo\n", t.toolOutput["b"])
        assertEquals("two\n", t.toolProgress["b"])
        t = TranscriptReducer.apply(t, EngineEvent.ToolCompleted("s", "b", ToolResultBlock("b", JsonPrimitive("ok"))))
        assertNull(t.toolStarted["b"])
    }

    @Test
    fun aFindingNoticeReadsAsACard() {
        val meta = Json.parseToJsonElement(
            """{"type":"finding","n":3,"title":"IDOR on /api/notes","state":"weird","where":"notes.ts:40","summary":"Any user reads any note.",
               "oracle":{"model":"anthropic/claude-sonnet","runs":[{"label":"Owner","detail":"200","pass":true}],"evidence":"GET /api/notes/2"},
               "refuter":{"votes":[{"lens":"Reach","vote":"holds","reason":"public"}],"assumptions":[{"text":"ids guessable","tested":false,"how":"not tried"}]},"extra":1}""",
        ) as JsonObject
        val m = Message("n1", kind = MessageKind.NOTICE, role = Role.ASSISTANT, meta = meta)
        val f = Findings.of(m)!!
        assertEquals(3, f.n)
        assertEquals("partial", f.shownState)
        assertEquals(1, f.oracle!!.runs.size)
        assertEquals(1, f.untested)
        assertNull(Findings.of(m.copy(meta = null)))
    }
}
