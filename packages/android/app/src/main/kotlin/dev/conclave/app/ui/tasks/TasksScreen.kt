@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package dev.conclave.app.ui.tasks

import android.content.ClipData
import android.content.ClipboardManager
import android.text.format.DateFormat
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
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
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.toneColor
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.TaskBoard
import dev.conclave.client.model.CreateSessionInput
import dev.conclave.client.model.Session
import dev.conclave.client.model.StartTaskInput
import dev.conclave.client.model.Task
import dev.conclave.client.model.TaskInput
import dev.conclave.client.model.TaskStatus
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

class TasksViewModel(hub: HubRepository) : HubViewModel(hub) {
    val refreshing = MutableStateFlow(false)

    fun refresh() {
        viewModelScope.launch {
            refreshing.value = true
            try {
                hub.tasks.value = hub.api { it.tasks() }
            } catch (e: Exception) {
                say(dev.conclave.app.ui.common.errorText(e))
            } finally {
                refreshing.value = false
            }
        }
    }

    private fun upsert(t: Task) {
        hub.tasks.value = hub.tasks.value.filterNot { it.id == t.id } + t
    }

    private fun upsertSession(s: Session) {
        hub.sessions.value = hub.sessions.value.filterNot { it.id == s.id } + s
    }

    fun setStatus(t: Task, status: TaskStatus) = commit(t, TaskInput(status = status))

    /** Saves a change at once and shows it before the hub answers; a failure puts the task back. */
    fun commit(t: Task, patch: TaskInput) = action {
        upsert(
            t.copy(
                title = patch.title ?: t.title,
                description = patch.description ?: t.description,
                status = patch.status ?: t.status,
                priority = patch.priority ?: t.priority,
                agent = patch.agent ?: t.agent,
                project = patch.project ?: t.project,
                due = patch.due ?: t.due,
                labels = patch.labels ?: t.labels,
                updatedAt = System.currentTimeMillis(),
            ),
        )
        try {
            upsert(hub.api { it.updateTask(t.id, patch) })
        } catch (e: Exception) {
            upsert(t)
            throw e
        }
    }

    fun create(title: String, status: TaskStatus, onCreated: (Task) -> Unit) = action {
        val t = hub.api { it.createTask(TaskInput(title = title, status = status)) }
        upsert(t)
        onCreated(t)
    }

    fun delete(t: Task, onDone: () -> Unit) = action("Deleted ${t.title}.") {
        hub.api { it.deleteTask(t.id) }
        hub.tasks.value = hub.tasks.value.filterNot { it.id == t.id }
        onDone()
    }

    fun start(t: Task, agent: String, model: String?, device: String?, onStarted: (String) -> Unit) = action {
        val s = hub.api { it.startTask(t.id, StartTaskInput(agent = agent, model = model, device = device)) }
        upsertSession(s)
        onStarted(s.id)
    }

    fun review(t: Task, model: String, device: String?, onStarted: (String) -> Unit) = action {
        val s = hub.api {
            it.createSession(
                CreateSessionInput(agent = "reviewer", model = model, device = device, taskId = t.id, title = "Review: ${t.title}", prompt = TaskBoard.reviewPrompt(t)),
            )
        }
        upsertSession(s)
        onStarted(s.id)
    }
}

private val COLUMNS = TaskStatus.entries

