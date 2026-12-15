package dev.conclave.client.logic

import dev.conclave.client.ConclaveApiException
import dev.conclave.client.model.FlowArg
import dev.conclave.client.model.GraphNode
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.WorkflowGraph
import dev.conclave.client.model.WorkflowRunStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * Canvas editing on the phone, as the web's canvas/editor.ts: every edit goes
 * to the file at once through the hub's graph ops (no Save button), Undo and
 * Redo put back the version before or after a step through the restore
 * route, and a 409 (the file changed on disk) reloads the file and drops the
 * undo steps instead of writing over it. No Android here, so tests run it.
 */
object CanvasEdit {
    // ---- program ops (core client/flows.ts FlowOp) ----

    fun set(nodeId: String, input: String, value: JsonPrimitive) = buildJsonObject {
        put("op", "set"); put("nodeId", nodeId); put("input", input); put("value", value)
    }

    fun connect(nodeId: String, input: String, from: String, field: String? = null) = buildJsonObject {
        put("op", "connect"); put("nodeId", nodeId); put("input", input); put("from", from)
        if (field != null) put("field", field)
    }

    fun disconnect(nodeId: String, input: String) = buildJsonObject { put("op", "disconnect"); put("nodeId", nodeId); put("input", input) }

    fun insert(block: String, after: String? = null) = buildJsonObject {
        put("op", "insert"); put("block", block)
        if (after != null) put("after", after)
    }

    fun remove(nodeId: String) = buildJsonObject { put("op", "remove"); put("nodeId", nodeId) }

    fun rename(nodeId: String, name: String) = buildJsonObject { put("op", "rename"); put("nodeId", nodeId); put("name", name) }

    /** A typed setting as the widget wants it: a number widget sends a number, a toggle a boolean; null for a number that is not one. */
    fun settingValue(text: String, widget: String): JsonPrimitive? = when (widget) {
        "number" -> text.trim().toDoubleOrNull()?.takeIf { it.isFinite() }?.let { if (it == Math.floor(it)) JsonPrimitive(it.toLong()) else JsonPrimitive(it) }
        "toggle" -> JsonPrimitive(text == "true")
        else -> JsonPrimitive(text)
    }

    /** A field saves a change; a cleared one too, unless it is [required] (a name, a label, a model). */
    fun saves(old: String, text: String, required: Boolean): Boolean = text != old && (!required || text.isNotBlank())

    /** Re-run from here: an ended run (it replays from its journal) and the node's calls in it. */
    fun canReplay(status: WorkflowRunStatus?, seqs: List<Int>): Boolean = status != null && !WorkflowWords.isLive(status) && seqs.isNotEmpty()

    /** A literal as a field shows it. */
    fun text(v: JsonElement?): String = (v as? JsonPrimitive)?.contentOrNull ?: ""

    // ---- copy, paste (Duplicate) and delete for program blocks ----

    /** One copied block: its kind, its name, and each input (a setting or a wire) in order. */
    data class ClipBlock(val block: String, val name: String?, val args: Map<String, FlowArg>)

    /** Code statements are left out: there is no op that writes them. */
    fun copyClip(graph: WorkflowGraph, ids: Collection<String>): List<ClipBlock> = graph.nodes.filter { it.id in ids }.mapNotNull { n ->
        val block = n.block
        if (n.kind != "block" || block == null || n.args.orEmpty().values.any { it.locked != null }) return@mapNotNull null
        ClipBlock(block, n.declares.firstOrNull(), n.args.orEmpty().filterValues { it.ref != null || it.value is JsonPrimitive })
    }

    /**
     * Paste, as the web's pasteClip: each block is inserted at the end of the
     * file, then each input wired (a wire to another pasted block goes to its
     * copy) or set when it is not the default. Returns the new ids.
     */
    suspend fun pasteClip(clip: List<ClipBlock>, send: suspend (JsonObject) -> String?, default: (block: String, input: String) -> JsonElement?): List<String> {
        val renamed = HashMap<String, String>()
        val out = ArrayList<String>()
        for (b in clip) {
            val id = send(insert(b.block)) ?: continue
            out += id
            b.name?.let { renamed[it] = id }
            for ((input, a) in b.args) {
                val ref = a.ref
                if (ref != null) send(connect(id, input, renamed[ref] ?: ref, a.field))
                else if (a.value != default(b.block, input)) send(set(id, input, a.value as JsonPrimitive))
            }
        }
        return out
    }

