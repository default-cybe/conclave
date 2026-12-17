@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.routines

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.RemoveCircleOutline
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.EmptyState
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.clockTime
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.motion.CardPanelHost
import dev.conclave.app.ui.motion.PanelCard
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.LocalExtraColors
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.WatchDetail
import dev.conclave.client.WatchSummary
import dev.conclave.client.addRoutineSuggestion
import dev.conclave.client.watch
import dev.conclave.client.watches
import dev.conclave.client.watchesStale
import dev.conclave.client.logic.DayMark
import dev.conclave.client.logic.RoutineDraft
import dev.conclave.client.logic.RoutineSuggest
import dev.conclave.client.logic.Schedules
import dev.conclave.client.model.AddSuggestionResult
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Routine
import dev.conclave.client.model.RoutineInput
import dev.conclave.client.model.RoutineRun
import dev.conclave.client.model.RoutineSuggestion
import dev.conclave.client.model.RoutineSuggestions
import dev.conclave.client.model.RoutineTemplate
import dev.conclave.client.routineSuggestions
import dev.conclave.client.routineTemplates
import dev.conclave.client.saveRoutine
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

class RoutinesViewModel(hub: HubRepository) : HubViewModel(hub) {
    val routines = MutableStateFlow<List<Routine>>(emptyList())
    val runs = MutableStateFlow<Map<String, List<RoutineRun>>>(emptyMap())
    val refreshing = MutableStateFlow(false)
    val loaded = MutableStateFlow(false)
    val templates = MutableStateFlow<List<RoutineTemplate>?>(null)
    val suggestions = MutableStateFlow<RoutineSuggestions?>(null)
    val suggestError = MutableStateFlow<String?>(null)
    /** GET /api/watches by routine id; null until it answers. */
    val watches = MutableStateFlow<Map<String, WatchSummary>?>(null)
    /** The hub answered 404: a hub from before watches. */
    val watchesMissing = MutableStateFlow(false)

    init {
        refresh()
        viewModelScope.launch {
            hub.events.collect { e ->
                if (watchesStale(e, routines.value)) launch { loadWatches() }
                when (e) {
                    is EngineEvent.RoutineUpdated -> upsert(e.routine)
                    is EngineEvent.RoutineDeleted -> routines.update { list -> list.filterNot { it.id == e.routineId } }
                    is EngineEvent.RoutineRunEvent -> putRun(e.run)
                    else -> Unit
                }
            }
        }
    }

    private fun upsert(r: Routine) = routines.update { list -> list.filterNot { it.id == r.id } + r }
    private fun putRun(run: RoutineRun) = runs.update { m -> m + (run.routineId to (listOf(run) + m[run.routineId].orEmpty().filterNot { it.id == run.id })) }

    fun refresh() {
        viewModelScope.launch {
            refreshing.value = true
            try {
                routines.value = hub.api { it.routines() }
                loaded.value = true
                // today's axis and each row's last outcome read the runs
                routines.value.filter { it.id !in runs.value }.forEach { r -> launch { runCatching { hub.api { it.routineRuns(r.id) } }.onSuccess { list -> runs.update { m -> m + (r.id to list) } } } }
                if (routines.value.any { it.watch != null }) launch { loadWatches() }
            } catch (e: Exception) {
                say(errorText(e))
            } finally {
                refreshing.value = false
            }
        }
        loadSuggestions()
    }

