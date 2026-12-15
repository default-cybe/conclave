package dev.conclave.client

import dev.conclave.client.logic.BlockState
import dev.conclave.client.logic.CanvasEdit
import dev.conclave.client.logic.CanvasLayout
import dev.conclave.client.model.FlowArg
import dev.conclave.client.model.GraphEdge
import dev.conclave.client.model.GraphNode
import dev.conclave.client.model.LayoutPos
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.WorkflowGraph
import dev.conclave.client.model.WorkflowRunStatus
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Canvas editing on the phone, against the web's canvas/editor.ts and graph/layout.ts. */
class CanvasEditTest {
    private fun block(id: String, block: String, declares: List<String> = listOf(id), args: Map<String, FlowArg> = emptyMap(), phase: String? = null) =
        GraphNode(id = id, kind = "block", label = id, block = block, declares = declares, args = args, phase = phase)

    @Test
    fun pasteRewiresToCopiesAndSkipsDefaults() = runBlocking {
        val g = WorkflowGraph(
            nodes = listOf(
                block("url", "value", args = mapOf("value" to FlowArg(value = JsonPrimitive("https://x")))),
                block("page", "fetchUrl", args = mapOf("url" to FlowArg(ref = "url"), "as" to FlowArg(value = JsonPrimitive("text")))),
            ),
        )
        val clip = CanvasEdit.copyClip(g, listOf("url", "page"))
        val sent = ArrayList<JsonObject>()
        var n = 0
        val ids = CanvasEdit.pasteClip(clip, { op -> sent += op; if (op["op"]!!.jsonPrimitive.content == "insert") "new${++n}" else null }) { b, i -> if (b == "fetchUrl" && i == "as") JsonPrimitive("text") else null }
        assertEquals(listOf("new1", "new2"), ids)
        assertEquals(listOf("insert", "set", "insert", "connect"), sent.map { it["op"]!!.jsonPrimitive.content })
        assertEquals("new1", sent[3]["from"]!!.jsonPrimitive.content)
    }

    @Test
    fun lockedBlocksAreNotCopiedAndRemoveGoesLastFirst() {
        val g = WorkflowGraph(nodes = listOf(block("a", "value"), block("b", "log", args = mapOf("x" to FlowArg(locked = "computed")))))
        assertEquals(listOf("a"), CanvasEdit.copyClip(g, listOf("a", "b")).map { it.name })
        assertEquals(listOf("b", "a"), CanvasEdit.removeOps(g, listOf("a", "b")).map { it["nodeId"]!!.jsonPrimitive.content })
        assertEquals(listOf("a"), CanvasEdit.wireSources(g, "b"))
    }

    @Test
    fun settingValuesFollowTheWidget() {
        assertEquals(JsonPrimitive(3L), CanvasEdit.settingValue("3", "number"))
        assertEquals(JsonPrimitive(2.5), CanvasEdit.settingValue("2.5", "number"))
        assertEquals(JsonPrimitive(true), CanvasEdit.settingValue("true", "toggle"))
        assertEquals(JsonPrimitive("hi"), CanvasEdit.settingValue("hi", "text"))
        // a cleared text setting saves as empty; a number that is not one saves nothing
        assertEquals(JsonPrimitive(""), CanvasEdit.settingValue("", "text"))
        assertNull(CanvasEdit.settingValue("abc", "number"))
        assertNull(CanvasEdit.settingValue(" ", "number"))
        assertTrue(CanvasEdit.saves("old", "", required = false))
        assertFalse(CanvasEdit.saves("old", " ", required = true))
        assertFalse(CanvasEdit.saves("old", "old", required = false))
    }

    @Test
    fun replayNeedsAnEndedRunAndCalls() {
        assertTrue(CanvasEdit.canReplay(WorkflowRunStatus.FAILED, listOf(3)))
        assertTrue(CanvasEdit.canReplay(WorkflowRunStatus.DONE, listOf(3)))
        assertFalse(CanvasEdit.canReplay(WorkflowRunStatus.RUNNING, listOf(3)))
        assertFalse(CanvasEdit.canReplay(WorkflowRunStatus.FAILED, emptyList()))
        assertFalse(CanvasEdit.canReplay(null, listOf(3)))
    }

