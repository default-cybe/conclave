@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.routines

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.ParsedSchedule
import dev.conclave.client.logic.Schedules
import dev.conclave.client.model.Routine
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.time.Instant
import java.time.ZoneId

/*
 * The routine editor (web features/routines/RoutineEditor.tsx, same words):
 * What, When, Who and where, After a run, While you are away, Webhook and
 * Delete, with the save line and Cancel / Create routine or Save at the foot.
 * The schedule takes words or cron and shows what the hub understood and the
 * next five runs from previewSchedule.
 */

/** The editor's fields as typed. */
data class RoutineDraft(
    val name: String = "",
    val prompt: String = "",
    val mode: String = "agent",
    val sessionPolicy: String = "new",
    val scheduleText: String = "every weekday at 7:30",
    val timezone: String? = null,
    val enabled: Boolean = true,
    val agent: String = "assistant",
    val model: String? = null,
    val device: String? = null,
    val cwd: String = "",
    val notify: String = "on_error",
    val onApproval: String = "deny",
    val allow: String = "",
    val deny: String = "",
    val precheck: String = "",
    val timeoutText: String = "",
    val costText: String = "",
    val template: String? = null,
) {
    companion object {
        fun of(r: Routine) = RoutineDraft(
            name = r.name, prompt = r.prompt, mode = r.mode.wire, sessionPolicy = r.sessionPolicy,
            scheduleText = Schedules.scheduleText(r.schedule), timezone = r.timezone, enabled = r.enabled,
            agent = r.agent, model = r.model, device = r.device, cwd = r.cwd.orEmpty(), notify = r.notify,
            onApproval = r.onApproval ?: "deny", allow = r.allow.joinToString("\n"), deny = r.deny.joinToString("\n"),
            precheck = r.precheck.orEmpty(), timeoutText = r.timeoutMin?.toString().orEmpty(),
            costText = r.maxCostUsd?.let { if (it % 1 == 0.0) it.toLong().toString() else it.toString() }.orEmpty(),
            template = r.template,
        )
    }

    /** The body for POST or PATCH: cleared limits go as null and a cleared precheck as "", so the hub drops them. */
    fun body(expr: String): JsonObject = buildJsonObject {
        fun rules(t: String) = JsonArray(t.lines().map { it.trim() }.filter { it.isNotEmpty() }.distinct().map { JsonPrimitive(it) })
        put("name", JsonPrimitive(name.trim()))
        put("schedule", JsonPrimitive(expr))
        put("prompt", JsonPrimitive(prompt))
        put("agent", JsonPrimitive(agent))
        put("mode", JsonPrimitive(mode))
        put("enabled", JsonPrimitive(enabled))
        put("sessionPolicy", JsonPrimitive(sessionPolicy))
        put("notify", JsonPrimitive(notify))
        put("onApproval", JsonPrimitive(onApproval))
        put("allow", rules(allow))
        put("deny", rules(deny))
        put("precheck", JsonPrimitive(precheck.trim()))
        // like the web, a cleared model, device, folder or zone is left out
        model?.let { put("model", JsonPrimitive(it)) }
        device?.let { put("device", JsonPrimitive(it)) }
        cwd.takeIf { it.isNotBlank() }?.let { put("cwd", JsonPrimitive(it)) }
        timezone?.let { put("timezone", JsonPrimitive(it)) }
        put("timeoutMin", timeoutText.toIntOrNull()?.takeIf { it > 0 }?.let { JsonPrimitive(it) } ?: JsonNull)
        put("maxCostUsd", costText.toDoubleOrNull()?.takeIf { it > 0 }?.let { JsonPrimitive(it) } ?: JsonNull)
        template?.let { put("template", JsonPrimitive(it)) }
    }
}

