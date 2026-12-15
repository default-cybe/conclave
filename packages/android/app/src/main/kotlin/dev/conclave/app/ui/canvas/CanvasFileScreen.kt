@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.canvas

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas as DrawCanvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.OfflineBanner
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.common.toneColor
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.workflows.LaunchDialog
import dev.conclave.client.logic.BlockState
import dev.conclave.client.logic.Canvas
import dev.conclave.client.logic.CanvasBlock
import dev.conclave.client.logic.CanvasEdit
import dev.conclave.client.logic.CanvasFile
import dev.conclave.client.logic.CanvasLayout
import dev.conclave.client.logic.Format
import dev.conclave.client.model.FlowBlockSpec
import dev.conclave.client.model.GraphNode
import dev.conclave.client.model.LayoutPos
import dev.conclave.client.model.Role
import dev.conclave.client.model.visibleText

/**
 * One file on the free canvas, as the web's Canvas page on a phone: the graph
 * full screen (pan and pinch; a tablet drags blocks too, as the web's wide
 * canvas), Nodes, Output and Agent as buttons that open sheets, and a tapped
 * node's inspector in a sheet. A program and your own workflow save each
 * change at once, with Undo and Redo in the top bar.
 */
@Composable
fun CanvasScreen(file: CanvasFile, onBack: () -> Unit, onOpenFile: (CanvasFile) -> Unit = {}, onOpenSession: (String) -> Unit = {}) {
    val hub = LocalAppContainer.current.hub
    val vm: CanvasViewModel = viewModel(key = "canvas:${Canvas.webPath(file)}") { CanvasViewModel(hub, file) }
    val view by vm.view.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val queue by vm.queue.collectAsStateWithLifecycle()
    val askArgs by vm.askArgs.collectAsStateWithLifecycle()
    val presets by vm.presets.collectAsStateWithLifecycle()
    val save by vm.save.collectAsStateWithLifecycle()
    val history by vm.history.collectAsStateWithLifecycle()
    val positions by vm.positions.collectAsStateWithLifecycle()
    val specs by vm.specs.collectAsStateWithLifecycle()
    val agent by vm.agent.collectAsStateWithLifecycle()
    val made by vm.made.collectAsStateWithLifecycle()
    var argsFor by remember { mutableStateOf<Boolean?>(null) }
    var selected by remember { mutableStateOf<String?>(null) }
    var sheet by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var goAsk by remember { mutableIntStateOf(0) }
    var offScreen by remember { mutableStateOf(false) }
    LaunchedEffect(made) { made?.let { selected = it; vm.made.value = null } }
    fun go(queued: Boolean) {
        when {
            askArgs != null -> argsFor = queued
            queued -> vm.queueRun()
            else -> vm.run()
        }
    }
    val connection by hub.connection.collectAsStateWithLifecycle()
    val toasts = rememberToasts()
    MessagesEffect(vm.messages, toasts)
    val context = LocalContext.current
    val c = Conclave.colors
    val v = view
    Scaffold(
        topBar = {
            TopBar(
                v?.title ?: file.title,
                onBack = onBack,
                newChat = false,
                onTitle = if (file is CanvasFile.Program && v?.editable == true) ({ renaming = true }) else null,
                titleAction = "Rename",
                actions = {
                    if (v?.editable == true) {
                        TextButton(onClick = { vm.undo() }, enabled = history.canUndo) { Text("Undo") }
                        TextButton(onClick = { vm.redo() }, enabled = history.canRedo) { Text("Redo") }
                    }
                    if (v != null && v.live) {
                        TextButton(onClick = { vm.stop() }) { Text("Stop", color = c.fault) }
                        if (v.canRun) TextButton(onClick = { go(true) }) { Text("Queue") }
                    } else if (v != null && v.canRun) {
                        TextButton(onClick = { go(false) }, enabled = !busy && !(v.editable && v.graph.nodes.isEmpty())) { Text("Run") }
                    }
                    val base = hub.currentUrl
                    if (base != null) {
                        IconButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(base.trimEnd('/') + Canvas.webPath(file)))) } }) {
                            Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = "Open on web")
                        }
                    }
                },
            )
        },
        snackbarHost = { ToastHost(toasts) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            OfflineBanner(connection)
            when {
                v == null && error != null -> ErrorBanner(error.orEmpty(), onRetry = { vm.load() })
                v == null -> LoadingBox()
                else -> {
                    val now by rememberNow(if (v.live) 1_000 else 60_000)
                    val goTarget = remember(v.graph, v.blocks) { CanvasLayout.goTarget(v.graph.nodes.map { n -> n.id to (v.blocks.firstOrNull { it.id == n.id }?.state ?: BlockState.IDLE) }) }
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(v.meta, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            StateWordText(v.word, v.tone, style = ConclaveType.rowTitle)
                            v.since?.let { Text("  ${Format.elapsed(now - it)}", style = ConclaveType.metaNum, color = c.fg3) }
                            Spacer(Modifier.weight(1f))
                            if (v.editable) Text(CanvasEdit.saveWords(save), style = ConclaveType.meta, color = if (save is CanvasEdit.SaveState.Failed) c.fault else c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (v.library) TextButton(onClick = { vm.duplicateToEdit() }) { Text("Duplicate to edit") }
                            CanvasLayout.goLabel(goTarget?.second, offScreen)?.let { TextButton(onClick = { goAsk++ }) { Text(it) } }
                        }
                        v.graphError?.let { Text(it, style = CodeStyle, color = c.fault) }
                    }
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                        GraphCanvas(v, positions, selected, onSelect = { selected = it }, onMove = if (v.editable) vm::move else null, go = goTarget?.first, goAsk = goAsk, onOffScreen = { offScreen = it })
                        if (v.graph.nodes.isEmpty()) {
                            Text(
                                if (v.editable) "Tap Nodes to add a block" else "This file has no statements the canvas can show yet.",
                                Modifier.align(Alignment.Center).padding(24.dp),
                                style = ConclaveType.body,
                                color = c.fg2,
                            )
                        }
                        Row(Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FloatButton("Nodes") { sheet = "nodes" }
                            FloatButton(if (queue.isEmpty()) "Output" else "Output (${queue.size})") { sheet = "output" }
                            if (v.agent) FloatButton("Agent") { vm.openAgent(); sheet = "agent" }
                        }
                    }
                }
            }
        }
    }
    val node = v?.graph?.nodes?.firstOrNull { it.id == selected }
    if (v != null && node != null && sheet == null) {
        Sheet(onDismiss = { selected = null }) {
            Inspector(
                v, node, specs,
                onAsk = { vm.openAgent(); sheet = "agent" },
                vm = vm,
                onRemoved = { selected = null },
                onOpen = onOpenFile,
            )
        }
    }
    if (v != null && sheet == "nodes") {
        Sheet(onDismiss = { sheet = null }) {
            Text("Nodes", style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            val items = if (v.program) specs.groupBy { it.family }.flatMap { (fam, l) -> listOf<Any>(fam) + l } else CanvasEdit.WORKFLOW_INSERTS.map { FlowBlockSpec(it.first, it.second, it.third) }
            for (i in items) {
                if (i is String) SectionHeader(i)
                // read only (a library workflow or a run): the blocks are listed, not added
                else if (i is FlowBlockSpec) Column(Modifier.fillMaxWidth().clickable(enabled = v.editable) { sheet = null; vm.add(i.block) }.heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 8.dp)) {
                    Text(i.title.ifBlank { i.block }, style = ConclaveType.rowTitle, color = c.fg)
                    if (i.help.isNotBlank()) Text(i.help, style = ConclaveType.meta, color = c.fg3, maxLines = 2)
                }
            }
        }
    }
    if (v != null && sheet == "output") {
        Sheet(onDismiss = { sheet = null }) {
            val now by rememberNow(1_000)
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Run", style = ConclaveType.title, color = c.fg)
                if (v.output.isNotBlank()) CodeBox(v.output, maxLines = 40, wrap = true) else Text("No output yet.", style = ConclaveType.meta, color = c.fg3)
                if (v.logs.isNotEmpty()) {
                    SectionHeader("Logs")
                    for ((t, line) in v.logs) Text(listOf(t, line).filter { it.isNotBlank() }.joinToString("  "), style = CodeStyle, color = c.fg2)
                }
                if (queue.isNotEmpty()) {
                    SectionHeader("Queued")
                    for (q in queue) Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Waiting ${Format.elapsed(now - q.createdAt)}", Modifier.weight(1f), style = ConclaveType.rowTitle, color = c.fg)
                        TextButton(onClick = { vm.cancelQueued(q.id) }) { Text("Cancel") }
                    }
                }
            }
        }
    }
    if (v != null && sheet == "agent") {
        Sheet(onDismiss = { sheet = null }) {
            AgentPanel(agent, node, onSend = { vm.askAgent(it, node) }, onOpen = { id -> sheet = null; onOpenSession(id) })
        }
    }
    if (renaming && file is CanvasFile.Program) {
        var to by remember { mutableStateOf(file.name) }
        AlertDialog(
            onDismissRequest = { renaming = false },
            title = { Text("Rename") },
            text = { OutlinedTextField(to, { to = it }, singleLine = true, label = { Text("Name") }, suffix = { Text(".flow.ts") }) },
            confirmButton = { TextButton(onClick = { renaming = false; vm.renameFile(to, onOpenFile) }) { Text("Rename") } },
            dismissButton = { TextButton(onClick = { renaming = false }) { Text("Cancel") } },
        )
    }
    val w = askArgs
    val queued = argsFor
    if (w != null && queued != null) {
        LaunchDialog(
            workflow = w,
            presets = presets,
            starting = busy,
            onDismiss = { argsFor = null },
            onSavePreset = { name, args -> vm.savePreset(name, args) },
            onRemovePreset = { p -> vm.removePreset(p) },
            onStart = { args, _ ->
                argsFor = null
                if (queued) vm.queueRun(args) else vm.run(args)
            },
            confirm = if (queued) "Queue" else "Start",
        )
    }
}