    private suspend fun loadWatches() {
        try {
            watches.value = hub.api { it.watches() }.associateBy { it.routineId }
            watchesMissing.value = false
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is ConclaveApiException && e.status == 404) watchesMissing.value = true else say(errorText(e))
        }
    }

    /** One watch's items, for its sheet. */
    suspend fun watch(id: String): WatchDetail = hub.api { it.watch(id) }

    fun loadSuggestions() {
        viewModelScope.launch {
            try {
                suggestions.value = hub.api { it.routineSuggestions() }
                suggestError.value = null
            } catch (e: Exception) {
                suggestError.value = errorText(e)
            }
        }
    }

    fun loadTemplates() {
        if (templates.value != null) return
        viewModelScope.launch { runCatching { hub.api { it.routineTemplates() } }.onSuccess { templates.value = it }.onFailure { say(errorText(it)) } }
    }

    fun loadRuns(id: String) = action {
        val list = hub.api { it.routineRuns(id) }
        runs.update { it + (id to list) }
    }

    /** Create or update from the editor; null when the hub refused it (the toast says why). */
    suspend fun save(id: String?, body: JsonObject): Routine? = try {
        val r = hub.api { it.saveRoutine(id, body) }
        upsert(r)
        if (id == null) say("Created ${r.name}.")
        r
    } catch (e: Exception) {
        say(errorText(e))
        null
    }

    fun setEnabled(r: Routine, enabled: Boolean) = action {
        upsert(r.copy(enabled = enabled))
        try {
            upsert(hub.api { it.updateRoutine(r.id, RoutineInput(enabled = enabled)) })
        } catch (e: Exception) {
            upsert(r)
            throw e
        }
    }

    fun runNow(r: Routine) = action("Started ${r.name}.") { putRun(hub.api { it.runRoutine(r.id) }) }

    fun duplicate(r: Routine, onDone: (Routine) -> Unit) = action {
        val body = RoutineDraft.of(r).copy(name = "${r.name} copy", enabled = false).body(r.schedule)
        val copy = hub.api { it.saveRoutine(null, r.watch?.let { w -> JsonObject(body + ("watch" to w)) } ?: body) }
        upsert(copy)
        onDone(copy)
    }

    fun delete(r: Routine) = action("Deleted ${r.name}.") {
        hub.api { it.deleteRoutine(r.id) }
        routines.update { list -> list.filterNot { it.id == r.id } }
    }

    suspend fun addSuggestion(s: RoutineSuggestion, enabled: Boolean): AddSuggestionResult? = try {
        val res = hub.api { it.addRoutineSuggestion(s.id, enabled) }
        res.routines.forEach(::upsert)
        if (res.agentCreated != null) runCatching { hub.agents.value = hub.api { it.agents() } }
        loadSuggestions()
        res
    } catch (e: Exception) {
        say(errorText(e))
        null
    }
}

/** What the editor shows: a routine to edit, or a new one from a draft. */
private data class Editing(val routine: Routine?, val draft: RoutineDraft)

