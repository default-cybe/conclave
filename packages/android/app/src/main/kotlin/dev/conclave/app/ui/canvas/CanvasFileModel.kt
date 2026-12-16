package dev.conclave.app.ui.canvas

import androidx.lifecycle.viewModelScope
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.client.cancelCanvasRun
import dev.conclave.client.canvasQueue
import dev.conclave.client.copyWorkflow
import dev.conclave.client.deleteWorkflowPreset
import dev.conclave.client.editWorkflowGraph
import dev.conclave.client.flowBlocks
import dev.conclave.client.flowGraph
import dev.conclave.client.flowOp
import dev.conclave.client.flowRun
import dev.conclave.client.insertWorkflowNode
import dev.conclave.client.logic.Canvas
import dev.conclave.client.logic.CanvasBlock
import dev.conclave.client.logic.CanvasEdit
import dev.conclave.client.logic.CanvasFile
import dev.conclave.client.logic.Paths
import dev.conclave.client.logic.StateTone
import dev.conclave.client.logic.WorkflowWords
import dev.conclave.client.model.CanvasQueuedRun
import dev.conclave.client.model.CreateSessionInput
import dev.conclave.client.model.FlowBlockSpec
import dev.conclave.client.model.FlowRunStatus
import dev.conclave.client.model.FlowRunView
import dev.conclave.client.model.FlowView
import dev.conclave.client.model.GraphNode
import dev.conclave.client.model.LayoutPos
import dev.conclave.client.model.Message
import dev.conclave.client.model.SendInput
import dev.conclave.client.model.StartWorkflowInput
import dev.conclave.client.model.WorkflowCall
import dev.conclave.client.model.WorkflowGraph
import dev.conclave.client.model.WorkflowGraphView
import dev.conclave.client.model.WorkflowPreset
import dev.conclave.client.model.WorkflowRunDetail
import dev.conclave.client.model.WorkflowRunStatus
import dev.conclave.client.model.WorkflowSource
import dev.conclave.client.model.WorkflowSummary
import dev.conclave.client.queueFlowRun
import dev.conclave.client.queueWorkflowRun
import dev.conclave.client.removeWorkflowNode
import dev.conclave.client.renameFlow
import dev.conclave.client.rerunWorkflowCalls
import dev.conclave.client.restoreFlow
import dev.conclave.client.restoreWorkflowGraph
import dev.conclave.client.runFlow
import dev.conclave.client.saveFlowLayout
import dev.conclave.client.saveWorkflowLayout
import dev.conclave.client.saveWorkflowPreset
import dev.conclave.client.startWorkflow
import dev.conclave.client.stopFlow
import dev.conclave.client.stopWorkflow
import dev.conclave.client.workflow
import dev.conclave.client.workflowGraph
import dev.conclave.client.workflowPresets
import dev.conclave.client.workflowRun
import dev.conclave.client.workflowRunGraph
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** How often a live run is read again (the web polls a program at 700 ms; the phone at 2 s). */
private const val POLL_MS = 2_000L

/** What the canvas shows. [canRun] false: a run's own canvas (read only), no Run. [editable]: every change saves to the file. */
data class CanvasView(
    val title: String,
    val meta: String,
    val blocks: List<CanvasBlock>,
    val word: String,
    val tone: StateTone,
    val since: Long? = null,
    val live: Boolean = false,
    val canRun: Boolean = false,
    val graphError: String? = null,
    val graph: WorkflowGraph = WorkflowGraph(),
    val program: Boolean = false,
    val editable: Boolean = false,
    /** A library workflow: Duplicate to edit. */
    val library: Boolean = false,
    val readOnly: String? = null,
    val output: String = "",
    val logs: List<Pair<String, String>> = emptyList(),
    /** A workflow node's calls in the shown run. */
    val calls: Map<String, List<WorkflowCall>> = emptyMap(),
    /** A program block's last value. */
    val values: Map<String, String> = emptyMap(),
    /** Ask the agent works here. */
    val agent: Boolean = false,
    /** The shown workflow run's status: Re-run from here needs an ended run. */
    val runStatus: WorkflowRunStatus? = null,
)

