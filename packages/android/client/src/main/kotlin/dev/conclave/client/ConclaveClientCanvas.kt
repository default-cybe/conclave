package dev.conclave.client

import dev.conclave.client.model.CanvasQueuedRun
import dev.conclave.client.model.FlowBlockSpec
import dev.conclave.client.model.FlowEditResult
import dev.conclave.client.model.FlowRunView
import dev.conclave.client.model.FlowSummary
import dev.conclave.client.model.FlowView
import dev.conclave.client.model.GraphEditResult
import dev.conclave.client.model.LayoutPos
import dev.conclave.client.model.NewCanvasProgram
import dev.conclave.client.model.WorkflowGraphView
import dev.conclave.client.model.WorkflowRun
import dev.conclave.client.model.WorkflowSummary
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Canvas (docs/design/CANVAS-MODE.md): the same calls as flows ... stopFlow,
// workflowGraph and workflowRunGraph in packages/core/src/client/index.ts.

/** The programs (flows/<name>.flow.ts) in a Code session's folder. */
suspend fun ConclaveClient.flows(sessionId: String): List<FlowSummary> =
    get(p("api", "sessions", sessionId, "flows"), ListSerializer(FlowSummary.serializer()))

/**
 * Canvas's New: a blank flows/untitled-N.flow.ts. With no folder the owner's goes to their Canvas
 * folder on the hub; a member gets 400 there and names a device and folder of their own.
 */
suspend fun ConclaveClient.newCanvasProgram(device: String? = null, cwd: String? = null): NewCanvasProgram =
    sendJson(
        "POST", p("api", "canvas", "programs"),
        buildJsonObject {
            if (device != null) put("device", device)
            if (cwd != null) put("cwd", cwd)
        },
        NewCanvasProgram.serializer(),
    )

suspend fun ConclaveClient.flowGraph(sessionId: String, name: String): FlowView =
    get(p("api", "sessions", sessionId, "flows", name, "graph"), FlowView.serializer())

/** The program's current run, or null when none was started since the hub started. */
suspend fun ConclaveClient.flowRun(sessionId: String, name: String): FlowRunView? =
    call("GET", p("api", "sessions", sessionId, "flows", name, "run"), emptyMap(), null, FlowRunView.serializer().nullable)

suspend fun ConclaveClient.runFlow(sessionId: String, name: String): FlowRunView =
    sendJson("POST", p("api", "sessions", sessionId, "flows", name, "run"), null, FlowRunView.serializer())

suspend fun ConclaveClient.stopFlow(sessionId: String, name: String): FlowRunView? =
    call("POST", p("api", "sessions", sessionId, "flows", name, "stop"), emptyMap(), null, FlowRunView.serializer().nullable)

suspend fun ConclaveClient.workflowGraph(id: String): WorkflowGraphView =
    get(p("api", "workflows", id, "graph"), WorkflowGraphView.serializer())

/** The graph of the script a run ran. */
suspend fun ConclaveClient.workflowRunGraph(runId: String): WorkflowGraphView =
    get(p("api", "workflows", "runs", runId, "graph"), WorkflowGraphView.serializer())

/** The caller's queued Canvas runs, oldest first; [file] (Canvas.queueFile) narrows to one file. */
suspend fun ConclaveClient.canvasQueue(file: String? = null): List<CanvasQueuedRun> =
    get(p("api", "canvas", "queue"), ListSerializer(CanvasQueuedRun.serializer()), mapOf("file" to file))

/** Queue a workflow run on the hub; it starts when the workflow's current run ends. */
suspend fun ConclaveClient.queueWorkflowRun(workflow: String, args: JsonElement? = null): CanvasQueuedRun =
    sendJson(
        "POST", p("api", "canvas", "queue"),
        buildJsonObject {
            put("workflow", workflow)
            if (args != null && args !is JsonNull) put("args", args)
        },
        CanvasQueuedRun.serializer(),
    )

/** Queue a program run (flows/<flow>.flow.ts in the session's folder). */
suspend fun ConclaveClient.queueFlowRun(sessionId: String, flow: String): CanvasQueuedRun =
    sendJson(
        "POST", p("api", "canvas", "queue"),
        buildJsonObject {
            put("sessionId", sessionId)
            put("flow", flow)
        },
        CanvasQueuedRun.serializer(),
    )

/** Take a queued run off the queue (204). */
suspend fun ConclaveClient.cancelCanvasRun(id: String) = sendUnit("DELETE", p("api", "canvas", "queue", id))

/** One workflow (GET /api/workflows/:id): its args schema and last run; the script is not read here. */
suspend fun ConclaveClient.workflow(id: String): WorkflowSummary = get(p("api", "workflows", id), WorkflowSummary.serializer())