/** [suggest]: a suggestion id (Discover's routine handoff) whose Add sheet opens once the suggestions load. */
@Composable
fun RoutinesScreen(onBack: () -> Unit, onOpenChat: (String) -> Unit, suggest: String? = null) {
    val hub = LocalAppContainer.current.hub
    val vm: RoutinesViewModel = viewModel { RoutinesViewModel(hub) }
    val routineList by vm.routines.collectAsStateWithLifecycle()
    val runs by vm.runs.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val loaded by vm.loaded.collectAsStateWithLifecycle()
    val suggestions by vm.suggestions.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    val now by rememberNow(30_000)
    var editing by remember { mutableStateOf<Editing?>(null) }
    var templatesOpen by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf<RoutineSuggestion?>(null) }
    var deleting by remember { mutableStateOf<Routine?>(null) }
    var watching by remember { mutableStateOf<Routine?>(null) }
    val watches by vm.watches.collectAsStateWithLifecycle()
    val watchesMissing by vm.watchesMissing.collectAsStateWithLifecycle()
    var suggestShown by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(suggestions) {
        if (suggest == null || suggestShown) return@LaunchedEffect
        suggestions?.suggestions?.firstOrNull { it.id == suggest }?.let { adding = it; suggestShown = true }
    }

    // active first, then the soonest next run, then by name (web RoutineList)
    val routines = remember(routineList) {
        routineList.sortedWith(compareByDescending<Routine> { it.enabled }.thenBy { Schedules.nextRun(it) ?: Long.MAX_VALUE }.thenBy { it.name.lowercase() })
    }
    val today = Schedules.dayStart(now)
    val ranToday = runs.values.flatten().filter { r -> r.startedAt >= today && routines.any { it.id == r.routineId } }
    val failedToday = ranToday.count { it.status == "error" }
    val active = routines.count { it.enabled }
    val paused = routines.size - active
    val useTemplate: (RoutineTemplate) -> Unit = { t ->
        templatesOpen = false
        editing = Editing(null, BLANK_ROUTINE.copy(
            name = t.name, prompt = t.prompt, scheduleText = Schedules.scheduleText(t.schedule), agent = t.agent ?: "assistant",
            mode = t.mode?.wire ?: "agent", notify = t.notify ?: "on_error", sessionPolicy = t.sessionPolicy ?: "new", timezone = t.timezone,
            allow = t.allow.joinToString("\n"), deny = t.deny.joinToString("\n"), precheck = t.precheck.orEmpty(), onApproval = t.onApproval ?: "deny", template = t.id,
        ))
    }

    Scaffold(
        topBar = {
            TopBar("Routines", onBack = onBack, newChat = false) {
                TextButton(onClick = { templatesOpen = true }) { Text("Templates") }
                IconButton(onClick = { editing = Editing(null, BLANK_ROUTINE) }) { Icon(Icons.Outlined.Add, contentDescription = "New routine") }
            }
        },
        snackbarHost = { ToastHost(snackbar) },
    ) { padding ->
        // a routine card grows into its panel (card to panel)
        CardPanelHost(Modifier.padding(padding).fillMaxSize()) {
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = { vm.refresh() }, modifier = Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (loaded && routines.isEmpty()) {
                        item {
                            EmptyState(Icons.Outlined.Schedule, "No routines", "Routines you schedule show up here with their next run.") {
                                Button(onClick = { editing = Editing(null, BLANK_ROUTINE) }) { Text("New routine") }
                            }
                        }
                        item { SuggestedSection(suggestions, vm, devices, routineList, limit = 3, heading = "Suggested for your machines", onAdd = { adding = it }) }
                        item {
                            LaunchedEffect(Unit) { vm.loadTemplates() }
                            SectionHeader("Start from a template")
                            TemplateRows(vm, useTemplate)
                        }
                    } else if (routines.isNotEmpty()) {
                        item(key = "today") {
                            Column {
                                Text(
                                    "$active active" + (if (paused > 0) ", $paused paused" else "") + (if (failedToday > 0) ", $failedToday failed today" else ""),
                                    style = ConclaveType.meta, color = Conclave.colors.fg3,
                                )
                                SectionHeader("Today", trailing = {
                                    Text(
                                        (if (ranToday.isNotEmpty()) "${ranToday.size} ${if (ranToday.size == 1) "run" else "runs"} so far" else "No runs yet today") + (if (failedToday > 0) ", $failedToday failed" else ""),
                                        style = ConclaveType.metaNum, color = if (failedToday > 0) Conclave.colors.fault else Conclave.colors.fg3,
                                    )
                                })
                                DayAxis(Schedules.dayMarks(routines, runs, now), now)
                            }
                        }
                        items(routines, key = { it.id }) { r ->
                            PanelCard(
                                key = r.id,
                                label = r.name,
                                shape = CardShape,
                                panel = { close ->
                                    RoutinePanel(
                                        routine = r,
                                        runs = runs[r.id],
                                        onRun = { vm.runNow(r) },
                                        onEdit = { editing = Editing(r, RoutineDraft.of(r)) },
                                        onLoad = { vm.loadRuns(r.id) },
                                        onOpenChat = onOpenChat,
                                        onClose = close,
                                    )
                                },
                            ) {
                                RoutineCard(
                                    routine = r,
                                    outcome = Schedules.lastOutcome(r, runs[r.id], now),
                                    now = now,
                                    onRun = { vm.runNow(r) },
                                    onToggle = { vm.setEnabled(r, !r.enabled) },
                                    onDuplicate = { vm.duplicate(r) { copy -> editing = Editing(copy, RoutineDraft.of(copy)) } },
                                    onDelete = { deleting = r },
                                )
                            }
                        }
                        val watched = routines.filter { it.watch != null }
                        if (watched.isNotEmpty()) item(key = "watches") { WatchesSection(watched, watches, watchesMissing, onOpen = { watching = it }) }
                        item { SuggestedSection(suggestions, vm, devices, routineList, limit = null, heading = "Suggested", onAdd = { adding = it }) }
                    }
                }
            }
        }
    }

    editing?.let { e ->
        val live = e.routine?.let { r -> routineList.firstOrNull { it.id == r.id } } ?: e.routine
        RoutineEditorDialog(
            routine = live,
            initial = live?.let { RoutineDraft.of(it) } ?: e.draft,
            onSave = { body -> vm.save(live?.id, body) },
            onDelete = { r ->
                vm.delete(r)
                editing = null
            },
            onDismiss = { editing = null },
            runCount = live?.let { runs[it.id]?.size } ?: 0,
        )
    }
    if (templatesOpen) {
        LaunchedEffect(Unit) { vm.loadTemplates() }
        ModalBottomSheet(onDismissRequest = { templatesOpen = false }) {
            Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState())) {
                Text("Templates", style = ConclaveType.title)
                Text("Each one opens in the editor first, so you can change the time, agent and prompt before saving.", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(vertical = 6.dp))
                TemplateRows(vm, useTemplate)
                Spacer(Modifier.height(16.dp))
            }
        }
    }
    adding?.let { s -> AddSuggestionSheet(s, vm, devices, suggestions?.hubRepos == true, routineList, onOpen = { r -> adding = null; editing = Editing(r, RoutineDraft.of(r)) }, onDismiss = { adding = null }) }
    watching?.let { r -> WatchSheet(r, load = { vm.watch(r.id) }, onDismiss = { watching = null }) }
    deleting?.let { r ->
        val n = runs[r.id]?.size ?: 0
        ConfirmDialog(
            title = "Delete routine ${r.name}?",
            text = if (n > 0) "It stops running. Its $n past ${if (n == 1) "run keeps its" else "runs keep their"} sessions." else "It stops running. The sessions it started stay.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                vm.delete(r)
                deleting = null
            },
            onDismiss = { deleting = null },
        )
    }
}