private val MODES = listOf("agent" to "Agent", "chat" to "Chat", "jury" to "Jury")
private val MODE_HELP = mapOf("agent" to "Uses tools and works until done.", "chat" to "Answers without tools.", "jury" to "Several models answer and a judge decides.")
private val OTHER_MODES = mapOf("plan" to "Plan", "debate" to "Debate", "loop" to "Loop")
private val NOTIFY = listOf("on_error" to "On failure", "on_attention" to "On problems", "always" to "Always", "never" to "Never")
private val NOTIFY_HELP = mapOf(
    "on_error" to "When a run fails.",
    "on_attention" to "When a run fails, or its reply starts with STATUS: attention or STATUS: problem.",
    "always" to "After every run, with the first lines of the reply.",
    "never" to "Runs stay in the history.",
)
private val SESSION_HELP = mapOf(
    "new" to "Each run starts clean and shows up as its own session.",
    "reuse" to "Every run adds to the same session, so it remembers earlier runs.",
    "home" to "Each run posts its prompt and answer into your Assistant chat. A webhook run still gets its own session.",
)
private val ZONES = listOf("UTC", "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Amsterdam", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney")

/** "Today", "Tomorrow", "Mon 19 Oct" */
private fun dayDate(ts: Long, now: Long = System.currentTimeMillis()): String {
    val start = Schedules.dayStart(now)
    if (ts >= start && ts < start + 86_400_000) return "Today"
    if (ts >= start + 86_400_000 && ts < start + 2 * 86_400_000) return "Tomorrow"
    val d = Instant.ofEpochMilli(ts).atZone(ZoneId.systemDefault())
    return "${d.dayOfWeek.getDisplayName(java.time.format.TextStyle.SHORT, java.util.Locale.UK)} ${d.dayOfMonth} ${d.month.getDisplayName(java.time.format.TextStyle.SHORT, java.util.Locale.UK).take(3)}"
}

/**
 * The editor as a full screen dialog. [routine] null creates one from [initial].
 * [onSave] gets the body and returns the saved routine, or null when it failed.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RoutineEditorDialog(
    routine: Routine?,
    initial: RoutineDraft,
    onSave: suspend (JsonObject) -> Routine?,
    onDelete: (Routine) -> Unit,
    onDismiss: () -> Unit,
    runCount: Int = 0,
) {
    val hub = LocalAppContainer.current.hub
    val agents by hub.agents.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val models by hub.models.collectAsStateWithLifecycle()
    val isNew = routine == null
    var baseline by remember(routine?.id) { mutableStateOf(initial) }
    var d by remember(routine?.id) { mutableStateOf(initial) }
    var tried by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var pickModel by remember { mutableStateOf(false) }
    var askDelete by remember { mutableStateOf(false) }
    var saveNow by remember { mutableStateOf(0) }
    val dirty = d != baseline

    val parsed = remember(d.scheduleText) { Schedules.toSchedule(d.scheduleText) }
    val expr = (parsed as? ParsedSchedule.Expr)?.expr
    var preview by remember { mutableStateOf<Pair<String, dev.conclave.client.model.SchedulePreview>?>(null) }
    LaunchedEffect(expr, d.timezone) {
        if (expr == null) return@LaunchedEffect
        delay(180)
        preview = expr to try {
            hub.api { it.previewSchedule(expr, d.timezone) }
        } catch (e: Exception) {
            dev.conclave.client.model.SchedulePreview(error = e.message ?: "The hub could not read that schedule.")
        }
    }
    val hubError = preview?.takeIf { it.first == expr }?.second?.error
    val scheduleError = when (parsed) {
        null -> "Add a schedule."
        is ParsedSchedule.Error -> parsed.error
        else -> hubError
    }
    val agent = agents.firstOrNull { it.name == d.agent }
    val missing = listOfNotNull("a name".takeIf { d.name.isBlank() }, "a prompt".takeIf { d.prompt.isBlank() })
    val blocked = missing.isNotEmpty() || scheduleError != null

    LaunchedEffect(saveNow) {
        if (saveNow == 0) return@LaunchedEffect
        tried = true
        if (blocked || expr == null || saving) return@LaunchedEffect
        saving = true
        val r = onSave(d.body(expr))
        saving = false
        if (r != null) {
            val next = RoutineDraft.of(r)
            d = next
            baseline = next
            tried = false
            if (isNew) onDismiss()
        }
    }

    val note = when {
        saving -> "Saving"
        tried && blocked -> if (missing.isNotEmpty()) "Add ${missing.joinToString(" and ")} to save." else "Fix the schedule to save."
        dirty -> "Unsaved changes."
        routine != null -> if (routine.enabled && routine.nextRunAt != null) "Saved. Next run ${Schedules.nextWords(routine.nextRunAt, System.currentTimeMillis())}${if (Schedules.otherZone(routine.timezone) != null) " your time" else ""}." else "Saved. Paused, so nothing is scheduled."
        else -> ""
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize(), color = Conclave.colors.bg) {
            Scaffold(
                topBar = { TopBar(if (isNew) "New routine" else routine!!.name, onBack = onDismiss, newChat = false, inbox = false) },
                bottomBar = {
                    Column(Modifier.navigationBarsPadding().imePadding()) {
                        HorizontalDivider(color = Conclave.colors.rule)
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(note, style = ConclaveType.meta, color = if (tried && blocked) Conclave.colors.fault else Conclave.colors.fg3, modifier = Modifier.weight(1f), maxLines = 2)
                            TextButton(onClick = {
                                if (!dirty || isNew) onDismiss() else {
                                    d = baseline
                                    tried = false
                                }
                            }) { Text(if (dirty && !isNew) "Discard changes" else "Cancel") }
                            Button(onClick = { saveNow++ }, enabled = (dirty || isNew) && !saving) { Text(if (saving) "Saving" else if (isNew) "Create routine" else "Save") }
                        }
                    }
                },
            ) { pad ->
                Column(
                    Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Section("What")
                    Field("Name", error = "Give it a name you will recognise in notifications.".takeIf { tried && d.name.isBlank() }) {
                        OutlinedTextField(d.name, { d = d.copy(name = it) }, Modifier.fillMaxWidth(), placeholder = { Text("Server watchdog") }, singleLine = true, isError = tried && d.name.isBlank())
                    }
                    Field("Prompt", "Sent as the first message of every run. Say when it should bother you.", "Write what the routine should do.".takeIf { tried && d.prompt.isBlank() }) {
                        OutlinedTextField(d.prompt, { d = d.copy(prompt = it) }, Modifier.fillMaxWidth(), minLines = 4, maxLines = 14, isError = tried && d.prompt.isBlank(), placeholder = { Text("Check that every container answers on its health URL. Only notify on a failure.") })
                    }
                    Field("Mode", MODE_HELP[d.mode]) {
                        Segmented(d.mode, MODES + listOfNotNull(OTHER_MODES[d.mode]?.let { d.mode to it }), { d = d.copy(mode = it) }, Modifier.fillMaxWidth())
                    }
                    Field("Sessions", SESSION_HELP[d.sessionPolicy]) {
                        val opts = listOf("new" to "New each run", "reuse" to "Keep one session") + if (routine?.watch == null) listOf("home" to "Post into the Assistant chat") else emptyList()
                        Choice(opts, d.sessionPolicy) { d = d.copy(sessionPolicy = it) }
                    }

                    Section("When")
                    Field("Schedule") {
                        OutlinedTextField(d.scheduleText, { d = d.copy(scheduleText = it) }, Modifier.fillMaxWidth(), singleLine = true, isError = scheduleError != null && (tried || d.scheduleText.isNotBlank()))
                        Text("Words or cron. Try", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(top = 6.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Schedules.EXAMPLES.forEach { x ->
                                Text(x, style = ConclaveType.meta, color = Conclave.colors.signal, modifier = Modifier.clickable { d = d.copy(scheduleText = x) }.padding(vertical = 6.dp))
                            }
                        }
                        SchedulePreviewBlock(expr, d.scheduleText, (parsed as? ParsedSchedule.Expr)?.fromWords == true, scheduleError.takeIf { d.scheduleText.isNotBlank() || tried }, preview?.takeIf { it.first == expr }?.second?.next, d.timezone)
                    }
                    Field("Time zone", "Schedules follow this zone, so 07:30 stays 07:30 when you travel.") {
                        val here = ZoneId.systemDefault().id
                        val zones = (listOf(here) + ZONES + listOfNotNull(d.timezone)).distinct()
                        Dropdown(d.timezone ?: "The hub's zone", listOf<Pair<String?, String>>(null to "The hub's zone") + zones.map { it to if (it == here) "$it, this device" else it }) { d = d.copy(timezone = it) }
                    }
                    Field("Active", "Paused routines keep their history and do not run.") {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Switch(d.enabled, { d = d.copy(enabled = it) })
                            Spacer(Modifier.width(10.dp))
                            Text(if (d.enabled) "Active" else "Paused", style = ConclaveType.body)
                        }
                    }

                    Section("Who and where")
                    Field("Agent", agent?.description?.takeIf { it.isNotBlank() }) {
                        Dropdown(d.agent, agents.map { it.name to it.name }) { d = d.copy(agent = it ?: "assistant") }
                    }
                    Field("Model", if (d.model != null) "Overrides the agent's model." else if (agent?.model != null) "Uses ${d.agent}'s model." else "Uses the default model.") {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedButton(onClick = { pickModel = true }, modifier = Modifier.weight(1f)) {
                                Text(d.model?.let { Format.modelLabel(it) } ?: agent?.model?.let { "Agent default, ${Format.modelLabel(it)}" } ?: "Default model", maxLines = 1)
                            }
                            if (d.model != null) TextButton(onClick = { d = d.copy(model = null) }) { Text("Use the agent's") }
                        }
                    }
                    Field("Device", "Where its tools run.") {
                        val agentDefault = agent?.device?.let { id -> "Agent default, ${devices.firstOrNull { it.id == id }?.name ?: id}" } ?: "Agent default"
                        Dropdown(d.device?.let { id -> devices.firstOrNull { it.id == id }?.name ?: id } ?: agentDefault, listOf<Pair<String?, String>>(null to agentDefault) + devices.map { it.id to "${it.name}, ${if (it.online) "online" else "offline"}" }) { d = d.copy(device = it) }
                    }
                    Field("Folder", "The working folder on that device. Empty means home.") {
                        OutlinedTextField(d.cwd, { d = d.copy(cwd = it) }, Modifier.fillMaxWidth(), singleLine = true, placeholder = { Text("~") }, textStyle = ConclaveType.code)
                    }

                    Section("After a run")
                    Field("Notify", "Through the channels in Notifications.") {
                        Choice(NOTIFY, d.notify) { d = d.copy(notify = it) }
                        Text(NOTIFY_HELP[d.notify].orEmpty(), style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(top = 6.dp))
                    }

                    Section("While you are away")
                    Field(
                        "Needs approval",
                        if (d.onApproval == "wait") "A scheduled run waits until you approve or deny the call. Later runs are skipped while it waits." else "A scheduled run refuses the call, lists it on the run and goes on. Run now still asks you.",
                    ) {
                        Segmented(d.onApproval, listOf("deny" to "Refuse and go on", "wait" to "Wait for me"), { d = d.copy(onApproval = it) }, Modifier.fillMaxWidth())
                    }
                    Field("Allowed without asking", "One rule per line, in Claude Code syntax: Bash(git log:*), mcp__basic-memory__edit_note. Only this routine's sessions get them.") {
                        OutlinedTextField(d.allow, { d = d.copy(allow = it) }, Modifier.fillMaxWidth(), minLines = 2, maxLines = 10, textStyle = ConclaveType.code, placeholder = { Text("Bash(zpool status -x)") })
                    }
                    Field("Never allowed", "Refused even when another rule allows them.") {
                        OutlinedTextField(d.deny, { d = d.copy(deny = it) }, Modifier.fillMaxWidth(), minLines = 1, maxLines = 8, textStyle = ConclaveType.code, placeholder = { Text("Bash(zpool scrub:*)") })
                    }
                    Field("Before it runs", "A command run on the device first, 30 seconds at most. When it prints nothing, or the same as last time, the run is skipped without calling the model. Run now skips it.") {
                        OutlinedTextField(d.precheck, { d = d.copy(precheck = it) }, Modifier.fillMaxWidth(), singleLine = true, textStyle = ConclaveType.code, placeholder = { Text("git -C ~/code/conclave log -1 --format=%h") })
                    }
                    Field("Limits", "The run stops when it takes longer or costs more. Empty means no limit.") {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(d.timeoutText, { d = d.copy(timeoutText = it.filter(Char::isDigit)) }, Modifier.weight(1f), singleLine = true, suffix = { Text("min") }, placeholder = { Text("No limit") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                            OutlinedTextField(d.costText, { d = d.copy(costText = it.filter { c -> c.isDigit() || c == '.' }) }, Modifier.weight(1f), singleLine = true, prefix = { Text("$") }, placeholder = { Text("No limit") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
                        }
                    }

                    if (routine != null) {
                        Section("Webhook")
                        Field("Run it from anywhere", "A POST to this address runs the routine now. The request body is added to the prompt.") {
                            val base = (hub.currentUrl ?: "").trimEnd('/')
                            CodeBox("curl -X POST '$base/api/routines/${routine.id}/trigger${routine.webhookSecret?.let { "?secret=$it" } ?: ""}'", wrap = true)
                        }
                        Section("Delete")
                        Field("Delete this routine", "It stops running. The sessions it started stay.") {
                            OutlinedButton(onClick = { askDelete = true }) { Text("Delete routine", color = Conclave.colors.fault) }
                        }
                    }
                    Spacer(Modifier.padding(24.dp))
                }
            }
        }
    }

    if (pickModel) {
        ModelPickerSheet(title = "Model", groups = models, current = d.model, onPick = {
            d = d.copy(model = it.ifBlank { null })
            pickModel = false
        }, onDismiss = { pickModel = false })
    }
    if (askDelete && routine != null) {
        ConfirmDialog(
            title = "Delete routine ${routine.name}?",
            text = if (runCount > 0) "It stops running. Its $runCount past ${if (runCount == 1) "run keeps its" else "runs keep their"} sessions." else "It stops running. The sessions it started stay.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                askDelete = false
                onDelete(routine)
            },
            onDismiss = { askDelete = false },
        )
    }
}

/** What the hub understood, and the next five runs. */
@Composable
private fun SchedulePreviewBlock(expr: String?, typed: String, fromWords: Boolean, error: String?, next: List<Long>?, timezone: String?) {
    val c = Conclave.colors
    if (error != null) {
        Text(error, style = ConclaveType.meta, color = c.fault, modifier = Modifier.padding(top = 6.dp))
        return
    }
    if (expr == null) return
    val words = Schedules.describe(expr)
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (!words.equals(typed.trim(), ignoreCase = true)) Text(words + (timezone?.let { ", $it" } ?: ""), style = ConclaveType.body, color = c.fg)
        if (fromWords && words != expr) Text("Saved as $expr" + if (timezone != null && words.equals(typed.trim(), ignoreCase = true)) ", $timezone" else "", style = ConclaveType.meta, color = c.fg3)
        Text("Next runs", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 6.dp))
        when {
            next == null -> Text("Asking the hub", style = ConclaveType.meta, color = c.fg3)
            next.isEmpty() -> Text("No more runs. A one time schedule in the past never runs.", style = ConclaveType.meta, color = c.fg3)
            else -> next.take(5).forEach { t ->
                Row {
                    Text(dayDate(t), style = ConclaveType.meta, color = c.fg2, modifier = Modifier.width(96.dp))
                    Text(dev.conclave.app.ui.common.clockTime(t), style = ConclaveType.code, color = c.fg, modifier = Modifier.width(56.dp))
                    Text(Schedules.inTime(t, System.currentTimeMillis()), style = ConclaveType.metaNum, color = c.fg3)
                }
            }
        }
        val here = ZoneId.systemDefault().id
        if (timezone != null && timezone != here) Text("Times shown in this device's zone, $here.", style = ConclaveType.meta, color = c.fg3)
    }
}