@Composable
fun TasksScreen(onOpenChat: (String) -> Unit, onBack: (() -> Unit)? = null) {
    val hub = LocalAppContainer.current.hub
    val vm: TasksViewModel = viewModel { TasksViewModel(hub) }
    val tasks by hub.tasks.collectAsStateWithLifecycle()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val agents by hub.agents.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    LaunchedEffect(Unit) { vm.refresh() }

    var creating by remember { mutableStateOf(false) }
    var openId by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf<TaskStatus?>(null) }
    var area by remember { mutableStateOf("all") }
    var agent by remember { mutableStateOf("") }
    var q by remember { mutableStateOf("") }

    val areaList = remember(tasks) { TaskBoard.areas(tasks) }
    val byTask = remember(sessions) { sessions.filter { it.taskId != null }.groupBy { it.taskId!! } }
    val byStatus = remember(tasks, area, agent, q) {
        val shown = tasks.filter { TaskBoard.inArea(it, area) && (agent.isEmpty() || it.agent == agent) && TaskBoard.matches(it, q) }
        COLUMNS.associateWith { s -> TaskBoard.sorted(shown.filter { it.status == s }, s) }
    }
    val filtered = area != "all" || agent.isNotEmpty() || q.isNotEmpty()
    val shownCount = byStatus.values.sumOf { it.size }

    Scaffold(
        topBar = { TopBar("Tasks", onBack = onBack) },
        floatingActionButton = {
            FloatingActionButton(onClick = { creating = true }) { Icon(Icons.Outlined.Add, contentDescription = "New task") }
        },
        snackbarHost = { ToastHost(snackbar) },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = { vm.refresh() }, modifier = Modifier.padding(padding).fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize()) {
                if (tasks.isEmpty()) {
                    item { EmptyState(Icons.Outlined.TaskAlt, "No tasks", "Add one, or start a session from a task to track its steps.") }
                    return@LazyColumn
                }
                TaskBoard.summary(tasks)?.let { sub ->
                    item { Text(sub, style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
                }
                item {
                    Filters(
                        status = status,
                        onStatus = { status = it },
                        counts = byStatus.mapValues { it.value.size },
                        areas = listOf("all" to "All") + areaList.take(9).map { it.first to it.first },
                        area = area,
                        onArea = { area = it },
                        agents = agents.filter { a -> tasks.any { it.agent == a.name } }.map { it.name },
                        agent = agent,
                        onAgent = { agent = it },
                        q = q,
                        onQ = { q = it },
                    )
                }
                if (filtered && shownCount == 0) {
                    item {
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("No task matches these filters.", style = MaterialTheme.typography.bodyMedium, color = Conclave.colors.fg2)
                            TextButton(onClick = {
                                area = "all"
                                agent = ""
                                q = ""
                            }) { Text("Clear filters") }
                        }
                    }
                } else {
                    COLUMNS.filter { status == null || it == status }.forEach { col ->
                        val all = byStatus[col].orEmpty()
                        // All shows the last five done, as the web's phone list
                        val list = if (col == TaskStatus.DONE && status == null) all.take(5) else all
                        if (status == null && list.isEmpty()) return@forEach
                        item(key = "h:" + col.wire) { SectionHeader(col.label, trailing = { Text(all.size.toString(), style = ConclaveType.metaNum, color = Conclave.colors.fg3) }) }
                        if (list.isEmpty()) {
                            item(key = "e:" + col.wire) {
                                Text(if (filtered) "No match." else TaskBoard.empty(col), style = MaterialTheme.typography.bodyMedium, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
                            }
                        }
                        items(list, key = { it.id }) { t -> TaskRow(t, byTask[t.id].orEmpty(), onClick = { openId = t.id }) }
                    }
                }
                item { Spacer(Modifier.height(88.dp)) }
            }
        }
    }

    if (creating) {
        val into = status ?: TaskStatus.INBOX
        NewTaskDialog(into, onDismiss = { creating = false }, onCreate = { title ->
            vm.create(title, into) { t ->
                creating = false
                openId = t.id
            }
        })
    }

    openId?.let { id ->
        val t = tasks.firstOrNull { it.id == id }
        if (t == null) {
            LaunchedEffect(id) { openId = null }
        } else {
            TaskSheet(
                task = t,
                linked = byTask[t.id].orEmpty().sortedByDescending { it.updatedAt },
                vm = vm,
                onDismiss = { openId = null },
                onOpenChat = { sid ->
                    openId = null
                    onOpenChat(sid)
                },
            )
        }
    }
}