// ---- editing (web canvas/editor.ts): every op is sent on the sha the canvas shows; 409 means the file moved ----

/** The program block catalog. */
suspend fun ConclaveClient.flowBlocks(): List<FlowBlockSpec> =
    get(p("api", "graph", "nodes"), ListSerializer(FlowBlockSpec.serializer()), mapOf("use" to "program"))

/** One program op ([op] from CanvasEdit: set, connect, disconnect, insert, remove, rename). */
suspend fun ConclaveClient.flowOp(sessionId: String, name: String, op: JsonObject, baseSha: String): FlowEditResult =
    sendJson("POST", p("api", "sessions", sessionId, "flows", name, "graph", "op"), JsonObject(op + ("baseSha" to JsonPrimitive(baseSha))), FlowEditResult.serializer())

/** Undo or redo: put back version [sha], if the file is still [baseSha]. */
suspend fun ConclaveClient.restoreFlow(sessionId: String, name: String, sha: String, baseSha: String): FlowEditResult =
    sendJson("POST", p("api", "sessions", sessionId, "flows", name, "graph", "restore"), restoreBody(sha, baseSha), FlowEditResult.serializer())

suspend fun ConclaveClient.saveFlowLayout(sessionId: String, name: String, nodes: Map<String, LayoutPos>) =
    sendUnit("PUT", p("api", "sessions", sessionId, "flows", name, "graph", "layout"), layoutBody(nodes))

/** The program's new file name; the view of the renamed file. */
suspend fun ConclaveClient.renameFlow(sessionId: String, name: String, to: String): FlowView =
    sendJson("POST", p("api", "sessions", sessionId, "flows", name, "rename"), buildJsonObject { put("to", to) }, FlowView.serializer())

/** An agent node's label, model, agentType or a prompt [part]. */
suspend fun ConclaveClient.editWorkflowGraph(id: String, nodeId: String, field: String, value: String, baseSha: String, part: Int? = null): GraphEditResult =
    sendJson(
        "POST", p("api", "workflows", id, "graph", "edit"),
        buildJsonObject {
            put("nodeId", nodeId)
            put("field", field)
            put("value", value)
            if (part != null) put("part", part)
            put("baseSha", baseSha)
        },
        GraphEditResult.serializer(),
    )

/** A new node (agent, parallel, check, approve, ask): after [after], or before the script's last return. */
suspend fun ConclaveClient.insertWorkflowNode(id: String, kind: String, baseSha: String, after: String? = null): GraphEditResult =
    sendJson(
        "POST", p("api", "workflows", id, "graph", "insert"),
        buildJsonObject {
            put("kind", kind)
            if (after != null) put("after", after)
            put("baseSha", baseSha)
        },
        GraphEditResult.serializer(),
    )

suspend fun ConclaveClient.removeWorkflowNode(id: String, nodeId: String, baseSha: String): GraphEditResult =
    sendJson("POST", p("api", "workflows", id, "graph", "remove"), buildJsonObject { put("nodeId", nodeId); put("baseSha", baseSha) }, GraphEditResult.serializer())

suspend fun ConclaveClient.restoreWorkflowGraph(id: String, sha: String, baseSha: String): GraphEditResult =
    sendJson("POST", p("api", "workflows", id, "graph", "restore"), restoreBody(sha, baseSha), GraphEditResult.serializer())

suspend fun ConclaveClient.saveWorkflowLayout(id: String, nodes: Map<String, LayoutPos>) =
    sendUnit("PUT", p("api", "workflows", id, "graph", "layout"), layoutBody(nodes))

/** A library workflow copied to your own, where it is editable; the copy, with its path. */
suspend fun ConclaveClient.copyWorkflow(id: String): WorkflowSummary = sendJson("POST", p("api", "workflows", id, "copy"), null, WorkflowSummary.serializer())

/** Re-run the calls [seqs] of a run and what depends on them; the rest replay from the journal. */
suspend fun ConclaveClient.rerunWorkflowCalls(runId: String, seqs: List<Int>): WorkflowRun =
    sendJson("POST", p("api", "workflows", "runs", runId, "rerun"), buildJsonObject { put("seqs", JsonArray(seqs.map { JsonPrimitive(it) })) }, WorkflowRun.serializer())

private fun restoreBody(sha: String, baseSha: String) = buildJsonObject {
    put("sha", sha)
    put("baseSha", baseSha)
}

private fun layoutBody(nodes: Map<String, LayoutPos>) = buildJsonObject {
    put("nodes", buildJsonObject { for ((k, v) in nodes) put(k, buildJsonObject { put("x", v.x); put("y", v.y) }) })
}