@Composable
private fun FloatButton(text: String, onClick: () -> Unit) {
    val c = Conclave.colors
    Box(
        Modifier.heightIn(min = 44.dp).border(1.dp, c.rule2, RoundedCornerShape(8.dp)).background(c.bgRaise, RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 11.dp),
    ) { Text(text, style = ConclaveType.button, color = c.fg) }
}

@Composable
private fun Sheet(onDismiss: () -> Unit, content: @Composable () -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = Conclave.colors.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) { content() }
    }
}

/**
 * The free canvas: phase bands, wires and node cards at their layout places
 * (CanvasLayout, the web's placedGraph). Pan and pinch move the view; a tap
 * selects; on a tablet a long-press drag moves a node (saved to the layout).
 */
@Composable
private fun GraphCanvas(
    v: CanvasView,
    saved: Map<String, LayoutPos>,
    selected: String?,
    onSelect: (String?) -> Unit,
    onMove: ((String, LayoutPos) -> Unit)?,
    go: String?,
    goAsk: Int,
    onOffScreen: (Boolean) -> Unit,
) {
    val c = Conclave.colors
    val vertical = LocalConfiguration.current.screenWidthDp < 600
    val layout = remember(v.graph, saved, vertical) { CanvasLayout.placed(v.graph, vertical, saved) }
    val blocks = remember(v.blocks) { v.blocks.associateBy { it.id } }
    var scale by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset(0f, 0f)) }
    var drag by remember { mutableStateOf<Pair<String, Offset>?>(null) }
    val density = LocalDensity.current
    val px = with(density) { 1.dp.toPx() }
    BoxWithConstraints(
        Modifier.fillMaxSize().clipToBounds().background(c.bgSunk)
            .pointerInput(Unit) {
                detectTransformGestures { centroid, p, zoom, _ ->
                    val next = (scale * zoom).coerceIn(0.3f, 2f)
                    pan = (pan - centroid) * (next / scale) + centroid + p
                    scale = next
                }
            }
            .clickable(indication = null, interactionSource = null) { onSelect(null) },
    ) {
        val w = maxWidth.value.toDouble()
        val h = maxHeight.value.toDouble()
        fun show(at: CanvasLayout.View) {
            pan = Offset((at.x * px).toFloat(), (at.y * px).toFloat())
            scale = at.zoom.toFloat()
        }
        // open as the web's canvas: a phone on the running, waiting or failed block with what feeds it above;
        // a tablet readable with the start on screen. A blank file's first block opens the view again
        val empty = v.graph.nodes.isEmpty()
        LaunchedEffect(vertical, w, h, empty) {
            val focus = CanvasLayout.focusNode(v.graph.nodes.map { it.id to (blocks[it.id]?.state ?: BlockState.IDLE) })?.let { layout.pos[it] }
            show(if (vertical) CanvasLayout.focusViewport(focus ?: LayoutPos(0.0, 0.0), layout.bounds, w, h) else CanvasLayout.deskViewport(layout.bounds, focus, w, h))
        }
        // Go to: whether its block is off screen after every pan or zoom; each press pans there and selects it
        val goPos = go?.let { layout.pos[it] }
        val off = goPos != null && !CanvasLayout.onScreen(goPos, CanvasLayout.View(pan.x / px.toDouble(), pan.y / px.toDouble(), scale.toDouble()), w, h)
        LaunchedEffect(off) { onOffScreen(off) }
        LaunchedEffect(goAsk) {
            if (goAsk == 0 || goPos == null || go == null) return@LaunchedEffect
            show(if (vertical) CanvasLayout.focusViewport(goPos, layout.bounds, w, h) else CanvasLayout.centerOn(goPos, w, h, scale.toDouble()))
            onSelect(go)
        }
        Box(Modifier.graphicsLayer { translationX = pan.x; translationY = pan.y; scaleX = scale; scaleY = scale; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0f) }) {
            fun at(id: String): LayoutPos? = layout.pos[id]?.let { p -> drag?.takeIf { it.first == id }?.let { LayoutPos(p.x + it.second.x / px / scale, p.y + it.second.y / px / scale) } ?: p }
            for (b in layout.bands) {
                Box(Modifier.offset { IntOffset((b.x * px).toInt(), (b.y * px).toInt()) }.size(b.w.dp, b.h.dp).border(1.dp, c.rule, RoundedCornerShape(10.dp))) {
                    Text(b.title, Modifier.padding(horizontal = 12.dp, vertical = 10.dp), style = ConclaveType.section, color = c.fg2)
                }
            }
            val box = layout.bounds
            DrawCanvas(Modifier.size((box.x + box.w).dp.coerceAtLeast(1.dp), box.h.dp.coerceAtLeast(1.dp))) {
                for (e in v.graph.edges) {
                    val a = at(e.from) ?: continue
                    val b = at(e.to) ?: continue
                    val from = if (vertical) Offset(((a.x + CanvasLayout.NODE_W / 2) * px).toFloat(), ((a.y + CanvasLayout.NODE_H) * px).toFloat()) else Offset(((a.x + CanvasLayout.NODE_W) * px).toFloat(), ((a.y + CanvasLayout.NODE_H / 2) * px).toFloat())
                    val to = if (vertical) Offset(((b.x + CanvasLayout.NODE_W / 2) * px).toFloat(), (b.y * px).toFloat()) else Offset((b.x * px).toFloat(), ((b.y + CanvasLayout.NODE_H / 2) * px).toFloat())
                    drawLine(c.fg3, from, to, strokeWidth = 1.5f * px, pathEffect = if (blocks[e.from]?.state == BlockState.RUNNING) PathEffect.dashPathEffect(floatArrayOf(6f * px, 4f * px)) else null)
                }
            }
            for (n in v.graph.nodes) {
                val p = at(n.id) ?: continue
                val b = blocks[n.id]
                NodeCard(
                    n, b, n.id == selected,
                    Modifier.offset { IntOffset((p.x * px).toInt(), (p.y * px).toInt()) }
                        .then(
                            if (onMove != null && !vertical) Modifier.pointerInput(n.id) {
                                detectDragGesturesAfterLongPress(
                                    onDrag = { ch, d -> ch.consume(); drag = n.id to ((drag?.second ?: Offset.Zero) + d) },
                                    onDragEnd = { at(n.id)?.let { onMove(n.id, it) }; drag = null },
                                    onDragCancel = { drag = null },
                                )
                            } else Modifier,
                        ),
                    onClick = { onSelect(n.id) },
                )
            }
        }
    }
}