@Composable
private fun Filters(
    status: TaskStatus?,
    onStatus: (TaskStatus?) -> Unit,
    counts: Map<TaskStatus, Int>,
    areas: List<Pair<String, String>>,
    area: String,
    onArea: (String) -> Unit,
    agents: List<String>,
    agent: String,
    onAgent: (String) -> Unit,
    q: String,
    onQ: (String) -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            FilterChip(selected = status == null, onClick = { onStatus(null) }, label = { Text("All") })
            COLUMNS.forEach { s -> FilterChip(selected = status == s, onClick = { onStatus(s) }, label = { Text("${s.label} ${counts[s] ?: 0}") }) }
        }
        if (areas.size > 1) {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                areas.forEach { (v, label) -> FilterChip(selected = area == v, onClick = { onArea(v) }, label = { Text(label) }) }
            }
        }
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Pick("Agent ${agent.ifEmpty { "Anyone" }}", listOf("" to "Anyone") + agents.map { it to it }, onAgent)
            OutlinedTextField(value = q, onValueChange = onQ, placeholder = { Text("Filter") }, singleLine = true, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun TaskRow(t: Task, linked: List<Session>, onClick: () -> Unit) {
    val c = Conclave.colors
    val meta = TaskBoard.meta(t)
    val due = TaskBoard.dueWords(t.due, t.status == TaskStatus.DONE)
    val live = TaskBoard.liveSession(linked)?.let { TaskBoard.sessionState(it) }
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(t.title, style = MaterialTheme.typography.titleSmall, color = if (t.status == TaskStatus.DONE) c.fg2 else c.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (meta.isNotEmpty() || due != null) {
                Row {
                    if (meta.isNotEmpty()) Text(meta.joinToString(", ") + if (due != null) ", " else "", style = ConclaveType.meta, color = c.fg3, maxLines = 1)
                    if (due != null) Text(due.text, style = ConclaveType.meta, color = toneColor(due.tone), maxLines = 1)
                }
            }
        }
        if (live != null) Text(live.first, style = ConclaveType.meta, color = toneColor(live.second), modifier = Modifier.padding(start = 12.dp, top = 2.dp))
    }
}

