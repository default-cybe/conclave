package dev.conclave.client

import dev.conclave.client.logic.CanvasEdit
import dev.conclave.client.logic.CanvasLayout
import dev.conclave.client.model.FlowArg
import dev.conclave.client.model.GraphEdge
import dev.conclave.client.model.GraphNode
import dev.conclave.client.model.LayoutPos
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.WorkflowGraph
import kotlinx.coroutines.runBlocking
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
}