@Composable
private fun NodeCard(n: GraphNode, b: CanvasBlock?, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val c = Conclave.colors
    val state = b?.state ?: BlockState.IDLE
    val now by rememberNow(if (state == BlockState.RUNNING) 1_000 else 60_000)
    Column(
        modifier.size(CanvasLayout.NODE_W.dp, CanvasLayout.NODE_H.dp)
            .border(if (selected) 2.dp else 1.dp, when { selected -> c.signal; state == BlockState.FAILED -> c.fault; state == BlockState.RUNNING -> c.signal; else -> c.rule }, RoundedCornerShape(8.dp))
            .background(c.bgRaise, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(b?.title ?: n.label.ifBlank { n.id }, Modifier.weight(1f), style = ConclaveType.rowTitle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (state != BlockState.IDLE) {
                Spacer(Modifier.width(6.dp))
                Text(state.word + (b?.startedAt?.let { " ${Format.elapsed(now - it)}" } ?: ""), style = ConclaveType.metaNum, color = toneColor(state.tone), maxLines = 1)
            }
        }
        Text(b?.kind ?: n.block ?: n.kind, style = ConclaveType.micro, color = c.fg3, maxLines = 1)
        (b?.error ?: b?.value)?.let { Text(it, style = ConclaveType.meta, color = if (b?.error != null) c.fault else c.fg2, maxLines = 2, overflow = TextOverflow.Ellipsis) }
    }
}

/** A text field that saves when it loses focus or on Done, as the web's inspector fields. A cleared field saves empty unless [required]. */
@Composable
private fun SaveField(label: String, value: String, enabled: Boolean = true, singleLine: Boolean = true, help: String? = null, required: Boolean = false, onSave: (String) -> Unit) {
    var text by remember(value) { mutableStateOf(value) }
    OutlinedTextField(
        text, { text = it },
        Modifier.fillMaxWidth().onFocusChanged { if (!it.isFocused && CanvasEdit.saves(value, text, required)) onSave(text) },
        label = { Text(label) },
        enabled = enabled,
        singleLine = singleLine,
        minLines = if (singleLine) 1 else 3,
        supportingText = help?.let { { Text(it) } },
        keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { if (CanvasEdit.saves(value, text, required)) onSave(text) }),
    )
}