private val CardShape = RoundedCornerShape(16.dp)

/** One routine: name, schedule in words and last outcome, next run or "paused", and the row menu (Run now, Pause or Resume, Duplicate, Delete). */
@Composable
private fun RoutineCard(routine: Routine, outcome: String, now: Long, onRun: () -> Unit, onToggle: () -> Unit, onDuplicate: () -> Unit, onDelete: () -> Unit) {
    val c = Conclave.colors
    var menu by remember { mutableStateOf(false) }
    Surface(shape = CardShape, color = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 14.dp, top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(routine.name, style = ConclaveType.rowTitle, color = if (routine.enabled) c.fg else c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val zone = Schedules.otherZone(routine.timezone)
                Text(
                    Schedules.describe(routine.schedule) + (zone?.let { " $it time" } ?: "") + ", " + outcome,
                    style = ConclaveType.meta,
                    color = if (outcome.startsWith("failed")) c.fault else c.fg3,
                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                if (routine.enabled) Schedules.nextWords(Schedules.nextRun(routine), now) else "paused",
                style = ConclaveType.metaNum, color = if (routine.enabled) c.fg2 else c.fg3,
                modifier = Modifier.padding(start = 8.dp),
            )
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreHoriz, contentDescription = "${routine.name} actions") }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    DropdownMenuItem(text = { Text("Run now") }, onClick = { menu = false; onRun() })
                    DropdownMenuItem(text = { Text(if (routine.enabled) "Pause" else "Resume") }, onClick = { menu = false; onToggle() })
                    DropdownMenuItem(text = { Text("Duplicate") }, onClick = { menu = false; onDuplicate() })
                    HorizontalDivider()
                    DropdownMenuItem(text = { Text("Delete", color = c.fault) }, onClick = { menu = false; onDelete() })
                }
            }
        }
    }
}