    /** Remove ops for a selection, last block first, so a block is gone before the one it reads. */
    fun removeOps(graph: WorkflowGraph, ids: Collection<String>): List<JsonObject> = graph.nodes.filter { it.id in ids }.reversed().map { remove(it.id) }

    /** A workflow node renames by its label (an agent with a literal label). */
    fun workflowRenamable(n: GraphNode): Boolean = n.kind == "agent" && (n.opts?.get("label")?.value as? JsonPrimitive)?.isString == true

    /** A program block renames by its variable name. */
    fun programRenamable(n: GraphNode): Boolean = n.kind == "block" && n.declares.isNotEmpty()

    /** The names a block's input can be wired from: what the blocks above it declare. */
    fun wireSources(graph: WorkflowGraph, nodeId: String): List<String> {
        val i = graph.nodes.indexOfFirst { it.id == nodeId }
        return if (i <= 0) emptyList() else graph.nodes.take(i).flatMap { it.declares }
    }

    /** The workflow node kinds Add offers (web graph INSERTS). */
    val WORKFLOW_INSERTS = listOf(
        Triple("agent", "Agent", "One agent call"),
        Triple("parallel", "Parallel", "Two agents at once"),
        Triple("check", "Check", "Run a command"),
        Triple("approve", "Approve", "Wait for your yes"),
        Triple("ask", "Ask", "A question for you"),
    )

    // ---- runs and the agent (web canvas/run.ts) ----

    /** The folder a workflow script lives in, for its agent session; null for a built-in. */
    fun folderOf(path: String?): String? {
        if (path.isNullOrBlank() || path.startsWith("builtin:")) return null
        val i = path.lastIndexOf('/')
        return if (i > 0) path.substring(0, i) else null
    }

    /** The agent is mid-turn: running, or waiting on an approval or an answer. */
    fun agentBusy(status: SessionStatus?): Boolean = status == SessionStatus.RUNNING || status == SessionStatus.WAITING_APPROVAL || status == SessionStatus.WAITING_INPUT

    /** The title the web gives a workflow's agent session ("Canvas: review.js"). */
    fun agentTitle(file: String) = "Canvas: ${file.substringAfterLast('/')}"

    /**
     * The Code session Ask the agent continues for a workflow: the newest one
     * the web or the phone started for this file in its folder (the web keeps
     * the id per browser; the title and folder find it from any device). Only
     * the hub's own: a workflow file lives on the hub, and a same-named
     * session on another device would get the file's errors and edits.
     */
    fun agentSession(sessions: Iterable<Session>, file: String, cwd: String?): Session? =
        if (cwd == null) null else sessions.filter { Canvas.codeSession(it) && it.device == HUB_DEVICE && it.cwd == cwd && it.title == agentTitle(file) }.maxByOrNull { it.updatedAt }

    /** The hub itself as a session's device. */
    const val HUB_DEVICE = "local"

    /** What the agent gets with the owner's words: the file, the selected block and the last run's error. */
    fun agentMessage(text: String, file: String, selection: List<Pair<String, String>> = emptyList(), error: String? = null): String {
        val lines = mutableListOf("Canvas: I am editing $file. Edit that file to do what I ask; keep it a valid ${if (file.endsWith(".flow.ts")) "flow" else "workflow script"}.")
        if (selection.isNotEmpty()) lines += "Selected: ${selection.joinToString(", ") { "${it.first} (${it.second})" }}."
        if (!error.isNullOrBlank()) lines += "The last run failed: ${error.split('\n').take(6).joinToString("\n")}"
        return "${lines.joinToString("\n")}\n\n${text.trim()}"
    }

    // ---- saving, undo and conflicts ----

    sealed interface SaveState {
        data object Saved : SaveState
        data object Saving : SaveState
        data class Failed(val reason: String) : SaveState
    }

    fun saveWords(s: SaveState): String = when (s) {
        SaveState.Saved -> "Saved"
        SaveState.Saving -> "Saving"
        is SaveState.Failed -> "Not saved: ${s.reason}"
    }

    const val CONFLICT = "the file changed on disk, so the canvas reloaded it"

    fun isConflict(e: Throwable?): Boolean = e is ConclaveApiException && e.status == 409

    private fun reasonOf(e: Throwable): String = (e.message ?: e.toString()).removeSuffix(".")