data class CanvasHistory(val canUndo: Boolean = false, val canRedo: Boolean = false, val nextUndo: String? = null, val nextRedo: String? = null)

/** The Agent sheet: its Code session, whether the agent works, and the newest messages. */
data class CanvasAgent(val sessionId: String? = null, val working: Boolean = false, val messages: List<Message> = emptyList())

/**
 * One file: a program (read through the newest Code session in its folder),
 * a workflow with its latest run, or one run of a workflow (a wfr_ id). A
 * program, and a workflow of your own, are edited as the web's canvas/editor.ts:
 * each change goes to the file through the hub's graph ops, with Undo and Redo.
 */
class CanvasViewModel(hub: HubRepository, private val file: CanvasFile) : HubViewModel(hub) {
    val view = MutableStateFlow<CanvasView?>(null)
    val error = MutableStateFlow<String?>(null)
    val busy = MutableStateFlow(false)
    val queue = MutableStateFlow<List<CanvasQueuedRun>>(emptyList())
    val askArgs = MutableStateFlow<WorkflowSummary?>(null)
    val presets = MutableStateFlow<List<WorkflowPreset>>(emptyList())
    val save = MutableStateFlow<CanvasEdit.SaveState>(CanvasEdit.SaveState.Saved)
    val history = MutableStateFlow(CanvasHistory())
    val positions = MutableStateFlow<Map<String, LayoutPos>>(emptyMap())
    val specs = MutableStateFlow<List<FlowBlockSpec>>(emptyList())
    val agent = MutableStateFlow(CanvasAgent())

    /** The block a step made (insert, paste): the screen selects it. */
    val made = MutableStateFlow<String?>(null)

    private var graph = WorkflowGraph()
    private var flowRun: FlowRunView? = null
    private var detail: WorkflowRunDetail? = null
    private var runId: String? = (file as? CanvasFile.Workflow)?.runId
    private var sessionId: String? = null
    private var poll: Job? = null
    private var agentJob: Job? = null
    private var wf: WorkflowGraphView? = null
    private var path: String? = null
    private var agentSid: String? = null
    private val runOnly: String? = (file as? CanvasFile.Workflow)?.runId

    /** The file, its workflow's args and its first run state are read: until then Run could skip the args and the canvas would open before the failed node. */
    private var ready = false

    private val editor = CanvasEdit.FileEditor<Any>(
        object : CanvasEdit.Io<Any> {
            override fun show(v: Any) = take(v)
            override suspend fun restore(sha: String, base: String): Any = when (file) {
                is CanvasFile.Program -> hub.api { it.restoreFlow(sid(), file.name, sha, base) }.view
                is CanvasFile.Workflow -> hub.api { it.restoreWorkflowGraph(file.id, sha, base) }.view
            }
            override suspend fun reload(): Any = read()
            override fun status(s: CanvasEdit.SaveState) {
                save.value = s
            }
            override fun say(text: String) = tell(text)
        },
    ) { v -> (v as? FlowView)?.sha ?: (v as? WorkflowGraphView)?.sha ?: "" }

    private fun tell(text: String) = say(text)

    init {
        load()
    }

    private fun sid(): String = sessionId ?: throw IllegalStateException("No Code session works in that folder.")

    private suspend fun read(): Any = when (file) {
        is CanvasFile.Program -> hub.api { it.flowGraph(sid(), file.name) }
        is CanvasFile.Workflow -> if (runOnly != null) hub.api { it.workflowRunGraph(runOnly) } else hub.api { it.workflowGraph(file.id) }
    }

    /** Show a version of the file (a load, a step's result, an undo). */
    private fun take(v: Any) {
        when (v) {
            is FlowView -> {
                graph = v.graph
                v.layout?.let { positions.value = it }
            }
            is WorkflowGraphView -> {
                wf = v
                graph = v.graph
                v.layout?.let { positions.value = it }
            }
        }
        publish()
    }