@Composable
private fun Section(title: String) {
    Text(title, style = ConclaveType.section, color = Conclave.colors.fg, modifier = Modifier.padding(top = 20.dp, bottom = 2.dp))
    HorizontalDivider(color = Conclave.colors.rule)
}

/** One field: the label and a one line help above the control, like the web's phone layout. */
@Composable
private fun Field(label: String, help: String? = null, error: String? = null, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = ConclaveType.rowTitle, color = Conclave.colors.fg)
        if (help != null) Text(help, style = ConclaveType.meta, color = Conclave.colors.fg3)
        Box(Modifier.padding(top = 4.dp)) { Column { content() } }
        if (error != null) Text(error, style = ConclaveType.meta, color = Conclave.colors.fault)
    }
}

/** A segmented choice that wraps on a phone when its words do not fit in one row. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Choice(options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (v, label) ->
            androidx.compose.material3.FilterChip(selected = v == value, onClick = { onChange(v) }, label = { Text(label) })
        }
    }
}

@Composable
private fun <T> Dropdown(shown: String, options: List<Pair<T, String>>, onPick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { open = true }, modifier = Modifier.fillMaxWidth()) { Text(shown, maxLines = 1, modifier = Modifier.weight(1f)) }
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

/** A blank routine, as the web's BLANK_ROUTINE. */
val BLANK_ROUTINE = RoutineDraft(scheduleText = Schedules.scheduleText("30 7 * * 1-5"))