    /** One undo step: [undo] and [redo] put the file (and any layout) back. */
    class Step(val label: String, val undo: suspend () -> Unit, val redo: suspend () -> Unit)

    /** Where an editor shows a version, restores one, reloads after a conflict and says its status. */
    interface Io<V> {
        fun show(v: V)
        suspend fun restore(sha: String, base: String): V
        suspend fun reload(): V
        fun status(s: SaveState)
        /** A conflict was handled, or a step failed: one line for the owner. */
        fun say(text: String)
    }

    /**
     * The editor of one file. [edit] runs one step: its ops are sent on
     * [sha] (the version the canvas shows) and each result goes to `took`. A
     * step that wrote something is one undo, even when a later op failed.
     * Steps, undos, redos and [refresh] run one at a time, so a quick second
     * tap is sent on the version the first wrote, not on the same sha.
     */
    class FileEditor<V>(val io: Io<V>, private val shaOf: (V) -> String) {
        var sha = ""
            private set
        var busy = false
            private set
        private val lock = Mutex()
        private val undos = ArrayList<Step>()
        private val redos = ArrayList<Step>()
        val canUndo get() = undos.isNotEmpty()
        val canRedo get() = redos.isNotEmpty()
        val nextUndo get() = undos.lastOrNull()?.label
        val nextRedo get() = redos.lastOrNull()?.label

        /**
         * The version the canvas shows (a load); ignored while a step runs. A
         * version from outside the editor drops Undo and Redo: their steps
         * would put back a version over it.
         */
        fun shows(sha: String) {
            if (busy || lock.isLocked || sha == this.sha) return
            this.sha = sha
            undos.clear()
            redos.clear()
        }

        /** The agent's poll: reads the file between steps and shows it when it moved, as [shows]. Null when it did not. */
        suspend fun refresh(read: suspend () -> V): V? = lock.withLock {
            val v = read()
            if (shaOf(v) == sha) return@withLock null
            undos.clear()
            redos.clear()
            take(v)
            v
        }

        private fun take(v: V) {
            sha = shaOf(v)
            io.show(v)
        }

        fun push(step: Step) {
            undos += step
            redos.clear()
        }

        private suspend fun failed(e: Throwable) {
            if (isConflict(e)) {
                runCatching { io.reload() }.getOrNull()?.let(::take)
                undos.clear()
                redos.clear()
                io.status(SaveState.Failed(CONFLICT))
                io.say("The file changed on disk. The canvas reloaded it and did not write your edit. Undo starts again from here.")
                return
            }
            io.status(SaveState.Failed(reasonOf(e)))
        }

        private suspend fun go(target: String) {
            busy = true
            io.status(SaveState.Saving)
            try {
                take(io.restore(target, sha))
                io.status(SaveState.Saved)
            } finally {
                busy = false
            }
        }

        /** Runs [run]; [extra] undoes and redoes what is not the script (the layout). */
        suspend fun <T> edit(label: String, extra: Step? = null, run: suspend (base: () -> String, took: (V) -> Unit) -> T): T? = lock.withLock {
            val before = sha
            busy = true
            io.status(SaveState.Saving)
            var out: T? = null
            var err: Throwable? = null
            try {
                out = run({ sha }, ::take)
            } catch (e: CancellationException) {
                busy = false
                throw e
            } catch (e: Throwable) {
                err = e
            }
            busy = false
            val after = sha
            if (after != before && !isConflict(err)) {
                push(Step(label, undo = { go(before); extra?.undo?.invoke() }, redo = { go(after); extra?.redo?.invoke() }))
            }
            if (err == null) io.status(SaveState.Saved)
            else {
                failed(err)
                if (!isConflict(err)) io.say(reasonOf(err))
            }
            out
        }

        suspend fun undo() = lock.withLock { move(undos, redos) { it.undo() } }

        suspend fun redo() = lock.withLock { move(redos, undos) { it.redo() } }

        /** A step that failed stays where it was; a conflict clears both stacks. */
        private suspend fun move(from: ArrayList<Step>, to: ArrayList<Step>, run: suspend (Step) -> Unit) {
            val s = from.removeLastOrNull() ?: return
            try {
                run(s)
                to += s
            } catch (e: CancellationException) {
                from += s
                throw e
            } catch (e: Throwable) {
                if (!isConflict(e)) {
                    from += s
                    io.say(reasonOf(e))
                }
                failed(e)
            }
        }
    }
}
