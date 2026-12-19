package dev.conclave.client

import dev.conclave.client.logic.LatestJob
import dev.conclave.client.logic.PanelCard
import dev.conclave.client.logic.RunningTask
import dev.conclave.client.logic.SessionDetails
import dev.conclave.client.logic.ThumbCache
import dev.conclave.client.logic.Transcript
import dev.conclave.client.logic.TranscriptReducer
import dev.conclave.client.logic.UrlSource
import dev.conclave.client.model.Checkpoint
import dev.conclave.client.model.Role
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.WorkflowRun
import dev.conclave.client.model.WorkflowRunStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlin.test.assertFailsWith
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.Message
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionFile
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.ShellInfo
import dev.conclave.client.model.TextBlock
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolResultMeta
import dev.conclave.client.model.ToolUseBlock
import java.util.Base64
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The session panel, and its Files tab, worked out as the web's ContextPanel and FilesTab. */
class SessionDetailsTest {
    private fun use(id: String, name: String, input: JsonObject) = ToolUseBlock(id, name, input)
    private fun msg(seq: Long, vararg blocks: dev.conclave.client.model.ContentBlock, at: Long = seq) = Message("m$seq", seq = seq, content = blocks.toList(), createdAt = at)

    @Test
    fun cardsByKind() {
        assertEquals(listOf(PanelCard.CONTEXT, PanelCard.MEMORY), SessionDetails.cards(Session("c", kind = SessionKind.CHAT)))
        assertEquals(listOf(PanelCard.CONTEXT, PanelCard.PLAN, PanelCard.TASKS, PanelCard.MEMORY), SessionDetails.cards(Session("a", agent = "assistant")))
        assertEquals(PanelCard.entries, SessionDetails.cards(Session("s", agent = "coder")))
    }

    @Test
    fun shortPath() {
        assertEquals(".../work/app", SessionDetails.shortPath("/home/me/work/app"))
        assertEquals("/srv", SessionDetails.shortPath("/srv"))
        assertEquals("~", SessionDetails.shortPath(""))
    }

    @Test
    fun diffFilesCountEachFile() {
        val diff = """
            diff --git a/src/a.ts b/src/a.ts
            index 1..2 100644
            --- a/src/a.ts
            +++ b/src/a.ts
            @@ -1,2 +1,2 @@
            -old
            +new
            +more
            --- not a header inside a hunk
            diff --git a/b.md b/b.md
            new file mode 100644
            --- /dev/null
            +++ b/b.md
            @@ -0,0 +1 @@
            +hi
        """.trimIndent()
        val files = SessionDetails.diffFiles(diff)
        assertEquals(listOf("src/a.ts", "b.md"), files.map { it.path })
        assertEquals(2 to 2, files[0].added to files[0].removed)
        assertEquals(1 to 0, files[1].added to files[1].removed)
        assertEquals("+3 \u22122", SessionDetails.changesValue(files, 0, false))
        assertEquals("Device offline", SessionDetails.changesValue(files, 0, true))
        assertEquals("2 files", SessionDetails.changesValue(emptyList(), 2, false))
        assertEquals("None", SessionDetails.changesValue(emptyList(), 0, false))
    }

    @Test
    fun checkpointLabels() {
        val edit = msg(5, use("e", "Edit", buildJsonObject { put("file_path", "/w/src/auth.ts") }))
        val bash = msg(9, use("b", "Bash", buildJsonObject { put("command", "git commit -m x") }))
        assertEquals("Before editing auth.ts", SessionDetails.checkpointLabel(Checkpoint("c", seq = 4, commit = "9f3c2a7ff"), listOf(edit, bash)))
        assertEquals("Before git commit", SessionDetails.checkpointLabel(Checkpoint("c", seq = 6, commit = "9f3c2a7ff"), listOf(edit, bash)))
        assertEquals("Checkpoint 9f3c2a7", SessionDetails.checkpointLabel(Checkpoint("c", seq = 10, commit = "9f3c2a7ff"), listOf(edit, bash)))
    }