/**
 * Today on a 24 hour axis (web components/routines/DayAxis.tsx): ticks every
 * three hours, labels at 00 06 12 18 24, finished runs filled (fault if
 * failed), scheduled runs hollow, interval routines as small dots under the
 * line, and the now line with its time above in signal.
 */
@Composable
private fun DayAxis(marks: List<DayMark>, now: Long) {
    val c = Conclave.colors
    val start = Schedules.dayStart(now)
    fun frac(t: Long) = ((t - start) / 86_400_000f).coerceIn(0f, 1f)
    val runCount = marks.count { it.kind != "tick" }
    val nowText = clockTime(now)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp).semantics { contentDescription = "Routines today: $runCount runs, now $nowText" }) {
        val w = maxWidth
        Column {
            Box(Modifier.fillMaxWidth().height(16.dp)) {
                val x = w * frac(now)
                Text(nowText, style = ConclaveType.micro, color = c.signal, modifier = Modifier.offset(x = (x - 16.dp).coerceIn(0.dp, w - 32.dp)))
            }
            Canvas(Modifier.fillMaxWidth().height(16.dp)) {
                val mid = size.height / 2
                drawLine(c.rule, Offset(0f, mid), Offset(size.width, mid), 1.dp.toPx())
                for (i in 0..8) {
                    val x = size.width * i / 8
                    val h = (if (i % 2 == 1) 3 else 5).dp.toPx()
                    drawLine(c.rule2, Offset(x, mid), Offset(x, mid + h), 1.dp.toPx())
                }
                val r = 3.dp.toPx()
                marks.forEach { m ->
                    val x = size.width * frac(m.at)
                    when (m.kind) {
                        "tick" -> drawRect(c.fg4, Offset(x - 1.dp.toPx(), mid - 5.dp.toPx()), androidx.compose.ui.geometry.Size(2.dp.toPx(), 2.dp.toPx()))
                        "scheduled" -> {
                            drawCircle(c.bg, r, Offset(x, mid))
                            drawCircle(c.fg3, r, Offset(x, mid), style = Stroke(1.dp.toPx()))
                        }
                        else -> drawCircle(if (m.kind == "failed") c.fault else if (m.kind == "running") c.signal else c.fg2, r, Offset(x, mid))
                    }
                }
                val nx = size.width * frac(now)
                drawLine(c.signal, Offset(nx, 0f), Offset(nx, size.height), 1.dp.toPx())
            }
            Box(Modifier.fillMaxWidth().height(14.dp)) {
                listOf(0, 6, 12, 18, 24).forEach { h ->
                    val label = h.toString().padStart(2, '0')
                    val x = when (h) { 0 -> 0.dp; 24 -> w - 14.dp; else -> w * (h / 24f) - 7.dp }
                    Text(label, style = CodeStyle.copy(fontSize = ConclaveType.micro.fontSize), color = c.fg3, modifier = Modifier.offset(x = x))
                }
            }
        }
    }
}

/** The hub's starter routines with Use, which opens the editor prefilled. */
@Composable
private fun TemplateRows(vm: RoutinesViewModel, onUse: (RoutineTemplate) -> Unit) {
    val templates by vm.templates.collectAsStateWithLifecycle()
    val list = templates ?: return Text("Loading", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(vertical = 8.dp))
    Column {
        list.forEach { t ->
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(t.name, style = ConclaveType.rowTitle, color = Conclave.colors.fg)
                    Text(Schedules.describe(t.schedule) + (t.agent?.let { ", $it" } ?: ""), style = ConclaveType.meta, color = Conclave.colors.fg3)
                    Text(t.description, style = ConclaveType.body, color = Conclave.colors.fg2)
                }
                OutlinedButton(onClick = { onUse(t) }, modifier = Modifier.padding(start = 8.dp).semantics { contentDescription = "Use ${t.name}" }) { Text("Use") }
            }
            HorizontalDivider(color = Conclave.colors.rule)
        }
    }
}

