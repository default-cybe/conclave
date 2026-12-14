@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.addGoalEntry
import dev.conclave.client.createGoal
import dev.conclave.client.deleteGoal
import dev.conclave.client.deleteGoalEntry
import dev.conclave.client.goal
import dev.conclave.client.goals
import dev.conclave.client.logic.GoalWords
import dev.conclave.client.model.Goal
import dev.conclave.client.model.GoalDetail
import dev.conclave.client.updateGoal
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * Goals (web features/goals, iPad GoalsView): active goals by area, each with
 * its next step, due date, subgoals and open tasks; done ones folded below. A
 * goal opens its detail: what done looks like, the progress log (add a note,
 * long press to delete one), subgoals and linked tasks, and Edit, Mark done
 * or Reopen, Delete.
 */
@Composable
fun GoalsScreen(onBack: (() -> Unit)? = null) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var active by remember { mutableStateOf<List<Goal>?>(null) }
    var done by remember { mutableStateOf<List<Goal>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var opened by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    var showDone by remember { mutableStateOf(false) }
    suspend fun load() {
        try {
            active = hub.api { it.goals("active") }.filter { it.parentId == null }
            done = runCatching { hub.api { it.goals("done") } }.getOrDefault(emptyList()).filter { it.parentId == null }
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = errorText(e)
        }
    }
    LaunchedEffect(Unit) { load() }

    Scaffold(topBar = {
        TopBar("Goals", onBack = onBack, actions = {
            TextButton(onClick = { creating = true }) { Text("New", color = Conclave.colors.fg2) }
        })
    }) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = {
            scope.launch {
                refreshing = true
                load()
                refreshing = false
            }
        }, modifier = Modifier.padding(padding).fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize()) {
                active?.let { a -> item { Text("${a.size} active", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) } }
                error?.let { e ->
                    item {
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("Could not load the goals. $e", style = ConclaveType.body, color = c.fault, modifier = Modifier.weight(1f))
                            TextButton(onClick = { scope.launch { load() } }) { Text("Retry") }
                        }
                    }
                }
                val a = active
                if (a == null) {
                    if (error == null) item { Text("Reading the goals", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp)) }
                } else {
                    if (a.isEmpty()) item { Text("No goals yet. Add one, or tell the assistant what you are working toward.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(16.dp)) }
                    GoalWords.byArea(a).forEach { (area, goals) ->
                        item(key = "a:$area") { SectionHeader(GoalWords.area(area)) }
                        items(goals, key = { "g:" + it.id }) { g -> GoalRow(g) { opened = g.id } }
                    }
                    if (done.isNotEmpty()) {
                        item(key = "done-toggle") {
                            TextButton(onClick = { showDone = !showDone }, modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp)) {
                                Text(if (showDone) "Hide done goals" else "Show ${done.size} done")
                            }
                        }
                        if (showDone) {
                            item(key = "done-head") { SectionHeader("Done") }
                            items(done, key = { "d:" + it.id }) { g -> GoalRow(g) { opened = g.id } }
                        }
                    }
                }
                item { Spacer(Modifier.size(32.dp)) }
            }
        }
    }
    opened?.let { id ->
        GoalSheet(id, onDismiss = {
            opened = null
            scope.launch { load() }
        })
    }
    if (creating) {
        GoalForm(null, onDismiss = {
            creating = false
            scope.launch { load() }
        })
    }
}

@Composable
private fun GoalRow(g: Goal, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                g.title,
                style = ConclaveType.rowTitle.copy(textDecoration = if (g.done) TextDecoration.LineThrough else null),
                color = if (g.done) c.fg3 else c.fg,
            )
            val line = GoalWords.line(g)
            if (line.isNotEmpty()) Text(line, style = ConclaveType.meta, color = c.fg3, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(8.dp))
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null, tint = c.fg4, modifier = Modifier.size(18.dp))
    }
}

/** A label and its value, as the iPad's LabeledContent. */
@Composable
private fun Labeled(label: String, value: String) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(label, style = ConclaveType.body, color = c.fg3, modifier = Modifier.width(96.dp))
        Text(value, style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
    }
}