@Composable
private fun Inspector(v: CanvasView, node: GraphNode, specs: List<FlowBlockSpec>, onAsk: () -> Unit, vm: CanvasViewModel, onRemoved: () -> Unit, onOpen: (CanvasFile) -> Unit) {
    val c = Conclave.colors
    val b = v.blocks.firstOrNull { it.id == node.id }
    Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(node.label.ifBlank { node.id }, Modifier.weight(1f), style = ConclaveType.title, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            b?.takeIf { it.state != BlockState.IDLE }?.let { StateWordText(it.state.word, it.state.tone) }
        }
        val spec = node.block?.let { k -> specs.firstOrNull { it.block == k } }
        Text("${spec?.let { "${it.title}: ${it.help}" } ?: (node.block ?: node.kind)}. Lines ${node.span.start} to ${node.span.end}${node.phase?.let { ", in $it" } ?: ""}.", style = ConclaveType.meta, color = c.fg3)
        // a failed node: its error, Re-run (from here, for a workflow) and Ask the agent
        if (b?.state == BlockState.FAILED) {
            Text(b.error ?: "failed", style = CodeStyle, color = c.fault)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // a workflow replays from its journal, a past run's canvas too (the new run opens)
                if (if (v.program) v.canRun else CanvasEdit.canReplay(v.runStatus, v.calls[node.id].orEmpty().map { it.seq })) {
                    OutlinedButton(onClick = { vm.rerun(node.id, onOpen) }, enabled = !v.live) { Text(if (v.program) "Re-run" else "Re-run from here") }
                }
                if (v.agent) OutlinedButton(onClick = onAsk) { Text("Ask the agent") }
            }
        }
        if (v.program) ProgramFields(v, node, spec, vm) else WorkflowFields(v, node, vm)
        v.values[node.id]?.let { SectionHeader("Value, last run"); CodeBox(it, maxLines = 12, wrap = true) }
        for (call in v.calls[node.id].orEmpty()) {
            Text("${call.label ?: "Call ${call.seq}"}: ${call.state.name.lowercase()}", style = ConclaveType.rowTitle, color = c.fg)
            (call.error ?: call.resultPreview)?.let { Text(it, style = CodeStyle, color = if (call.error != null) c.fault else c.fg2, maxLines = 8, overflow = TextOverflow.Ellipsis) }
        }
        SectionHeader(if (v.program) "Code" else "Script")
        CodeBox(node.source, maxLines = 16, wrap = true)
        if (v.editable) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (v.program && CanvasEdit.copyClip(v.graph, listOf(node.id)).isNotEmpty()) OutlinedButton(onClick = { vm.duplicate(node.id) }) { Text("Duplicate") }
            TextButton(onClick = { vm.remove(listOf(node.id)); onRemoved() }) { Text(if (v.program) "Remove block" else "Remove node", color = c.fault) }
        }
    }
}