@Composable
private fun NewTaskDialog(status: TaskStatus, onDismiss: () -> Unit, onCreate: (String) -> Unit) {
    var title by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New task") },
        text = { OutlinedTextField(value = title, onValueChange = { title = it }, placeholder = { Text("What needs doing") }, singleLine = true) },
        confirmButton = { TextButton(onClick = { onCreate(title.trim()) }, enabled = title.isNotBlank()) { Text("Add to ${status.label}") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

private val DUE_FORMAT = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm", Locale.UK)

@Composable
private fun TaskSheet(task: Task, linked: List<Session>, vm: TasksViewModel, onDismiss: () -> Unit, onOpenChat: (String) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val context = LocalContext.current
    val agents by hub.agents.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val models by hub.models.collectAsStateWithLifecycle()
    val c = Conclave.colors
    val zone = ZoneId.systemDefault()
    val pickable = agents.filter { it.subagent != true || it.primary == true }.map { it.name to it.name }

    var title by remember(task.id) { mutableStateOf(task.title) }
    var description by remember(task.id) { mutableStateOf(task.description) }
    var project by remember(task.id) { mutableStateOf(task.project ?: "") }
    var labels by remember(task.id) { mutableStateOf(task.labels.joinToString(", ")) }
    // follow changes from elsewhere (another client)
    LaunchedEffect(task.title) { title = task.title }
    LaunchedEffect(task.description) { description = task.description }
    LaunchedEffect(task.project) { project = task.project ?: "" }
    LaunchedEffect(task.labels) { labels = task.labels.joinToString(", ") }

    val latest by rememberUpdatedState(task)
    // typed text not saved yet; an empty project is left as it is (the hub keeps a missing field)
    fun pending(): TaskInput? {
        val t = latest
        val newTitle = title.trim().takeIf { it.isNotEmpty() && it != t.title }
        val newDesc = description.takeIf { it != t.description }
        val ls = TaskBoard.labels(labels).takeIf { it != t.labels }
        val p = project.trim().takeIf { it.isNotEmpty() && it != t.project }
        if (newTitle == null && newDesc == null && ls == null && p == null) return null
        return TaskInput(title = newTitle, description = newDesc, labels = ls, project = p)
    }
    fun save() {
        pending()?.let { vm.commit(latest, it) }
    }
    // save typed text when the sheet closes
    DisposableEffect(task.id) { onDispose { save() } }

    var menu by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    var pickDate by remember { mutableStateOf(false) }
    var pickTime by remember { mutableStateOf<LocalDate?>(null) }

    // Start a session: the agent, with its own model and device unless picked
    var agent by remember(task.id) { mutableStateOf(task.agent ?: "coder") }
    LaunchedEffect(task.agent) { task.agent?.let { agent = it } }
    var model by remember(task.id) { mutableStateOf<String?>(null) }
    var device by remember(task.id) { mutableStateOf(agents.firstOrNull { it.name == task.agent }?.device) }
    var modelOpen by remember { mutableStateOf(false) }
    var reviewOpen by remember { mutableStateOf(false) }
    val def = agents.firstOrNull { it.name == agent }
    val shownDevice = device ?: def?.device ?: "local"

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Added ${Instant.ofEpochMilli(task.createdAt).atZone(zone).format(DateTimeFormatter.ofPattern("d MMM", Locale.UK))}", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreHoriz, contentDescription = "Task actions") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(text = { Text("Copy link") }, onClick = {
                            menu = false
                            val url = "${hub.currentUrl?.trimEnd('/') ?: ""}/tasks/${task.id}"
                            context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Task link", url))
                        })
                        HorizontalDivider()
                        DropdownMenuItem(text = { Text("Delete task", color = MaterialTheme.colorScheme.error) }, onClick = {
                            menu = false
                            confirm = true
                        })
                    }
                }
            }
            OutlinedTextField(
                value = title,
                onValueChange = { title = it.replace("\n", " ") },
                label = { Text("Title") },
                textStyle = MaterialTheme.typography.titleLarge,
                modifier = Modifier.fillMaxWidth().onFocusChanged {
                    if (!it.isFocused) {
                        if (title.isBlank()) title = task.title else save()
                    }
                },
            )
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                COLUMNS.forEach { s -> FilterChip(selected = task.status == s, onClick = { if (s != task.status) vm.setStatus(task, s) }, label = { Text(s.label) }) }
            }
            OutlinedTextField(
                value = description,
                onValueChange = { description = it },
                placeholder = { Text("Describe the outcome you want. The agent gets this as its first message.") },
                minLines = 4,
                maxLines = 16,
                modifier = Modifier.fillMaxWidth().onFocusChanged { if (!it.isFocused) save() },
            )
            Field("Project") {
                OutlinedTextField(value = project, onValueChange = { project = it }, placeholder = { Text("None") }, singleLine = true, modifier = Modifier.fillMaxWidth().onFocusChanged { if (!it.isFocused) save() })
            }
            Field("Agent") {
                Pick(task.agent ?: "Default", pickable) { if (it != task.agent) vm.commit(task, TaskInput(agent = it)) }
            }
            Field("Priority") {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TaskBoard.PRIORITY.forEach { (v, label) -> FilterChip(selected = task.priority == v, onClick = { if (v != task.priority) vm.commit(task, TaskInput(priority = v)) }, label = { Text(label) }) }
                }
            }
            Field("Due") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { pickDate = true }) {
                        Text(task.due?.takeIf { it > 0 }?.let { Instant.ofEpochMilli(it).atZone(zone).format(DUE_FORMAT) } ?: "None")
                    }
                    TaskBoard.dueWords(task.due, task.status == TaskStatus.DONE)?.let { Text(it.text, style = ConclaveType.meta, color = toneColor(it.tone)) }
                }
            }
            Field("Labels") {
                OutlinedTextField(value = labels, onValueChange = { labels = it }, placeholder = { Text("homelab, uni") }, singleLine = true, modifier = Modifier.fillMaxWidth().onFocusChanged { if (!it.isFocused) save() })
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Sessions", style = ConclaveType.section, color = c.fg, modifier = Modifier.weight(1f))
                if (linked.isNotEmpty()) Text(linked.size.toString(), style = ConclaveType.metaNum, color = c.fg3)
            }
            if (linked.isEmpty()) {
                Text("None yet. Start one below and it shows up here with its state.", style = MaterialTheme.typography.bodyMedium, color = c.fg3)
            } else {
                linked.forEach { s ->
                    Row(Modifier.fillMaxWidth().clickable { onOpenChat(s.id) }.padding(vertical = 8.dp), verticalAlignment = Alignment.Top) {
                        Column(Modifier.weight(1f)) {
                            Text(s.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(listOf(s.agent, Format.modelLabel(s.model)).filter { it.isNotBlank() }.joinToString(", "), style = ConclaveType.meta, color = c.fg3, maxLines = 1)
                        }
                        val state = TaskBoard.sessionState(s)
                        Text(state?.first ?: Format.relative(s.updatedAt), style = ConclaveType.meta, color = state?.let { toneColor(it.second) } ?: c.fg3, modifier = Modifier.padding(start = 12.dp))
                    }
                }
            }

            Text("Start a session", style = ConclaveType.section, color = c.fg)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Pick("Agent $agent", pickable) {
                    agent = it
                    model = null
                    device = null
                }
                TextButton(onClick = { modelOpen = true }) { Text("Model ${Format.modelLabel(model ?: def?.model)}") }
                Pick("On ${devices.firstOrNull { it.id == shownDevice }?.name ?: shownDevice}", devices.map { it.id to it.name }) { device = it }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { vm.start(task, agent, model, device, onOpenChat) }, modifier = Modifier.weight(1f)) { Text("Start session") }
                OutlinedButton(onClick = { reviewOpen = true }) { Text("Review with a model") }
            }
            Spacer(Modifier.height(12.dp))
        }
    }

    if (modelOpen) {
        ModelPickerSheet(title = "Model", groups = models, current = model ?: def?.model, onPick = {
            model = it
            modelOpen = false
        }, onDismiss = { modelOpen = false })
    }
    if (reviewOpen) {
        ModelPickerSheet(title = "Review with", groups = models, current = null, onPick = {
            reviewOpen = false
            vm.review(task, it, device, onOpenChat)
        }, onDismiss = { reviewOpen = false })
    }
    if (confirm) {
        ConfirmDialog(
            title = "Delete task ${task.title}?",
            text = if (linked.isNotEmpty()) "Its sessions stay." else "",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                confirm = false
                vm.delete(task, onDismiss)
            },
            onDismiss = { confirm = false },
        )
    }
    if (pickDate) {
        // the picker counts days as UTC midnights: the day picked is the owner's day
        val start = task.due?.takeIf { it > 0 }?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalDate() } ?: LocalDate.now(zone)
        val state = rememberDatePickerState(initialSelectedDateMillis = start.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { pickDate = false },
            confirmButton = {
                TextButton(onClick = {
                    pickTime = state.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
                    pickDate = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton(onClick = { pickDate = false }) { Text("Cancel") } },
        ) { DatePicker(state = state) }
    }
    pickTime?.let { day ->
        val was = task.due?.takeIf { it > 0 }?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalTime() } ?: LocalTime.of(9, 0)
        val state = rememberTimePickerState(was.hour, was.minute, DateFormat.is24HourFormat(context))
        ConfirmDialog(
            title = "Time",
            text = "",
            confirmLabel = "OK",
            onConfirm = {
                vm.commit(task, TaskInput(due = day.atTime(state.hour, state.minute).atZone(zone).toInstant().toEpochMilli()))
                pickTime = null
            },
            onDismiss = { pickTime = null },
            extra = { TimePicker(state = state) },
        )
    }
}

@Composable
private fun Field(label: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = ConclaveType.meta, color = Conclave.colors.fg3)
        content()
    }
}

@Composable
private fun <T> Pick(shown: String, options: List<Pair<T, String>>, onPick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }) { Text(shown, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (v, label) ->
                DropdownMenuItem(text = { Text(label) }, onClick = {
                    open = false
                    onPick(v)
                })
            }
        }
    }
}