    @Test
    fun memoryUsedAndLearned() {
        val m = Message("m", meta = buildJsonObject { put("recalled", JsonArray(listOf(JsonPrimitive("a")))) })
        val list = listOf(MemoryEntry("a", useCount = 1), MemoryEntry("b", sourceSessionId = "s1"), MemoryEntry("c"))
        assertEquals(listOf("a", "b"), SessionDetails.memoryUsed(list, listOf(m), "s1").map { it.id })
        assertEquals("fact, used once", SessionDetails.memoryCite(list[0], "s1"))
    }

    @Test
    fun shellsFollowTheTranscriptAndTheHub() {
        val bg = buildJsonObject {
            put("command", "npm run dev")
            put("run_in_background", true)
        }
        val start = msg(1, use("u1", "Bash", bg), ToolResultBlock("u1", JsonPrimitive("Started in the background with id bash_1")))
        val kill = msg(2, use("u2", "KillShell", buildJsonObject { put("shell_id", "bash_1") }), ToolResultBlock("u2", JsonPrimitive("Killed bash_1")))
        assertEquals("running", SessionDetails.shells(listOf(start), null).single().state)
        assertEquals("stopped", SessionDetails.shells(listOf(start, kill), null).single().word)
        // the hub no longer holds it: a restart ended it
        assertEquals("ended", SessionDetails.shells(listOf(start), emptyList()).single().word)
        // a status from BashOutput, by meta
        val out = msg(3, use("u3", "BashOutput", buildJsonObject { put("bash_id", "bash_1") }), ToolResultBlock("u3", JsonPrimitive("..."), meta = ToolResultMeta(shellId = JsonPrimitive("bash_1"), status = JsonPrimitive("failed"))))
        assertEquals("failed", SessionDetails.shells(listOf(start, out), null).single().state)
        // one the transcript lost is listed from the hub
        val hub = listOf(ShellInfo("bash_7", "make", toolUseId = "gone", status = "running", startedAt = 5))
        assertEquals(listOf("bash_7"), SessionDetails.shells(emptyList(), hub).map { it.id })
    }

    @Test
    fun filesBytesFromBlocks() {
        val png = byteArrayOf(1, 2, 3)
        val b64 = Base64.getEncoder().encodeToString(png)
        val tool = ToolResultBlock("t", JsonArray(listOf(buildJsonObject { put("type", "text"); put("text", "x") }, buildJsonObject { put("type", "image"); put("data", b64) })))
        assertContentEquals(png, SessionDetails.bytesOf(SessionFile(part = 1, mediaType = "image/png"), tool))
        assertNull(SessionDetails.bytesOf(SessionFile(part = 0), tool))
        val page = TextBlock("Here:\n```html\n<p>hi</p>\n```\nand\n```svg\n<svg/>\n```")
        assertEquals("<svg/>\n", SessionDetails.bytesOf(SessionFile(page = 1), page)?.decodeToString())
        assertEquals(true, SessionDetails.isMedia(SessionFile(mediaType = "video/mp4")))
        // the grid decodes thumbnails with BitmapFactory, which cannot draw an SVG: it is a row that opens on a tap
        assertEquals(false, SessionDetails.isMedia(SessionFile(mediaType = "image/svg+xml")))
        assertEquals(true, SessionDetails.isMedia(SessionFile(mediaType = "image/png")))
    }

    @Test
    fun restoreFrom10To3LoadsTheCutHistory() {
        val ten = Transcript("s", messages = (1L..10L).map { Message("m$it", seq = it, role = Role.USER) })
        val hub = (1L..3L).map { Message("m$it", seq = it, role = Role.USER) }
        // the old path: a quiet reload after seq 10 gets nothing new, and 4..10 stay on screen
        assertEquals(10, TranscriptReducer.reloadAfter(ten))
        assertEquals(10, TranscriptReducer.loaded(ten, emptyList(), paged = false).messages.size)
        // after a restore the transcript starts again and reads the hub's whole history
        val cut = TranscriptReducer.rewound(ten)
        assertNull(TranscriptReducer.reloadAfter(cut))
        assertEquals(listOf(1L, 2L, 3L), TranscriptReducer.loaded(cut, hub, paged = true).messages.map { it.seq })
    }

    @Test
    fun changesSayNotLoadedWhenTheHubFailed() {
        assertEquals("Not loaded", SessionDetails.changesValue(emptyList(), 0, false, failed = true))
        assertEquals("None", SessionDetails.changesValue(emptyList(), 0, false))
    }

