package dev.conclave.client.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

// Canvas mode DTOs (docs/design/CANVAS-MODE.md): the parts of
// packages/core/src/client/graph.ts and flows.ts the phone reads and edits.
// Unknown keys are ignored.

@Serializable
data class GraphSpan(val start: Int = 0, val end: Int = 0)

/** A call found inside a node's text (a loop or a helper). */
@Serializable
data class GraphInnerCall(val name: String = "", val line: Int = 0, val label: String? = null)

/** A literal option of an agent node, or one string part of its prompt. */
@Serializable
data class GraphLiteral(val value: JsonElement? = null)

/** One input of a flow block: a literal setting, a wire ([ref], [field]), or [locked] (computed, not editable here). */
@Serializable
data class FlowArg(
    val value: JsonElement? = null,
    val ref: String? = null,
    val field: String? = null,
    val locked: String? = null,
)

/** A wire: the name [from] declares, read by [to]. */
@Serializable
data class GraphEdge(val from: String, val to: String, val name: String = "")

/** Where the owner dragged a node (the layout side file), in canvas units. */
@Serializable
data class LayoutPos(val x: Double = 0.0, val y: Double = 0.0)

@Serializable
data class GraphNode(
    /** Kind plus its ordinal among nodes of that kind ("agent-2"). */
    val id: String,
    /** agent, parallel, pipeline, check, approve, ask, workflow, return, log, code or block. */
    val kind: String = "code",
    val label: String = "",
    val span: GraphSpan = GraphSpan(),
    /** The last phase('...') above it at the top level. */
    val phase: String? = null,
    /** The statement declares a function (a helper): its calls run from other nodes. */
    val fn: Boolean? = null,
    val calls: List<GraphInnerCall> = emptyList(),
    val opts: Map<String, GraphLiteral>? = null,
    /** Flow block: the catalog entry, e.g. fetchUrl. */
    val block: String? = null,
    /** Names the statement declares, the sources of its wires. */
    val declares: List<String> = emptyList(),
    /** Flow block: its inputs by name. */
    val args: Map<String, FlowArg>? = null,
    /** Agent: the string literals of the prompt. */
    val promptParts: List<GraphLiteral>? = null,
    /** Why the prompt cannot be edited, when it cannot. */
    val promptLocked: String? = null,
    /** The statement's exact text. */
    val source: String = "",
)

@Serializable
data class WorkflowGraph(
    val name: String = "",
    val phases: List<String> = emptyList(),
    val nodes: List<GraphNode> = emptyList(),
    val edges: List<GraphEdge> = emptyList(),
    /** A program that does not parse says why. */
    val error: String? = null,
)

/** GET /api/workflows/:id/graph and GET /api/workflows/runs/:id/graph. */
@Serializable
data class WorkflowGraphView(
    val graph: WorkflowGraph = WorkflowGraph(),
    /** sha256 of the script: the baseSha of an edit. */
    val sha: String = "",
    val source: WorkflowSource = WorkflowSource.USER,
    val editable: Boolean = false,
    val readOnly: String? = null,
    val stale: List<String> = emptyList(),
    val workflowId: String? = null,
    val layout: Map<String, LayoutPos>? = null,
)

/** POST /api/workflows/:id/graph/(edit|insert|remove|restore). */
@Serializable
data class GraphEditResult(
    val sha: String = "",
    val diff: String = "",
    val view: WorkflowGraphView = WorkflowGraphView(),
    /** insert: the new node's id. */
    val nodeId: String? = null,
)

/** One input of a block kind: its widget (text, number, toggle, combo) and the default a new block gets. */
@Serializable
data class FlowInputSpec(
    val name: String,
    val widget: String = "text",
    val default: JsonElement? = null,
    val options: List<String>? = null,
    val help: String? = null,
)

/** A block kind of the catalog (GET /api/graph/nodes?use=program). */
@Serializable
data class FlowBlockSpec(
    val block: String,
    val title: String = "",
    val help: String = "",
    val family: String = "",
    val inputs: List<FlowInputSpec> = emptyList(),
    val output: Boolean = true,
    val ownerOnly: Boolean? = null,
)

/** POST /api/sessions/:id/flows/:name/graph/(op|restore). */
@Serializable
data class FlowEditResult(
    val sha: String = "",
    val diff: String = "",
    val view: FlowView = FlowView(),
    /** insert: the new node's id; rename: the block's new id. */
    val nodeId: String? = null,
)

/** The last value or error a program block had in a run. */
@Serializable
data class FlowNodeLive(
    val ok: Boolean = false,
    val ms: Long? = null,
    /** "30 items", "200 chars", the value itself when short. */
    val summary: String? = null,
    val value: String? = null,
    val error: String? = null,
)

@Serializable
enum class FlowRunStatus(val wire: String) {
    @SerialName("approval") APPROVAL("approval"),
    @SerialName("running") RUNNING("running"),
    @SerialName("done") DONE("done"),
    @SerialName("failed") FAILED("failed"),
    @SerialName("stopped") STOPPED("stopped"),
    @SerialName("refused") REFUSED("refused"),
}

@Serializable
data class FlowRunView(
    val runId: String = "",
    val flow: String = "",
    val status: FlowRunStatus = FlowRunStatus.DONE,
    val startedAt: Long = 0,
    val finishedAt: Long? = null,
    val output: String = "",
    /** By node id: present once the block ended. */
    val nodes: Map<String, FlowNodeLive> = emptyMap(),
    val error: String? = null,
)

/** GET /api/sessions/:id/flows/:name/graph */
@Serializable
data class FlowView(
    val name: String = "",
    val path: String = "",
    val graph: WorkflowGraph = WorkflowGraph(),
    val sha: String = "",
    val layout: Map<String, LayoutPos>? = null,
    val lastRun: FlowRunView? = null,
)

/** POST /api/canvas/programs (Canvas's New): the blank program and the folder's session it is read through. */
@Serializable
data class NewCanvasProgram(
    val sessionId: String = "",
    val device: String = "",
    val cwd: String = "",
    val view: FlowView = FlowView(),
)

/**
 * A run waiting in Canvas's queue on the hub (GET /api/canvas/queue): one file
 * runs at a time and the hub starts the next when the last ends. [file] is
 * workflow:<id> or program:<sessionId>:<name>.
 */
@Serializable
data class CanvasQueuedRun(
    val id: String,
    val file: String = "",
    /** workflow or program. */
    val kind: String = "workflow",
    val workflow: String? = null,
    val sessionId: String? = null,
    val flow: String? = null,
    val args: JsonElement? = null,
    val createdAt: Long = 0,
)

/** GET /api/sessions/:id/flows: one program in the session's folder. */
@Serializable
data class FlowSummary(val name: String, val path: String = "")