/** Suggested routines (web Suggested.tsx): rows by category with Add, or a few starters in the empty state. */
@Composable
private fun SuggestedSection(
    data: RoutineSuggestions?,
    vm: RoutinesViewModel,
    devices: List<dev.conclave.client.model.Device>,
    routines: List<Routine>,
    limit: Int?,
    heading: String,
    onAdd: (RoutineSuggestion) -> Unit,
) {
    val c = Conclave.colors
    val error by vm.suggestError.collectAsStateWithLifecycle()
    var more by remember { mutableStateOf(false) }
    var all by remember { mutableStateOf(false) }
    val list = data?.suggestions
    Column(Modifier.padding(top = 16.dp)) {
        when {
            list == null && error != null -> {
                SectionHeader(heading)
                Text("Could not load the suggestions. $error", style = ConclaveType.body, color = c.fg2)
                TextButton(onClick = { vm.loadSuggestions() }) { Text("Try again") }
            }
            list == null -> {
                SectionHeader(heading)
                Text("Loading", style = ConclaveType.meta, color = c.fg3)
            }
            limit != null && !all -> {
                SectionHeader(heading, trailing = { TextButton(onClick = { all = true }) { Text("All ${list.size} suggestions") } })
                RoutineSuggest.starterPicks(list, limit, devices).forEach { SuggestionRow(it, list, devices, data.hubRepos, routines, onAdd) }
            }
            else -> {
                val shown = if (more) list else list.filter { it.recommended }
                SectionHeader(heading, trailing = { Text(shown.size.toString(), style = ConclaveType.metaNum, color = c.fg3) })
                Text("Ready-made routines for your machines. Add shows what each one may run before anything is saved.", style = ConclaveType.meta, color = c.fg3)
                RoutineSuggest.grouped(shown).forEach { (category, items) ->
                    Text(RoutineSuggest.CATEGORY_WORD[category] ?: category, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 14.dp, bottom = 2.dp))
                    items.forEach { SuggestionRow(it, list, devices, data.hubRepos, routines, onAdd) }
                }
                val others = list.count { !it.recommended }
                if (!more && others > 0) TextButton(onClick = { more = true }) { Text("Show $others more") }
            }
        }
    }
}

@Composable
private fun SuggestionRow(s: RoutineSuggestion, all: List<RoutineSuggestion>, devices: List<dev.conclave.client.model.Device>, hubRepos: Boolean, routines: List<Routine>, onAdd: (RoutineSuggestion) -> Unit) {
    val c = Conclave.colors
    // from the live routine list, so a routine deleted elsewhere frees the row at once
    val added = routines.any { it.suggestion == s.id }
    val waiting = s.waitingOn.isNotEmpty()
    val replacement = s.replacedBy?.let { id -> all.firstOrNull { it.id == id }?.name }
    Row(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(s.name, style = ConclaveType.rowTitle, color = c.fg)
            Text(listOf(RoutineSuggest.whenWords(s.schedule), s.agent ?: "assistant", RoutineSuggest.whereWords(s, devices, hubRepos)).joinToString(", "), style = ConclaveType.meta, color = c.fg3)
            Text(RoutineSuggest.whatWords(s.description), style = ConclaveType.body, color = c.fg2)
            Text("Leaves: ${s.outputs}", style = ConclaveType.meta, color = c.fg3, maxLines = 2, overflow = TextOverflow.Ellipsis)
            RoutineSuggest.missingLine(s)?.let { Text(it, style = ConclaveType.meta, color = c.warn) }
        }
        Column(Modifier.padding(start = 8.dp), horizontalAlignment = Alignment.End) {
            if (added) Text("added", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 8.dp))
            else OutlinedButton(onClick = { onAdd(s) }, enabled = !waiting, modifier = Modifier.semantics { contentDescription = "Add ${s.name}" }) { Text("Add") }
            if (waiting && !added) Text("Needs a hub update", style = ConclaveType.micro, color = c.fg3)
            replacement?.let { Text("Replaced by $it", style = ConclaveType.micro, color = c.fg3) }
        }
    }
    HorizontalDivider(color = c.rule)
}