    @Test
    fun agentContext() {
        val msg = CanvasEdit.agentMessage(" add a step ", "flows/a.flow.ts", listOf("page" to "lines 3 to 4"), "boom")
        assertTrue(msg.startsWith("Canvas: I am editing flows/a.flow.ts. Edit that file to do what I ask; keep it a valid flow."))
        assertTrue(msg.contains("Selected: page (lines 3 to 4)."))
        assertTrue(msg.endsWith("The last run failed: boom\n\nadd a step"))
        assertEquals("/w", CanvasEdit.folderOf("/w/review.js"))
        assertNull(CanvasEdit.folderOf("builtin:review"))
        assertTrue(CanvasEdit.agentBusy(SessionStatus.WAITING_INPUT))
        assertFalse(CanvasEdit.agentBusy(SessionStatus.IDLE))
        val s = listOf(Session(id = "old", title = "Canvas: review.js", cwd = "/w", updatedAt = 1), Session(id = "new", title = "Canvas: review.js", cwd = "/w", updatedAt = 2), Session(id = "x", title = "Canvas: review.js", cwd = "/y", updatedAt = 3))
        assertEquals("new", CanvasEdit.agentSession(s, "/w/review.js", "/w")?.id)
    }

    @Test
    fun agentSessionIsTheHubsCodeSessionInThatFolder() {
        val t = "Canvas: review.js"
        val s = listOf(
            Session(id = "hub", title = t, cwd = "/w", updatedAt = 1),
            // same title and folder on a laptop: the workflow's file is not there
            Session(id = "laptop", title = t, cwd = "/w", device = "laptop", updatedAt = 5),
            Session(id = "chat", title = t, cwd = "/w", kind = dev.conclave.client.model.SessionKind.CHAT, updatedAt = 6),
        )
        assertEquals("hub", CanvasEdit.agentSession(s, "/w/review.js", "/w")?.id)
        // no folder (a built-in): never any session with that title
        assertNull(CanvasEdit.agentSession(s, "review", null))
    }