@Composable
private fun ProgramFields(v: CanvasView, node: GraphNode, spec: FlowBlockSpec?, vm: CanvasViewModel) {
    if (!v.editable) return
    if (CanvasEdit.programRenamable(node)) SaveField("Name", node.declares.first(), help = "What other blocks call its value. Renaming changes it everywhere it is read.", required = true) { vm.rename(node, it) }
    if (node.kind != "block") return
    val earlier = CanvasEdit.wireSources(v.graph, node.id)
    for (inp in spec?.inputs.orEmpty()) {
        val a = node.args?.get(inp.name)
        if (a?.locked != null) {
            SaveField(inp.name, "computed", enabled = false, help = a.locked) {}
            continue
        }
        // a choice or a switch is a setting: a wire of any value into it would not run
        if (node.block != "value" && (inp.widget == "text" || a?.ref != null)) {
            Choice("${inp.name} comes from", a?.ref?.let { "From $it" } ?: "A setting", listOf("A setting") + earlier.map { "From $it" }) { i -> vm.connect(node.id, inp.name, if (i == 0) null else earlier[i - 1]) }
        }
        when {
            a?.ref != null -> Text("wired to ${a.ref}${a.field?.let { ".$it" } ?: ""}", style = CodeStyle, color = Conclave.colors.fg2)
            inp.widget == "combo" -> {
                val opts = inp.options.orEmpty()
                Choice(inp.name, CanvasEdit.text(a?.value ?: inp.default), opts) { i -> vm.setInput(node.id, inp.name, kotlinx.serialization.json.JsonPrimitive(opts[i])) }
            }
            inp.widget == "toggle" -> Row(verticalAlignment = Alignment.CenterVertically) {
                Text(inp.name, Modifier.weight(1f), style = ConclaveType.rowTitle, color = Conclave.colors.fg)
                Switch(CanvasEdit.text(a?.value) == "true", { on -> vm.setInput(node.id, inp.name, kotlinx.serialization.json.JsonPrimitive(on)) })
            }
            else -> SaveField(inp.name, CanvasEdit.text(a?.value), help = inp.help) { vm.setInput(node.id, inp.name, it, inp.widget) }
        }
    }
}