    @Test
    fun aNewerLoadCancelsTheOlderOne() = runTest {
        val latest = LatestJob()
        var shown = ""
        latest.launch(this) {
            delay(100)
            shown = "old"
        }
        latest.launch(this) { shown = "new" }
        advanceUntilIdle()
        assertEquals("new", shown)
    }

    @Test
    fun thumbsKeepOnlyWhatLoaded() = runTest {
        val cache = ThumbCache<String>(max = 2)
        var calls = 0
        // a failure is not kept: the next try loads again and can succeed
        assertFailsWith<IllegalStateException> { cache.get("a") { calls++; error("offline") } }
        assertNull(cache.peek("a"))
        assertEquals("A", cache.get("a") { calls++; "A" })
        assertEquals("A", cache.get("a") { calls++; "again" })
        assertEquals(2, calls)
        // a cancel (the thumbnail scrolled away) is not kept either
        assertFailsWith<CancellationException> { cache.get("b") { throw CancellationException("gone") } }
        assertNull(cache.peek("b"))
        // bounded: the least used goes first
        cache.get("b") { "B" }
        cache.get("c") { "C" }
        assertEquals(2, cache.size())
        assertNull(cache.peek("a"))
    }

    @Test
    fun urlOnlyFilesNeverSendTheTokenAway() {
        val hub = "https://hub.example"
        assertContentEquals(byteArrayOf(1, 2, 3), (SessionDetails.urlSource("data:image/png;base64," + Base64.getEncoder().encodeToString(byteArrayOf(1, 2, 3)), hub) as UrlSource.Inline).bytes)
        assertEquals(UrlSource.Hub("https://hub.example/api/x?y=1"), SessionDetails.urlSource("/api/x?y=1", hub))
        assertEquals(UrlSource.Hub("https://hub.example/api/x"), SessionDetails.urlSource("https://hub.example/api/x", hub))
        assertEquals(UrlSource.Web("https://cdn.example/api/x.png"), SessionDetails.urlSource("https://cdn.example/api/x.png", hub))
        assertEquals(UrlSource.Web("http://hub.example:8080/api/x"), SessionDetails.urlSource("http://hub.example:8080/api/x", hub))
        assertNull(SessionDetails.urlSource("//evil.example/api/x", hub))
        assertNull(SessionDetails.urlSource("javascript:alert(1)", hub))
        assertNull(SessionDetails.urlSource("blob:https://hub.example/1", hub))
    }

    @Test
    fun tasksSayPausedAndKeepWhatEnded() {
        val s = Session("s")
        assertEquals("paused", SessionDetails.taskWord(RunningTask.Flow(WorkflowRun("r", status = WorkflowRunStatus.PAUSED), null)))
        assertEquals("running", SessionDetails.taskWord(RunningTask.Flow(WorkflowRun("r", status = WorkflowRunStatus.RUNNING), null)))
        val task = use("t1", "Task", buildJsonObject { put("description", "Find the auth code") })
        assertEquals("paused", SessionDetails.taskWord(RunningTask.Agent(task, Session("c", status = SessionStatus.PAUSED))))
        val failedTask = use("t2", "Task", buildJsonObject { put("description", "Fix it") })
        val messages = listOf(msg(1, task, failedTask, at = 50))
        val results = mapOf("t1" to ToolResultBlock("t1", JsonPrimitive("Found it")), "t2" to ToolResultBlock("t2", JsonPrimitive("boom"), isError = true))
        val runs = listOf(
            WorkflowRun("w1", name = "deep-research", status = WorkflowRunStatus.DONE, sessionId = "s", finishedAt = 100),
            WorkflowRun("w2", name = "live", status = WorkflowRunStatus.RUNNING, sessionId = "s"),
            WorkflowRun("w3", name = "other", status = WorkflowRunStatus.DONE, sessionId = "x"),
        )
        val done = SessionDetails.finished(s, messages, results, runs, emptyList(), emptyList())
        assertEquals(listOf("Workflow deep-research", "Subagent Find the auth code", "Subagent Fix it"), done.map { it.title })
        assertEquals(listOf("done", "done", "failed"), done.map { it.word })
    }
}