    private fun shaOf(v: Any) = (v as? FlowView)?.sha ?: (v as? WorkflowGraphView)?.sha ?: ""

    fun load() {
        viewModelScope.launch {
            try {
                when (file) {
                    is CanvasFile.Program -> {
                        sessionId = Canvas.sessionFor(hub.sessions.value, file.device, file.cwd)?.id ?: file.sessionId.ifBlank { null }
                            ?: throw IllegalStateException("No Code session works in ${file.cwd} on ${file.device}, so the hub cannot read its flows. Start one there, then open the file again.")
                        val v = hub.api { it.flowGraph(sid(), file.name) }
                        if (!Canvas.flowLive(flowRun)) flowRun = v.lastRun
                        editor.shows(v.sha)
                        take(v)
                        if (specs.value.isEmpty()) specs.value = runCatching { hub.api { it.flowBlocks() } }.getOrDefault(emptyList())
                    }
                    is CanvasFile.Workflow -> {
                        val v = read()
                        editor.shows(shaOf(v))
                        take(v)
                        if (runOnly == null) {
                            val w = hub.api { it.workflow(file.id) }
                            path = w.path
                            if (!w.argsSchema.isNullOrEmpty()) {
                                askArgs.value = w
                                presets.value = runCatching { hub.api { it.workflowPresets(file.id) } }.getOrDefault(emptyList())
                            }
                            if (runId == null) runId = w.lastRun?.id
                        }
                    }
                }
                ready = true
                readRun()
                error.value = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // the file and its args read but not the run: show the file without it
                if (ready && view.value == null) publish()
                if (view.value == null) error.value = errorText(e) else say(errorText(e))
            }
        }
    }

    private suspend fun readRun() {
        readQueue()
        when (file) {
            is CanvasFile.Program -> sessionId?.let { sid -> hub.api { it.flowRun(sid, file.name) }?.let { flowRun = it } }
            is CanvasFile.Workflow -> runId?.let { id -> detail = hub.api { it.workflowRun(id) } }
        }
        publish()
    }

