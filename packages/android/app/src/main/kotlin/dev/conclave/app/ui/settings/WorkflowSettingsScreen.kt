package dev.conclave.app.ui.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.dismissLimitsMigration
import dev.conclave.client.logic.LimitRow
import dev.conclave.client.logic.WorkflowLimits
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.WorkflowRoutes
import dev.conclave.client.resetWorkflowRoute
import dev.conclave.client.undoLimitsMigration
import dev.conclave.client.workflowRoutes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Settings, Workflows and subagents (web settings/workflows.tsx, #419): Speed
 * (adaptive limits and the live routes), When a model is busy (overflow),
 * Hub load, the runaway guards, Ultra, model calls per turn and the largest
 * upload. The hub refuses a value out of range, so this checks only to keep
 * Save off. Owner only.
 */
@Composable
fun WorkflowSettingsScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val c = Conclave.colors
    var cfg by remember { mutableStateOf<JsonObject?>(null) }
    var routes by remember { mutableStateOf<WorkflowRoutes?>(null) }
    var routesError by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }
    var cfgError by remember { mutableStateOf<String?>(null) }
    var cfgTick by remember { mutableStateOf(0) }
    fun say(t: String) = scope.launch { snackbar.showSnackbar(t) }
    fun setHub(value: JsonElement, vararg keys: String) = scope.launch {
        try {
            hub.api { it.updateConfig(patchAt(value, *keys)) }
            cfg = hub.api { it.config() }.config
        } catch (e: Exception) {
            say("Could not save. ${errorText(e)}")
        }
    }
    LaunchedEffect(cfgTick) {
        cfgError = null
        try {
            cfg = hub.api { it.config() }.config
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (cfg == null) cfgError = errorText(e)
        }
    }
    LaunchedEffect(tick) {
        try {
            routes = hub.api { it.workflowRoutes() }
            routesError = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            routesError = errorText(e)
        }
    }
    // the hub's config changes elsewhere: read it and the routes again
    // routes.updated: the routes and Hub load only, at most once a second
    LaunchedEffect(Unit) {
        hub.events.collect {
            if (it is EngineEvent.ConfigUpdated) cfgTick++
            if (WorkflowLimits.rereadsRoutes(it)) tick++
        }
    }

    Scaffold(topBar = { TopBar("Workflows and subagents", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val k = cfg
            if (k == null) {
                val why = cfgError
                if (why == null) Note(WorkflowLimits.loadNote(null)) else ErrorBanner(WorkflowLimits.loadNote(why), onRetry = { cfgTick++ })
                return@Column
            }
            val r = routes
            r?.migration?.prev?.let { prev ->
                val what = listOfNotNull(prev["concurrency"]?.let { "$it agents at once per run" }, prev["hubMax"]?.let { "$it on the hub" }).joinToString(" and ")
                val now = listOfNotNull(prev["concurrency"]?.let { "no per-run cap" }, prev["hubMax"]?.let { "up to 128 live agents" }).joinToString(" and ")
                Note("Limits are adaptive now. Your old caps of $what were the old maximums, so they were cleared: $now. Undo puts them back.", c.fg)
                Row(Modifier.padding(horizontal = 12.dp)) {
                    TextButton(onClick = { scope.launch { runCatching { hub.api { it.undoLimitsMigration() } }.onFailure { say("Could not save. ${errorText(it)}") }; tick++ } }) { Text("Undo") }
                    TextButton(onClick = { scope.launch { runCatching { hub.api { it.dismissLimitsMigration() } }.onFailure { say("Could not save. ${errorText(it)}") }; tick++ } }) { Text("Keep") }
                }
            }

            val adaptive = k.flag(true, "workflows", "adaptive")
            Group("Speed", first = true)
            Note("Each plan pool or key learns how many requests it takes at once: up while it answers, down on a rate limit. Chats always go first.")
            ToggleRow("Adaptive limits", if (adaptive) "Limits learned per route, with the hub load guard and overflow." else "Fixed limits, as in 0.4.116: your old caps, else 8 per run, 6 per provider, 16 on the hub.", adaptive) { setHub(JsonPrimitive(it), "workflows", "adaptive") }
            if (adaptive) {
                when {
                    routesError != null -> Note("Could not read the routes. $routesError")
                    r != null && r.routes.isEmpty() -> Note("No model requests since the hub started.")
                    else -> r?.routes?.forEach { route ->
                        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(route.label, style = ConclaveType.body, color = c.fg)
                                Text(
                                    "Limit ${route.limit} / ${route.ceiling}, ${route.inFlight} in flight, ${route.queued} waiting, ${WorkflowLimits.routeState(route)}. 429s / overflows, 1 h: ${route.rateLimitsHour} / ${route.overflowsHour}",
                                    style = ConclaveType.meta, color = c.fg3,
                                )
                            }
                            TextButton(onClick = { scope.launch { runCatching { hub.api { it.resetWorkflowRoute(route.key) } }.onFailure { say("Could not reset. ${errorText(it)}") }; tick++ } }) { Text("Reset") }
                        }
                    }
                }
            }

            val overflow = k.path("models", "overflow") as? JsonObject
            val on = (overflow?.get("mode") as? JsonPrimitive)?.content != "off"
            Group("When a model is busy")
            Note("Never applies to a model you named or to Same model for all work.")
            ToggleRow(
                "Run tier agents on another family when one is full or out",
                if (!adaptive) "Off while adaptive limits are off." else "An agent asked for fast, smart or deep starts on the same tier elsewhere, never a lower one, and goes back after the reset.",
                on && adaptive,
            ) { if (adaptive) setHub(JsonPrimitive(if (it) "tier" else "off"), "models", "overflow", "mode") }
            if (on && adaptive) {
                val order = (overflow?.get("order") as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }
                val excluded = (overflow?.get("exclude") as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }.orEmpty().toSet()
                val list = WorkflowLimits.familyOrder(order)
                Note("Family order. Tried top first. Use the arrows. Never use leaves a family out.")
                fun move(from: Int, to: Int) {
                    if (to < 0 || to >= list.size) return
                    setHub(JsonArray(WorkflowLimits.moveFamily(list.map { it.first }, from, to).map(::JsonPrimitive)), "models", "overflow", "order")
                }
                list.forEachIndexed { i, (id, name) ->
                    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("${i + 1}", style = ConclaveType.metaNum, color = c.fg3, modifier = Modifier.width(20.dp))
                        Text(name, style = ConclaveType.body, color = if (id in excluded) c.fg3 else c.fg, textDecoration = if (id in excluded) TextDecoration.LineThrough else null, modifier = Modifier.weight(1f))
                        Checkbox(checked = id in excluded, onCheckedChange = { v -> setHub(JsonArray((if (v) excluded + id else excluded - id).map(::JsonPrimitive)), "models", "overflow", "exclude") })
                        Text("Never use", style = ConclaveType.meta, color = c.fg2)
                        TextButton(onClick = { move(i, i - 1) }, enabled = i > 0) { Text("Up") }
                        TextButton(onClick = { move(i, i + 1) }, enabled = i < list.size - 1) { Text("Down") }
                    }
                }
                ToggleRow("Also use pay-per-token keys", "Off: only plans take overflow. On: an API key may too, within its spend limits.", k.flag(false, "models", "overflow", "metered")) { setHub(JsonPrimitive(it), "models", "overflow", "metered") }
                NumberRow(k, "Wait before switching", "A home route with a shorter expected wait keeps the agent. 0 switches at once.", "models", "overflow", "waitSec") { v, keys -> setHub(v, *keys) }
            }

            Group("Hub load")
            Note("New agents wait while the hub is busy; your own turn never does. Paired computers are never held.")
            r?.host?.let { h ->
                val gb = { b: Long -> "%.1f GB".format(b / 1024.0 / 1024.0 / 1024.0) }
                Note(
                    listOfNotNull(
                        "Load %.1f / ${h.cores} cores".format(h.load1),
                        "Free memory ${gb(h.memAvailable)} of ${gb(h.memTotal)}",
                        "Commands ${h.commands.running} / ${if (h.commands.cap > 0) h.commands.cap else "no cap"}" + if (h.commands.waiting > 0) ", ${h.commands.waiting} waiting" else "",
                        "Live agents ${r.liveAgents} / ${r.hubMax}",
                        if (h.admission.busy) "Busy: ${h.admission.waiting} new agents waiting" else null,
                    ).joinToString(". ") + ".",
                    c.fg2,
                )
            }
            NumberRow(k, "Agent commands at once on this hub", "Commands agents run on the hub itself at the same time; more wait in line. Default cores x 2. 0 turns the line off.", "server", "agentCommands") { v, keys -> setHub(v, *keys) }
            NumberRow(k, "Test runs and builds at once", "Whole test suites and builds agents run on the hub itself at the same time; more wait in line. 0 turns the line off.", "server", "heavyCommands") { v, keys -> setHub(v, *keys) }

            Group("Runaway guards")
            Note("Hard ceilings for a run that goes wrong. Speed comes from the routes above; these only stop runaways. Extra calls wait in a queue and still finish. A Task subagent started from a chat is not held by these caps.")
            WorkflowLimits.ROWS.forEach { row -> GuardRow(k, row) { v -> setHub(v, "workflows", row.key) } }

            Group("Ultra")
            GuardRow(k, WorkflowLimits.ULTRA) { v -> setHub(v, "workflows", WorkflowLimits.ULTRA.key) }

            Group("Model calls per turn")
            Note("A turn that reaches its number wraps up with a final reply and no more tools. An agent's own maxSteps wins over both.")
            NumberRow(k, "In a chat or session", "Model calls in one of your turns.", "limits", "maxSteps") { v, keys -> setHub(v, *keys) }
            NumberRow(k, "In a subagent", "Model calls in one subagent's turn.", "limits", "subagentMaxSteps") { v, keys -> setHub(v, *keys) }

            Group("This hub")
            NumberRow(k, "Largest upload", "One file you attach, in MB. Over about 127 MB takes effect after the hub restarts.", "server", "uploadMaxMb") { v, keys -> setHub(v, *keys) }
        }
    }
}