private val ROLE_HINT = mapOf(
    "hub" to "Made for the hub.",
    "proxmox" to "Made for the Proxmox host.",
    "workstation" to "Made for the machine that holds your code.",
    "laptop" to "Made for your laptop.",
    "each" to "Pick every machine it should check.",
)

/** The Add sheet (web AddSuggestion.tsx): what it does, where, what it may run, Start On or Off, then Add. */
@Composable
private fun AddSuggestionSheet(
    s: RoutineSuggestion,
    vm: RoutinesViewModel,
    devices: List<dev.conclave.client.model.Device>,
    hubRepos: Boolean,
    routines: List<Routine>,
    onOpen: (Routine) -> Unit,
    onDismiss: () -> Unit,
) {
    val c = Conclave.colors
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    var enabled by remember(s.id) { mutableStateOf(s.enabledByDefault) }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf<AddSuggestionResult?>(null) }
    var fullPrompt by remember { mutableStateOf(false) }
    val already = routines.filter { it.suggestion == s.id }
    val blockers = s.missing.filter { !it.optional }.map { RoutineSuggest.shortNeed(it.label) }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(s.name, style = ConclaveType.title)
            Text("${RoutineSuggest.whenWords(s.schedule)}, ${s.agent ?: "assistant"}", style = ConclaveType.meta, color = c.fg3)
            val result = done
            if (result != null) {
                val one = result.routines.singleOrNull()
                Text(
                    if (one != null) (if (one.enabled) one.nextRunAt?.let { "Added. Next run ${Schedules.nextWords(it, System.currentTimeMillis())}." } ?: "Added." else "Added, paused. Turn it on from the routine page when you are ready.")
                    else "Added ${result.routines.size} routines, one per device.",
                    style = ConclaveType.body, color = c.fg,
                )
                result.agentCreated?.let { Text("The $it agent was added to your agents too.", style = ConclaveType.meta, color = c.fg2) }
                Text("${Schedules.describe(one?.schedule ?: s.schedule)}. Change anything later in the routine's settings.", style = ConclaveType.meta, color = c.fg3)
                Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = onDismiss) { Text("Done") }
                    if (one != null) Button(onClick = { onOpen(one) }) { Text("Open") }
                }
                Spacer(Modifier.height(12.dp))
                return@Column
            }
            Text(RoutineSuggest.whatWords(s.description), style = ConclaveType.body, color = c.fg2)
            Text("Leaves: ${s.outputs}", style = ConclaveType.meta, color = c.fg3)
            if (already.isNotEmpty()) Text("You already have it: ${already.take(3).joinToString(", ") { it.name }}. Add makes another one${if (s.deviceRole == "each") ", for example for a machine it does not cover yet" else ""}.", style = ConclaveType.meta, color = c.fg2)
            Block(if (s.deviceRole == "each") "Devices" else "Device") {
                Text(RoutineSuggest.whereWords(s, devices, hubRepos).removePrefix("on ").replaceFirstChar { it.uppercaseChar() }, style = ConclaveType.body, color = c.fg)
                Text(ROLE_HINT[s.deviceRole].orEmpty(), style = ConclaveType.meta, color = c.fg3)
            }
            if (s.allow.isNotEmpty()) Block("Allowed without asking") { s.allow.forEach { Text(it, style = CodeStyle, color = c.fg2) } }
            if (s.deny.isNotEmpty()) Block("Never allowed") { s.deny.forEach { Text(it, style = CodeStyle, color = c.fg2) } }
            s.precheck?.let { Block("Before it runs") { Text(it, style = CodeStyle, color = c.fg2); Text("Skips the model when this prints nothing new.", style = ConclaveType.meta, color = c.fg3) } }
            Block("Prompt") {
                Text(s.prompt, style = ConclaveType.body, color = c.fg2, maxLines = if (fullPrompt) Int.MAX_VALUE else 4, overflow = TextOverflow.Ellipsis)
                TextButton(onClick = { fullPrompt = !fullPrompt }) { Text(if (fullPrompt) "Show less" else "Show all") }
            }
            if (s.missing.isNotEmpty()) Block("Needs") { s.missing.forEach { Text(it.label + if (it.optional) " (optional)" else "", style = ConclaveType.body, color = if (it.optional) c.fg2 else c.warn) } }
            Block("Start") {
                Segmented(enabled, listOf(true to "On", false to "Off"), { enabled = it }, Modifier.fillMaxWidth())
                Text(if (enabled) "It runs at the next scheduled time." else "Saved paused. Turn it on from the routine page.", style = ConclaveType.meta, color = c.fg3)
            }
            if (s.risk.isNotBlank()) Block("Good to know") { Text(s.risk, style = ConclaveType.meta, color = c.fg2) }
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(if (blockers.isNotEmpty()) "Needs ${blockers.joinToString(" and ")}." else "", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                TextButton(onClick = onDismiss) { Text("Cancel") }
                Button(enabled = blockers.isEmpty() && !busy && s.waitingOn.isEmpty(), onClick = {
                    busy = true
                    scope.launch {
                        done = vm.addSuggestion(s, enabled)
                        busy = false
                    }
                }) { Text(if (busy) "Adding" else "Add") }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
private fun Block(title: String, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(title, style = ConclaveType.section, color = Conclave.colors.fg)
        content()
    }
}