@Composable
private fun WorkflowFields(v: CanvasView, node: GraphNode, vm: CanvasViewModel) {
    if (!v.editable) {
        if (v.readOnly != null || v.library) Text(v.readOnly ?: "Read only.", style = ConclaveType.meta, color = Conclave.colors.fg3)
        return
    }
    if (node.kind != "agent") return Text("Only an agent node has settings to edit here. Edit the rest in the script.", style = ConclaveType.meta, color = Conclave.colors.fg3)
    for ((field, label, help) in listOf(Triple("label", "Label", "The name the run shows for this call."), Triple("model", "Model", "A tier word (fast, smart, deep) or a model name."), Triple("agentType", "Agent", "An installed agent, such as explore or builder."))) {
        val computed = node.opts?.get(field) == null && node.source.contains("$field:")
        // a label, a model and an agent need a word; a prompt part may be cleared
        SaveField(label, CanvasEdit.text(node.opts?.get(field)?.value), enabled = !computed, help = if (computed) "$label is computed in the script; edit it there." else help, required = true) { vm.setting(node.id, field, it) }
    }
    val locked = node.promptLocked
    if (locked != null) Text("Prompt: $locked.", style = ConclaveType.meta, color = Conclave.colors.fg3)
    else node.promptParts.orEmpty().forEachIndexed { i, p ->
        SaveField(if (node.promptParts.orEmpty().size > 1) "Prompt, part ${i + 1}" else "Prompt", CanvasEdit.text(p.value), singleLine = false) { vm.setting(node.id, "prompt", it, i) }
    }
}