/** One goal: what done looks like, the progress log with Add, subgoals, linked tasks, and Edit, Mark done or Reopen, Delete goal. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun GoalSheet(id: String, onDismiss: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var d by remember { mutableStateOf<GoalDetail?>(null) }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var line by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    suspend fun load() {
        try {
            d = hub.api { it.goal(id) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            line = "Could not load it. ${errorText(e)}"
        }
    }
    fun run(op: suspend () -> Unit) {
        scope.launch {
            busy = true
            try {
                GoalWords.change({ line = it }, { "Could not save. ${errorText(it)}" }, op)
            } finally {
                busy = false
            }
        }
    }
    var subgoal by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(id) { load() }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(d?.goal?.title ?: "Goal", style = ConclaveType.title, color = c.fg, modifier = Modifier.weight(1f))
                TextButton(onClick = { editing = true }, enabled = d != null) { Text("Edit") }
            }
            val g = d
            if (g == null) {
                Text(line ?: "Reading the goal", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(vertical = 12.dp))
            } else {
                if (g.goal.description.isNotEmpty()) Text(g.goal.description, style = ConclaveType.body, color = c.fg, modifier = Modifier.padding(vertical = 6.dp))
                g.goal.nextStep?.ifBlank { null }?.let { Labeled("Next step", it) }
                GoalWords.due(g.goal.targetDate)?.let { Labeled("Target", it) }
                Labeled("Area", GoalWords.area(g.goal.area))
                g.parent?.let { Labeled("Part of", it.title) }
                SectionHeader("Progress", Modifier.padding(horizontal = 0.dp))
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                    OutlinedTextField(note, { note = it }, placeholder = { Text("What happened") }, maxLines = 4, modifier = Modifier.weight(1f))
                    TextButton(onClick = {
                        val t = note.trim()
                        run {
                            hub.api { it.addGoalEntry(id, t) }
                            note = GoalWords.afterAdd(note, t)
                            load()
                        }
                    }, enabled = !busy && note.isNotBlank()) { Text(if (busy) "Adding" else "Add") }
                }
                if (g.entries.isEmpty()) Text("No progress yet.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(vertical = 8.dp))
                g.entries.forEach { e ->
                    var confirm by remember(e.id) { mutableStateOf(false) }
                    Column(
                        Modifier.fillMaxWidth().combinedClickable(onClick = {}, onLongClick = { confirm = true }, onLongClickLabel = "Delete").padding(vertical = 6.dp),
                    ) {
                        Text(e.text, style = ConclaveType.body, color = c.fg)
                        Text(GoalWords.entry(e, g), style = ConclaveType.meta, color = c.fg3)
                    }
                    if (confirm) {
                        ConfirmDialog(title = "Delete this note?", text = e.text, confirmLabel = "Delete", destructive = true, onConfirm = {
                            confirm = false
                            run {
                                hub.api { it.deleteGoalEntry(e.goalId, e.id) }
                                load()
                            }
                        }, onDismiss = { confirm = false })
                    }
                }
                // a top goal's parts (web GoalDetail Subgoals): add one, Complete or Reopen each; goals nest one level
                if (g.parent == null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        SectionHeader("Subgoals", Modifier.padding(horizontal = 0.dp).weight(1f))
                        if (subgoal == null) TextButton(onClick = { subgoal = "" }, enabled = !busy) { Text(if (g.subgoals.isEmpty()) "Add a subgoal" else "Add") }
                    }
                    if (g.subgoals.isEmpty() && subgoal == null) Text("None. Split a big goal into parts you can finish in a week or two.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(vertical = 6.dp))
                    g.subgoals.forEach { s ->
                        Row(Modifier.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(if (s.done) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked, contentDescription = if (s.done) "Done" else null, tint = c.fg3, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(10.dp))
                            Text(s.title, style = ConclaveType.body, color = if (s.done) c.fg3 else c.fg, modifier = Modifier.weight(1f))
                            TextButton(onClick = {
                                run {
                                    hub.api { it.updateGoal(s.id, buildJsonObject { put("status", GoalWords.toggled(s)) }) }
                                    load()
                                }
                            }, enabled = !busy) { Text(GoalWords.subgoalAction(s)) }
                        }
                    }
                    subgoal?.let { t ->
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                            OutlinedTextField(t, { subgoal = it }, placeholder = { Text("A part you can finish in a week or two") }, singleLine = true, enabled = !busy, modifier = Modifier.weight(1f))
                            TextButton(onClick = {
                                val title = t.trim()
                                run {
                                    hub.api { it.createGoal(buildJsonObject { put("title", title); put("parentId", id) }) }
                                    subgoal = null
                                    load()
                                }
                            }, enabled = !busy && t.isNotBlank()) { Text(if (busy) "Adding" else "Add") }
                            TextButton(onClick = { subgoal = null }, enabled = !busy) { Text("Cancel") }
                        }
                    }
                }
                if (g.tasks.isNotEmpty()) {
                    SectionHeader("Tasks", Modifier.padding(horizontal = 0.dp))
                    g.tasks.forEach { t -> Labeled(t.status.label, t.title) }
                }
                Spacer(Modifier.size(12.dp))
                TextButton(onClick = {
                    run {
                        hub.api { it.updateGoal(id, buildJsonObject { put("status", GoalWords.toggled(g.goal)) }) }
                        load()
                    }
                }) { Text(if (g.goal.done) "Reopen" else "Mark done") }
                TextButton(onClick = { deleting = true }) { Text("Delete goal", color = c.fault) }
                line?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
            }
        }
    }
    if (editing) {
        d?.goal?.let { g ->
            GoalForm(g, onDismiss = {
                editing = false
                scope.launch { load() }
            })
        }
    }
    if (deleting) {
        ConfirmDialog(
            title = "Delete this goal?",
            text = "Its progress log and subgoals go too. Linked tasks stay on the board.",
            confirmLabel = "Delete goal",
            destructive = true,
            onConfirm = {
                deleting = false
                run {
                    hub.api { it.deleteGoal(id) }
                    onDismiss()
                }
            },
            onDismiss = { deleting = false },
        )
    }
}

/** New goal, or Edit: title, area, what done looks like, next step, target date. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GoalForm(goal: Goal?, onDismiss: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf(goal?.title.orEmpty()) }
    var area by remember { mutableStateOf(goal?.area ?: "other") }
    var detail by remember { mutableStateOf(goal?.description.orEmpty()) }
    var next by remember { mutableStateOf(goal?.nextStep.orEmpty()) }
    val start = goal?.targetDate?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    var date by remember { mutableStateOf(start) }
    var hasDate by remember { mutableStateOf(start != null) }
    var picking by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    fun save() {
        busy = true
        val n = next.trim()
        val ymd = if (hasDate) (date ?: LocalDate.now()).toString() else null
        val body = buildJsonObject {
            put("title", title.trim())
            put("area", area)
            put("description", detail)
            if (goal == null) {
                if (n.isNotEmpty()) put("nextStep", n)
                if (ymd != null) put("targetDate", ymd)
            } else {
                put("nextStep", if (n.isEmpty()) JsonNull else JsonPrimitive(n))
                put("targetDate", if (ymd == null) JsonNull else JsonPrimitive(ymd))
            }
        }
        scope.launch {
            try {
                if (goal != null) hub.api { it.updateGoal(goal.id, body) } else hub.api { it.createGoal(body) }
                onDismiss()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                err = errorText(e)
            } finally {
                busy = false
            }
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (goal == null) "New goal" else "Edit goal") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(title, { title = it }, label = { Text("Goal") }, placeholder = { Text("In your own words") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Text("Area", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 10.dp))
                FlowRow {
                    GoalWords.AREAS.forEach { (k, v) ->
                        FilterChip(selected = area == k, onClick = { area = k }, label = { Text(v) }, modifier = Modifier.padding(end = 6.dp))
                    }
                }
                OutlinedTextField(detail, { detail = it }, label = { Text("Done looks like") }, placeholder = { Text("What done looks like, and why it matters") }, minLines = 3, maxLines = 8, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                OutlinedTextField(next, { next = it }, label = { Text("Next step") }, placeholder = { Text("The first or next step") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Target date", style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
                    Switch(hasDate, onCheckedChange = {
                        hasDate = it
                        if (it && date == null) date = LocalDate.now()
                    })
                }
                if (hasDate) TextButton(onClick = { picking = true }) { Text(GoalWords.due(date?.toString())?.removePrefix("Due ") ?: "Date") }
                err?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
            }
        },
        confirmButton = { TextButton(onClick = ::save, enabled = !busy && title.isNotBlank()) { Text(if (busy) "Saving" else "Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
    if (picking) {
        val state = rememberDatePickerState(initialSelectedDateMillis = (date ?: LocalDate.now()).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { date = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() }
                    picking = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton(onClick = { picking = false }) { Text("Cancel") } },
        ) { DatePicker(state) }
    }
}