/** One runaway guard (web LimitRow): Default N or Blank: no cap, Reset when set, Save when changed. */
@Composable
private fun GuardRow(cfg: JsonObject, row: LimitRow, onSave: (JsonElement) -> Unit) {
    val saved = (cfg.path("workflows", row.key) as? JsonPrimitive)?.content?.toIntOrNull()
    val current = saved ?: row.default
    val note = (if (row.default == null) "Blank: no cap" else "Default %,d".format(row.default)) + ". 1 to %,d.".format(row.max)
    LimitField(row.label, "${row.help} $note", current?.toString().orEmpty(), if (row.default == null) "No cap" else null, saved != null, { WorkflowLimits.limitValue(row, it).let { v -> if (v == WorkflowLimits.INVALID) null else Result.success(v) } }, onSave)
}

/** A plain number of the hub's config; blank resets it to the hub's default. The hub range-checks. */
@Composable
private fun NumberRow(cfg: JsonObject, label: String, help: String, vararg keys: String, onSave: (JsonElement, Array<out String>) -> Unit) {
    val saved = (cfg.path(*keys) as? JsonPrimitive)?.content
    LimitField(label, help, saved.orEmpty(), "Default", saved != null, { t -> if (t.isBlank()) Result.success(null) else t.trim().toIntOrNull()?.takeIf { it >= 0 }?.let { Result.success(it) } }, { onSave(it, keys) })
}

/** [parse]: null when the text is not valid; a success holding null resets to the default. */
@Composable
private fun LimitField(label: String, help: String, current: String, placeholder: String?, isSet: Boolean, parse: (String) -> Result<Int?>?, onSave: (JsonElement) -> Unit) {
    val c = Conclave.colors
    var text by remember(current) { mutableStateOf(current) }
    val value = parse(text)
    val dirty = text.trim() != current
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp)) {
        Text(label, style = ConclaveType.body, color = c.fg)
        Text(help, style = ConclaveType.meta, color = c.fg3)
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = text, onValueChange = { text = it }, singleLine = true, isError = value == null, textStyle = CodeStyle,
                placeholder = placeholder?.let { p -> { Text(p) } },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.width(140.dp),
            )
            if (dirty) TextButton(enabled = value != null, onClick = { value?.getOrNull().let { v -> onSave(v?.let { JsonPrimitive(it) } ?: JsonNull) } }) { Text("Save") }
            else if (isSet) TextButton(onClick = { onSave(JsonNull) }) { Text("Reset") }
        }
    }
}