@Composable
private fun Choice(label: String, value: String, options: List<String>, onPick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(open, { open = it }) {
        OutlinedTextField(value, {}, Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable), readOnly = true, label = { Text(label) }, trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) })
        ExposedDropdownMenu(open, { open = false }) {
            options.forEachIndexed { i, o -> DropdownMenuItem(text = { Text(o) }, onClick = { open = false; onPick(i) }) }
        }
    }
}

/** Ask the agent: the session's newest messages, the box, Send and Open the session. */
@Composable
private fun AgentPanel(agent: CanvasAgent, node: GraphNode?, onSend: (String) -> Unit, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    var text by remember { mutableStateOf("") }
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Ask the agent", style = ConclaveType.title, color = c.fg)
        if (agent.messages.isEmpty()) Text("Say what to change, such as \u201cadd a step that summarises the results\u201d. The agent edits the file in a Code session there, and the canvas shows the new file when it is done.", style = ConclaveType.meta, color = c.fg3)
        for (m in agent.messages.takeLast(8)) {
            val t = m.content.visibleText().trim()
            if (t.isNotEmpty()) Text(t, style = ConclaveType.body, color = if (m.role == Role.USER) c.fg2 else c.fg, maxLines = 12, overflow = TextOverflow.Ellipsis)
        }
        if (agent.working) Text("Working\u2026 the canvas shows each edit as it lands.", style = ConclaveType.meta, color = c.signal)
        Text("With ${listOfNotNull("the file", node?.label?.ifBlank { node.id }).joinToString(", ")}", style = ConclaveType.meta, color = c.fg3)
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), minLines = 3, placeholder = { Text("Ask the agent to change this file") })
        Row(verticalAlignment = Alignment.CenterVertically) {
            agent.sessionId?.let { id -> TextButton(onClick = { onOpen(id) }) { Text("Open the session") } }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = { onSend(text); text = "" }, enabled = text.isNotBlank()) { Text("Send") }
        }
    }
}