    @Test
    fun copyWorkflowGivesTheCopysPath() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(MockResponse(body = """{"id":"review","name":"review","source":"user","path":"/home/me/.conclave/workflows/review.js"}"""))
            val w = ConclaveClient(server.url("/").toString(), "t").copyWorkflow("review")
            assertEquals("/api/workflows/review/copy", server.takeRequest().url.encodedPath)
            assertEquals("/home/me/.conclave/workflows/review.js", w.path)
        } finally {
            server.close()
        }
    }

    private class FakeIo : CanvasEdit.Io<String> {
        var shown = ""
        val said = ArrayList<String>()
        var conflict = false
        override fun show(v: String) { shown = v }
        override suspend fun restore(sha: String, base: String): String = if (conflict) throw ConclaveApiException(409, "moved") else sha
        override suspend fun reload(): String = "disk"
        override fun status(s: CanvasEdit.SaveState) {}
        override fun say(text: String) { said += text }
    }

    @Test
    fun undoRedoAndConflict() = runBlocking {
        val io = FakeIo()
        val ed = CanvasEdit.FileEditor(io) { it }
        ed.shows("v1")
        ed.edit("rename") { _, took -> took("v2") }
        assertEquals("rename", ed.nextUndo)
        ed.undo()
        assertEquals("v1", ed.sha)
        assertTrue(ed.canRedo)
        ed.redo()
        assertEquals("v2", ed.sha)
        io.conflict = true
        ed.undo()
        assertEquals("disk", ed.sha)
        assertFalse(ed.canUndo)
        assertFalse(ed.canRedo)
        // a failed write that wrote nothing is no undo step
        io.conflict = false
        ed.edit("x") { _, _ -> throw ConclaveApiException(400, "bad") }
        assertFalse(ed.canUndo)
    }

    @Test
    fun anOutsideVersionDropsUndo() = runBlocking {
        val io = FakeIo()
        val ed = CanvasEdit.FileEditor(io) { it }
        ed.shows("A")
        ed.edit("rename") { _, took -> took("B") }
        ed.undo()
        ed.redo()
        assertTrue(ed.canUndo)
        // the agent wrote C: Undo would put back A over it
        ed.shows("C")
        assertEquals("C", ed.sha)
        assertFalse(ed.canUndo)
        assertFalse(ed.canRedo)
        // the agent's poll: a moved file is shown and drops the steps; the same file changes nothing
        ed.edit("x") { _, took -> took("D") }
        assertEquals("E", ed.refresh { "E" })
        assertEquals("E", io.shown)
        assertFalse(ed.canUndo)
        ed.edit("y") { _, took -> took("F") }
        assertNull(ed.refresh { "F" })
        assertTrue(ed.canUndo)
    }

    @Test
    fun stepsRunOneAtATime() = runBlocking {
        val ed = CanvasEdit.FileEditor(FakeIo()) { it }
        ed.shows("v1")
        val bases = ArrayList<String>()
        // two quick taps: the second step is sent on the version the first wrote, not the same sha
        val jobs = listOf("a", "b").map { k -> launch { ed.edit(k) { base, took -> bases += base(); yield(); took(base() + k) } } }
        jobs.joinAll()
        assertEquals(listOf("v1", "v1a"), bases)
        assertEquals("v1ab", ed.sha)
        assertEquals("b", ed.nextUndo)
    }

    @Test
    fun layoutColumnsFollowWiresAndKeepDraggedNodesInTheirBand() {
        val g = WorkflowGraph(
            nodes = listOf(block("a", "value", phase = "One"), block("b", "log", phase = "One"), block("c", "log", phase = "Two")),
            edges = listOf(GraphEdge("a", "b", "a")),
        )
        val auto = CanvasLayout.placed(g, vertical = false, saved = null)
        assertTrue(auto.pos.getValue("b").x > auto.pos.getValue("a").x)
        assertEquals(2, auto.bands.size)
        val phone = CanvasLayout.placed(g, vertical = true, saved = mapOf("a" to LayoutPos(900.0, 0.0)))
        assertEquals(phone.pos.getValue("a").x, phone.pos.getValue("b").x)
        val dragged = CanvasLayout.placed(g, vertical = false, saved = mapOf("a" to LayoutPos(5000.0, 0.0)))
        assertTrue(dragged.pos.getValue("a").x < auto.pos.getValue("c").x)
        assertEquals(LayoutPos(16.0, 24.0), CanvasLayout.snap(LayoutPos(13.0, 21.0)))
    }

    @Test
    fun opensOnTheLiveBlockAndGoToReachesTheFailedOne() {
        val s = listOf("a" to BlockState.DONE, "b" to BlockState.FAILED, "c" to BlockState.RUNNING)
        assertEquals("c", CanvasLayout.focusNode(s))
        assertEquals("b" to BlockState.FAILED, CanvasLayout.goTarget(s))
        assertNull(CanvasLayout.goTarget(listOf("a" to BlockState.DONE)))
        assertEquals("Go to failed block", CanvasLayout.goLabel(BlockState.FAILED, offScreen = true))
        assertNull(CanvasLayout.goLabel(BlockState.FAILED, offScreen = false))
        // a tall column: the node at 60% of the pane, clamped so the graph's ends stay on screen
        val graph = CanvasLayout.Band("", 0.0, 0.0, 280.0, 2000.0)
        val v = CanvasLayout.focusViewport(LayoutPos(16.0, 1000.0), graph, 400.0, 800.0)
        assertEquals(60.0, v.x)
        assertEquals(800.0 * 0.6 - (1000.0 + CanvasLayout.NODE_H / 2), v.y)
        assertTrue(CanvasLayout.onScreen(LayoutPos(16.0, 1000.0), v, 400.0, 800.0))
        assertFalse(CanvasLayout.onScreen(LayoutPos(16.0, 0.0), v, 400.0, 800.0))
        assertEquals(800.0 - 12.0 - 2000.0, CanvasLayout.focusViewport(LayoutPos(16.0, 1900.0), graph, 400.0, 800.0).y)
        // a short wide graph on a tablet: readable zoom, the start at the left
        val d = CanvasLayout.deskViewport(CanvasLayout.Band("", 0.0, 0.0, 3000.0, 200.0), null, 1000.0, 700.0)
        assertEquals(CanvasLayout.View(24.0, 250.0, 1.0), d)
    }
}