/** The routine in full: the whole prompt, Run now, Edit, and its last runs. */
@Composable
private fun RoutinePanel(
    routine: Routine,
    runs: List<RoutineRun>?,
    onRun: () -> Unit,
    onEdit: () -> Unit,
    onLoad: () -> Unit,
    onOpenChat: (String) -> Unit,
    onClose: () -> Unit,
) {
    LaunchedEffect(routine.id) { if (runs == null) onLoad() }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(routine.name, style = MaterialTheme.typography.titleSmall)
        Text(Schedules.describe(routine.schedule) + (routine.timezone?.let { ", $it" } ?: ""), style = CodeStyle, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(routine.prompt, style = MaterialTheme.typography.bodyMedium)
        Row(verticalAlignment = Alignment.CenterVertically) {
            FilledTonalButton(onClick = onRun) {
                Icon(Icons.Outlined.PlayArrow, contentDescription = null)
                Spacer(Modifier.width(6.dp))
                Text("Run now")
            }
            Spacer(Modifier.width(8.dp))
            OutlinedButton(onClick = onEdit) { Text("Edit") }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onClose) { Text("Close") }
        }
        Text("History", style = MaterialTheme.typography.labelLarge)
        when {
            runs == null -> Text("Loading runs", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            runs.isEmpty() -> Text("No runs yet", style = MaterialTheme.typography.bodySmall)
            else -> runs.take(10).forEach { run -> RunRow(run, onOpenChat) }
        }
    }
}

@Composable
private fun RunRow(run: RoutineRun, onOpenChat: (String) -> Unit) {
    val extra = LocalExtraColors.current
    val (icon, tint) = when (run.status) {
        "ok" -> Icons.Outlined.CheckCircle to extra.success
        "error" -> Icons.Outlined.ErrorOutline to MaterialTheme.colorScheme.error
        "skipped" -> Icons.Outlined.RemoveCircleOutline to MaterialTheme.colorScheme.outline
        else -> Icons.Outlined.Schedule to MaterialTheme.colorScheme.primary
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = run.sessionId != null) { run.sessionId?.let(onOpenChat) }
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = run.status, tint = tint, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text("${run.trigger}, ${dev.conclave.client.logic.Format.relative(run.startedAt)}", style = MaterialTheme.typography.bodySmall)
            (run.error ?: run.summary)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