    private suspend fun readQueue() {
        if (runOnly != null) return
        val before = queue.value
        queue.value = try {
            hub.api { it.canvasQueue(Canvas.queueFile(file, sessionId)) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            before
        }
        if (before.isNotEmpty() && queue.value.none { it.id == before[0].id }) latest()
    }

    private suspend fun latest() {
        if (file is CanvasFile.Workflow && runOnly == null) hub.api { it.workflow(file.id) }.lastRun?.id?.let { runId = it }
    }

    private fun lastError(): String? = when (file) {
        is CanvasFile.Program -> flowRun?.takeIf { it.status == FlowRunStatus.FAILED }?.error
        is CanvasFile.Workflow -> detail?.takeIf { it.run.status == WorkflowRunStatus.FAILED }?.let { d -> d.run.error ?: d.calls.firstOrNull { it.error != null }?.error }
    }

    private fun publish() {
        if (!ready) return
        val v = when (file) {
            is CanvasFile.Program -> {
                val r = flowRun
                val failed = r?.nodes.orEmpty().filterValues { !it.ok }.keys
                CanvasView(
                    title = file.title,
                    meta = listOf("Program", Paths.shortPath(file.cwd), file.device).filter { it.isNotBlank() }.joinToString(", "),
                    blocks = Canvas.programBlocks(graph, r),
                    word = r?.let { programWord(it.status) } ?: "not run yet",
                    tone = r?.let { programTone(it.status) } ?: StateTone.DIM,
                    since = r?.startedAt?.takeIf { r.status == FlowRunStatus.RUNNING },
                    live = Canvas.flowLive(r),
                    canRun = true,
                    graphError = graph.error,
                    graph = graph,
                    program = true,
                    editable = sessionId != null,
                    output = r?.output?.ifBlank { null } ?: r?.error.orEmpty(),
                    logs = r?.nodes.orEmpty().map { (id, n) -> (n.ms?.let { "$it ms" } ?: "") to "$id: ${if (n.ok) n.summary ?: "done" else "failed, ${(n.error ?: "").lineSequence().first()}"}" },
                    values = r?.nodes.orEmpty().filterValues { it.ok }.mapNotNull { (k, n) -> (n.value ?: n.summary)?.let { k to it } }.toMap(),
                    agent = sessionId != null,
                ).let { if (failed.isNotEmpty() && it.word == "failed") it.copy(word = "failed at ${failed.joinToString(", ")}") else it }
            }
            is CanvasFile.Workflow -> {
                val r = detail?.run
                val live = r != null && WorkflowWords.isLive(r.status)
                val w = wf
                val editable = runOnly == null && w?.editable == true
                val runs = detail?.let { d -> Canvas.nodeRuns(graph, d.calls) }.orEmpty()
                CanvasView(
                    title = graph.name.ifBlank { file.name },
                    meta = if (file.runId != null) "Run of ${file.name}, read only" else listOf("Workflow", if (w?.source == WorkflowSource.BUILTIN || w?.source == WorkflowSource.PLUGIN) "library" else "yours", if (editable) "" else "read only").filter { it.isNotBlank() }.joinToString(", "),
                    blocks = Canvas.workflowBlocks(graph, detail?.calls, r?.error),
                    word = r?.let { WorkflowWords.runWord(it.status) + (it.phaseTitle?.takeIf { live }?.let { p -> ", in $p" } ?: "") } ?: "not run yet",
                    tone = r?.let { WorkflowWords.runTone(it.status) } ?: StateTone.DIM,
                    since = if (live) r.startedAt ?: r.createdAt else null,
                    live = live,
                    canRun = file.runId == null,
                    graph = graph.copy(nodes = graph.nodes.filter { it.fn != true }),
                    editable = editable,
                    library = runOnly == null && (w?.source == WorkflowSource.BUILTIN || w?.source == WorkflowSource.PLUGIN),
                    readOnly = w?.readOnly,
                    output = r?.error ?: detail?.result?.toString().orEmpty(),
                    logs = detail?.logs.orEmpty().map { (if (it.ts > 0) java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(java.util.Date(it.ts)) else "") to it.text },
                    calls = runs.mapValues { (_, nr) -> detail?.calls.orEmpty().filter { it.seq in nr.seqs } },
                    agent = editable,
                    runStatus = r?.status,
                )
            }
        }
        view.value = v
        history.value = CanvasHistory(editor.canUndo, editor.canRedo, editor.nextUndo, editor.nextRedo)
        if ((v.live || queue.value.isNotEmpty()) && poll?.isActive != true) {
            poll = viewModelScope.launch { Canvas.pollLive(POLL_MS, { view.value?.live == true || queue.value.isNotEmpty() }, view.subscriptionCount) { readRun() } }
        }
    }

    // ---- runs ----

    fun run(args: JsonElement? = null) {
        if (busy.value) return
        busy.value = true
        action {
            try {
                when (file) {
                    is CanvasFile.Program -> {
                        flowRun = hub.api { it.runFlow(sid(), file.name) }
                        publish()
                    }
                    is CanvasFile.Workflow -> {
                        runId = hub.api { it.startWorkflow(StartWorkflowInput(name = file.id, args = args)) }.id
                        readRun()
                    }
                }
            } finally {
                busy.value = false
            }
        }
    }

    /**
     * A failed node's Re-run: a program runs the whole file; a workflow re-runs
     * the node's calls and what depends on them. From a run's own canvas the
     * new run opens in [onOpen].
     */
    fun rerun(nodeId: String, onOpen: (CanvasFile) -> Unit = {}) {
        val f = file as? CanvasFile.Workflow ?: return run()
        val r = detail?.run ?: return
        val seqs = view.value?.calls?.get(nodeId)?.map { it.seq }.orEmpty()
        if (!CanvasEdit.canReplay(r.status, seqs) || busy.value) return
        busy.value = true
        action {
            try {
                val next = hub.api { it.rerunWorkflowCalls(r.id, seqs) }
                if (runOnly != null) onOpen(f.copy(runId = next.id, live = true, failed = false))
                else {
                    runId = next.id
                    readRun()
                }
            } finally {
                busy.value = false
            }
        }
    }

    fun queueRun(args: JsonElement? = null) = action("Queued") {
        val q = when (file) {
            is CanvasFile.Program -> hub.api { it.queueFlowRun(sid(), file.name) }
            is CanvasFile.Workflow -> hub.api { it.queueWorkflowRun(file.id, args) }
        }
        readQueue()
        if (queue.value.none { it.id == q.id }) latest()
        readRun()
    }

    fun cancelQueued(id: String) = action("Cancelled") {
        hub.api { it.cancelCanvasRun(id) }
        readRun()
    }

    fun savePreset(name: String, args: JsonElement?) = action("Preset saved") {
        val w = askArgs.value ?: return@action
        hub.api { it.saveWorkflowPreset(w.id, name, args) }
        presets.value = hub.api { it.workflowPresets(w.id) }
    }

    fun removePreset(p: WorkflowPreset) = action {
        val w = askArgs.value ?: return@action
        hub.api { it.deleteWorkflowPreset(w.id, p.id) }
        presets.value = hub.api { it.workflowPresets(w.id) }
    }

    fun stop() = action("Stopped") {
        when (file) {
            is CanvasFile.Program -> sessionId?.let { sid -> hub.api { it.stopFlow(sid, file.name) }?.let { flowRun = it } }
            is CanvasFile.Workflow -> runId?.let { id -> hub.api { it.stopWorkflow(id) } }
        }
        readRun()
    }

    // ---- editing ----

    private fun after() {
        history.value = CanvasHistory(editor.canUndo, editor.canRedo, editor.nextUndo, editor.nextRedo)
    }

    fun undo() = viewModelScope.launch { editor.undo(); after() }

    fun redo() = viewModelScope.launch { editor.redo(); after() }

    private suspend fun saveLayout(next: Map<String, LayoutPos>) {
        positions.value = next
        when (file) {
            is CanvasFile.Program -> hub.api { it.saveFlowLayout(sid(), file.name, next) }
            is CanvasFile.Workflow -> hub.api { it.saveWorkflowLayout(file.id, next) }
        }
    }

    /** A step of program ops, each sent on the version the last one wrote; [done] gets the ids it made. */
    private fun ops(label: String, done: suspend (List<String>) -> Unit = {}, body: suspend (send: suspend (JsonObject) -> String?) -> Unit) {
        val f = file as? CanvasFile.Program ?: return
        viewModelScope.launch {
            editor.edit(label) { base, took ->
                val ids = ArrayList<String>()
                body { op -> hub.api { it.flowOp(sid(), f.name, op, base()) }.also { r -> took(r.view) }.nodeId?.also { ids += it } }
                done(ids)
            }
            after()
        }
    }

    fun add(kind: String) {
        when (file) {
            is CanvasFile.Program -> ops("new block", { ids -> made.value = ids.firstOrNull() }) { send -> send(CanvasEdit.insert(kind)) }
            is CanvasFile.Workflow -> {
                // the hub renumbers saved positions for an insert: undo puts the old ones back
                val prev = positions.value
                var shifted: Map<String, LayoutPos>? = null
                viewModelScope.launch {
                    val id = editor.edit("new node", CanvasEdit.Step("layout", { saveLayout(prev) }, { shifted?.let { saveLayout(it) } })) { base, took ->
                        val r = hub.api { it.insertWorkflowNode(file.id, kind, base()) }
                        shifted = r.view.layout
                        took(r.view)
                        r.nodeId
                    }
                    made.value = id
                    after()
                }
            }
        }
    }

    fun remove(ids: List<String>) {
        if (ids.isEmpty()) return
        val label = if (ids.size > 1) "remove ${ids.size} ${if (file is CanvasFile.Program) "blocks" else "nodes"}" else "remove"
        when (file) {
            is CanvasFile.Program -> ops(label) { send -> for (op in CanvasEdit.removeOps(graph, ids)) send(op) }
            is CanvasFile.Workflow -> {
                val prev = positions.value
                var later: Map<String, LayoutPos>? = null
                viewModelScope.launch {
                    editor.edit(label, CanvasEdit.Step("layout", { saveLayout(prev) }, { later?.let { saveLayout(it) } })) { base, took ->
                        // last first, so the ids still to go do not move
                        for (nid in ids.sortedByDescending { id -> graph.nodes.indexOfFirst { it.id == id } }) {
                            val r = hub.api { it.removeWorkflowNode(file.id, nid, base()) }
                            later = r.view.layout
                            took(r.view)
                        }
                    }
                    after()
                }
            }
        }
    }

    /** The node menu's Duplicate: a paste of that one block, a little below and right of it. */
    fun duplicate(id: String) {
        val clip = CanvasEdit.copyClip(graph, listOf(id))
        if (clip.isEmpty()) return
        val p = positions.value[id]
        ops("duplicate", { ids ->
            made.value = ids.firstOrNull()
            val first = ids.firstOrNull()
            if (p != null && first != null) runCatching { saveLayout(positions.value + (first to LayoutPos(p.x + 24, p.y + 24))) }
        }) { send -> CanvasEdit.pasteClip(clip, send) { b, i -> specs.value.firstOrNull { it.block == b }?.inputs?.firstOrNull { it.name == i }?.default } }
    }

    fun rename(node: GraphNode, name: String) {
        val next = name.trim()
        if (next.isEmpty()) return
        when (file) {
            is CanvasFile.Program -> if (next != node.declares.firstOrNull()) {
                val p = positions.value[node.id]
                ops("rename", { ids -> ids.firstOrNull()?.let { nid -> if (p != null) runCatching { saveLayout(positions.value + (nid to p)) } } }) { send -> send(CanvasEdit.rename(node.id, next)) }
            }
            is CanvasFile.Workflow -> setting(node.id, "label", next)
        }
    }

    fun setInput(nodeId: String, input: String, value: JsonPrimitive) = ops(input) { send -> send(CanvasEdit.set(nodeId, input, value)) }

    /** A typed field's text: a number that is not one is said, not saved. */
    fun setInput(nodeId: String, input: String, text: String, widget: String) {
        val value = CanvasEdit.settingValue(text, widget) ?: return say("$input needs a number.")
        setInput(nodeId, input, value)
    }

    fun connect(nodeId: String, input: String, from: String?) =
        if (from == null) ops("cut wire") { send -> send(CanvasEdit.disconnect(nodeId, input)) } else ops("wire") { send -> send(CanvasEdit.connect(nodeId, input, from)) }

    /** An agent node's label, model, agentType or prompt part, saved at once. */
    fun setting(nodeId: String, field: String, value: String, part: Int? = null) {
        val f = file as? CanvasFile.Workflow ?: return
        viewModelScope.launch {
            editor.edit(if (field == "label") "rename" else field) { base, took -> took(hub.api { it.editWorkflowGraph(f.id, nodeId, field, value, base(), part) }.view) }
            after()
        }
    }

    fun move(id: String, at: LayoutPos) {
        val prev = positions.value
        val next = prev + (id to dev.conclave.client.logic.CanvasLayout.snap(at))
        action { saveLayout(next) }
        editor.push(CanvasEdit.Step("move", { saveLayout(prev) }, { saveLayout(next) }))
        after()
    }

    /** Duplicate to edit: the library workflow copied to your own, where it is editable. */
    fun duplicateToEdit() {
        val f = file as? CanvasFile.Workflow ?: return
        action("Duplicated. The copy is yours to edit.") {
            // Ask the agent edits the copy's file, not the library's
            path = hub.api { it.copyWorkflow(f.id) }.path
            val v = hub.api { it.workflowGraph(f.id) }
            editor.shows(v.sha)
            take(v)
        }
    }

    /** The program's new file name; [onDone] opens the renamed file. */
    fun renameFile(to: String, onDone: (CanvasFile) -> Unit) {
        val f = file as? CanvasFile.Program ?: return
        if (to.isBlank() || to == f.name) return
        action { onDone(f.copy(name = hub.api { it.renameFlow(sid(), f.name, to.trim()) }.name)) }
    }

    // ---- Ask the agent (web canvas AgentPanel) ----

    private val agentFile: String get() = when (file) {
        is CanvasFile.Program -> "flows/${file.title}"
        is CanvasFile.Workflow -> path ?: file.id
    }

    private val agentCwd: String? get() = when (file) {
        is CanvasFile.Program -> file.cwd
        is CanvasFile.Workflow -> CanvasEdit.folderOf(path)
    }

    private fun agentSession(): String? = when (file) {
        is CanvasFile.Program -> sessionId
        is CanvasFile.Workflow -> agentSid ?: CanvasEdit.agentSession(hub.sessions.value, agentFile, agentCwd)?.id
    }

    /** The Agent sheet opened: its session's newest messages. */
    fun openAgent() {
        val sid = agentSession() ?: return
        viewModelScope.launch { readAgent(sid) }
    }

    private suspend fun readAgent(sid: String) {
        val st = hub.sessions.value.firstOrNull { it.id == sid }?.status
        val msgs = runCatching { hub.api { it.messages(sid, limit = 30) } }.getOrDefault(agent.value.messages)
        agent.value = CanvasAgent(sid, CanvasEdit.agentBusy(st), msgs)
    }

    /** The owner's words go to the file's Code session with the file, the selected block and the last error. */
    fun askAgent(text: String, selected: GraphNode?) {
        if (text.isBlank()) return
        viewModelScope.launch {
            try {
                var sid = agentSession()
                if (sid == null || hub.sessions.value.none { it.id == sid }) {
                    val s = hub.api {
                        it.createSession(CreateSessionInput(device = (file as? CanvasFile.Program)?.device ?: CanvasEdit.HUB_DEVICE, cwd = agentCwd, title = CanvasEdit.agentTitle(agentFile)))
                    }
                    hub.putSession(s)
                    sid = s.id
                    agentSid = s.id
                }
                val msg = CanvasEdit.agentMessage(text, agentFile, listOfNotNull(selected?.let { it.label.ifBlank { it.id } to "lines ${it.span.start} to ${it.span.end}" }), lastError())
                agent.value = agent.value.copy(sessionId = sid, working = true)
                hub.api { it.send(sid, SendInput(text = msg, whenBusy = "queue")) }
                watchAgent(sid)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                agent.value = agent.value.copy(working = false)
                say(errorText(e))
            }
        }
    }

    /** While the agent works the canvas reads the file every 2 s and shows each edit; once more when the turn ends. */
    private fun watchAgent(sid: String) {
        agentJob?.cancel()
        agentJob = viewModelScope.launch {
            var seen = false
            var tries = 0
            while (true) {
                delay(POLL_MS)
                tries++
                val busyNow = CanvasEdit.agentBusy(hub.sessions.value.firstOrNull { it.id == sid }?.status)
                if (busyNow) seen = true
                reloadIfChanged()
                readAgent(sid)
                // the status can lag the send: give it a few polls to show the turn started
                if (!busyNow && (seen || tries >= 5)) break
            }
            reloadIfChanged()
            agent.value = agent.value.copy(working = false)
        }
    }

    /** Between steps, never during one: the agent's version drops Undo and Redo (they would write over it). */
    private suspend fun reloadIfChanged() {
        try {
            editor.refresh { read() }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    private fun programWord(s: FlowRunStatus) = if (s == FlowRunStatus.APPROVAL) "waiting for approval" else s.wire

    private fun programTone(s: FlowRunStatus) = when (s) {
        FlowRunStatus.RUNNING -> StateTone.SIGNAL
        FlowRunStatus.APPROVAL -> StateTone.WARN
        FlowRunStatus.DONE -> StateTone.OK
        FlowRunStatus.FAILED, FlowRunStatus.REFUSED -> StateTone.FAULT
        FlowRunStatus.STOPPED -> StateTone.DIM
    }
}
