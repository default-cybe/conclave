package dev.conclave.app.ui.extensions

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.BuiltinHook
import dev.conclave.client.HookEventInfo
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.client.HookGroup
import dev.conclave.client.HookHandler
import dev.conclave.client.HookImportResult
import dev.conclave.client.HookLintIssue
import dev.conclave.client.HookRecipe
import dev.conclave.client.HookRun
import dev.conclave.client.HookTestResult
import dev.conclave.client.HooksOverview
import dev.conclave.client.RecipeInstallResult
import dev.conclave.client.RecipeTestResult
import dev.conclave.client.TrustInfo
import dev.conclave.client.builtinHooks
import dev.conclave.client.fixHook
import dev.conclave.client.hookRecipe
import dev.conclave.client.hookRecipes
import dev.conclave.client.hooksOverview
import dev.conclave.client.importHooks
import dev.conclave.client.installHookRecipe
import dev.conclave.client.logic.ExtFormat
import dev.conclave.client.logic.HookDocs
import dev.conclave.client.logic.HookWords
import dev.conclave.client.logic.RecipeWords
import dev.conclave.client.removeHookRecipe
import dev.conclave.client.saveHooks
import dev.conclave.client.setBuiltinHook
import dev.conclave.client.setTrust
import dev.conclave.client.testHook
import dev.conclave.client.testHookRecipe
import dev.conclave.client.trustOf
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/** Project trust (web shared/TrustBanner.tsx): shown only when the folder has hooks or allow rules waiting on trust. */
@Composable
internal fun TrustBanner(hub: HubRepository, cwd: String?, given: TrustInfo?, onChange: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val loaded = rememberLoad(cwd, given) { given ?: cwd?.let { p -> hub.api { it.trustOf(p) } } }
    var busy by remember { mutableStateOf(false) }
    val t = loaded.value ?: return
    if (cwd == null || t.trusted || (t.hooks == 0 && t.allow == 0 && !t.hunt)) return
    val what = listOfNotNull(t.hooks.takeIf { it > 0 }?.let { ExtFormat.plural(it, "hook") }, t.allow.takeIf { it > 0 }?.let { ExtFormat.plural(it, "allow rule") }).joinToString(" and ")
    HorizontalDivider(color = c.rule2)
    Text(if (t.hunt) "A Security hunt worked in this folder. Its project hooks, Preview and copy back stay off, and checks run without network, until you trust it." else "This folder has $what that stay off until you trust it.", style = ConclaveType.body, color = c.warn, modifier = Modifier.padding(top = 10.dp))
    Text((if (t.hunt) "Delete its Security sessions first, and look at what they changed, .git/config too." else "Trust it only if you know who wrote these files.") + " Trust covers its subfolders too. Deny and ask rules apply either way.", style = ConclaveType.meta, color = c.fg2)
    t.files.forEach { f -> Text(f.removePrefix(cwd.trimEnd('/') + "/"), style = CodeStyle, color = c.fg3) }
    if (t.mcpServers > 0) Text("Its .mcp.json lists ${ExtFormat.plural(t.mcpServers, "server")}. Conclave does not start those yet.", style = ConclaveType.meta, color = c.fg3)
    OutlinedButton(onClick = {
        busy = true
        scope.launch {
            runCatching { hub.api { it.setTrust(cwd, true) } }
            busy = false
            loaded.reload()
            onChange()
        }
    }, enabled = !busy) { Text(if (busy) "Trusting" else "Trust this folder") }
    HorizontalDivider(color = c.rule2)
}

private data class Draft(val scope: String, val event: String, val matcher: String, val handler: HookHandler)

/** Where the test runner starts; [group] set from a handler's Test. */
private data class TestStart(val event: String, val input: String? = null, val matcher: String? = null, val group: HookGroup? = null)

/** Extensions > Hooks (web Hooks.tsx): Events, Recipes and Built in. */
@Composable
internal fun HooksTab(hub: HubRepository, cwd: String?, say: (String) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var view by rememberSaveable { mutableStateOf("events") }
    val ov = rememberLoad(cwd) { hub.api { it.hooksOverview(cwd) } }
    val recipes = rememberLoad(cwd) { hub.api { it.hookRecipes(cwd) } }
    var form by remember { mutableStateOf<Pair<Draft, HookWords.HandlerRef?>?>(null) }
    var test by remember { mutableStateOf<TestStart?>(null) }
    var runs by remember { mutableStateOf<Pair<String, HookHandler?>?>(null) }
    var removing by remember { mutableStateOf<Pair<HookWords.HandlerRef, String>?>(null) }
    var fixing by remember { mutableStateOf<HookLintIssue?>(null) }
    var importing by remember { mutableStateOf<String?>(null) }
    var recipe by remember { mutableStateOf<String?>(null) }
    var filter by rememberSaveable { mutableStateOf("all") }
    val titles = recipes.value.orEmpty().associate { it.id to it.title }

    suspend fun saveScope(s: String, cfg: Map<String, List<JsonObject>>): String? =
        try { hub.api { it.saveHooks(s, cwd, HookWords.toJson(cfg)) }; null } catch (e: Exception) { errorText(e) }

    TrustBanner(hub, cwd, ov.value?.trust) { ov.reload() }
    Segmented(view, listOf("events" to "Events", "recipes" to "Recipes${recipes.value?.let { " ${it.size}" } ?: ""}", "builtin" to "Built in"), { view = it }, Modifier.fillMaxWidth())
    when (view) {
        "recipes" -> RecipesView(hub, recipes, say) { recipe = it }
        "builtin" -> BuiltInView(hub, say)
        else -> {
            val data = ov.value
            if (data == null) {
                ov.error?.let { Failed("hooks", it, ov.reload) } ?: Text("Loading.", style = ConclaveType.meta, color = c.fg3)
                return
            }
            val total = data.events.sumOf { e -> e.groups.sumOf { it.hooks.size } }
            val used = data.events.count { it.groups.isNotEmpty() }
            val off = data.events.sumOf { e -> e.groups.filter { !it.active }.sumOf { it.hooks.size } }
            val added = recipes.value?.count { it.installed.isNotEmpty() }
            Text(
                if (total > 0) "${ExtFormat.plural(total, "handler")} in ${ExtFormat.plural(used, "event")}." + (if (off > 0) " $off ${if (off == 1) "is" else "are"} off until you trust this folder." else "")
                else "No hooks yet. Add a recipe, add a handler, or import the ones you use in Codex or Gemini CLI.",
                style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 8.dp),
            )
            if (added != null) Act(if (added > 0) "${ExtFormat.plural(added, "recipe")} added" else "Browse recipes") { view = "recipes" }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                MoreMenu("Import hooks", listOf("Import from Codex" to { importing = "codex" }, "Import from Gemini CLI" to { importing = "gemini" }))
                OutlinedButton(onClick = { test = TestStart("PreToolUse") }) { Text("Test a hook") }
                Button(onClick = { form = Draft("user", "PreToolUse", "", HookHandler()) to null }) { Text("Add a handler") }
            }
            Segmented(filter, listOf("all" to "All events ${data.events.size}", "used" to "With handlers $used"), { filter = it }, Modifier.fillMaxWidth())
            val lint = data.lint.orEmpty()
            if (lint.isNotEmpty() && filter == "all") {
                Text(
                    "${ExtFormat.plural(lint.size, "problem")} in the hooks that load. Each one is listed under its event${if (lint.any { it.fix != null }) ", with a fix where one is known" else ""}.",
                    style = ConclaveType.meta, color = c.warn,
                )
            }
            val shown = data.events.filter { filter == "all" || it.groups.isNotEmpty() }
            HookDocs.PHASES.forEach { (phase, word) ->
                val list = shown.filter { (HookDocs.DOCS[it.event]?.phase ?: "other") == phase }
                if (list.isEmpty()) return@forEach
                Heading(word, list.size.toString())
                list.forEach { info ->
                    EventSection(info, lint.filter { it.event == info.event }, titles,
                        onAdd = { form = Draft("user", info.event, "", HookHandler()) to null },
                        onEdit = { g, i -> HookWords.refOf(data, g, i)?.let { ref -> form = Draft(ref.scope, ref.event, g.matcher.orEmpty(), g.hooks[i]) to ref } },
                        onRemove = { g, i -> HookWords.refOf(data, g, i)?.let { ref -> removing = ref to HookWords.handlerText(g.hooks[i]) } },
                        onTest = { g -> test = TestStart(info.event, group = g) },
                        onRuns = { h -> runs = info.event to h },
                        onRecipe = { recipe = it; view = "recipes" },
                        onFix = { fixing = it },
                    )
                }
            }
            if (filter == "used" && shown.isEmpty()) Text("No event has a handler yet.", style = ConclaveType.body, color = c.fg2)
            Text(
                "Command hooks run on the hub and get the event as JSON on stdin. Open an event to see what its exit codes and stdout fields do. Hooks from ~/.claude/settings.json load while Claude Code compatibility is on.",
                style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 12.dp),
            )
        }
    }

    val data = ov.value
    form?.let { (draft, from) ->
        if (data != null) HandlerSheet(draft, from != null, cwd, data, onDismiss = { form = null }) { d ->
            val r = HookWords.saveHandler(data, from, d.scope, d.event, d.matcher, d.handler) { s, cfg -> saveScope(s, cfg) }
            // a half-done move changed one file: reload both scopes either way
            if (r.wrote) ov.reload()
            if (r.error == null) say("Saved to ${HookWords.scopeFile(d.scope)}.")
            // half moved: close the form, so a second Save cannot add another copy, and say what is left
            val e = r.error
            if (r.wrote && e != null) { say(e); null } else e
        }
    }
    test?.let { t -> TestSheet(hub, cwd, t, data, onRan = ov.reload) { test = null } }
    runs?.let { (ev, h) ->
        val info = data?.events?.firstOrNull { it.event == ev }
        val list = info?.let { if (h != null) HookWords.runsFor(it.last, h) else it.last }.orEmpty()
        RunsSheet(ev, h, list) { runs = null }
    }
    importing?.let { from -> ImportSheet(hub, from, cwd, onDismiss = { importing = null }) { s, r ->
        if (data == null) return@ImportSheet "Hooks are not loaded yet."
        val err = saveScope(s, HookWords.mergeHooks(HookWords.scopeConfig(data, s), r.hooks))
        if (err == null) { ov.reload(); say("Imported. Saved to ${if (s == "user") "config.json" else ".conclave/settings.json"}.") }
        err
    } }
    recipe?.let { id -> RecipeSheet(hub, id, recipes.value?.firstOrNull { it.id == id }, cwd, say, onChanged = { ov.reload(); recipes.reload() },
        onTry = { ev, input, mv -> recipe = null; view = "events"; test = TestStart(ev, input, mv) }) { recipe = null } }
    removing?.let { (ref, text) ->
        ConfirmDialog(
            title = "Remove this handler?", text = "$text\n\nIt stops running at ${ref.event}. The script file stays where it is.", confirmLabel = "Remove", destructive = true,
            onConfirm = {
                removing = null
                val d = data ?: return@ConfirmDialog
                scope.launch {
                    val err = saveScope(ref.scope, HookWords.removeHandler(HookWords.scopeConfig(d, ref.scope), ref))
                    if (err != null) say("Could not remove it. $err") else ov.reload()
                }
            },
            onDismiss = { removing = null },
        )
    }
    fixing?.let { issue ->
        ConfirmDialog(
            title = "Fix this in ${issue.path?.let { shortPath(it) }.orEmpty()}?",
            text = "${issue.text}\n\nOnly this entry changes, in ${issue.path}." + if (issue.path?.contains("/.claude/") == true) " Claude Code reads this file too." else "",
            confirmLabel = "Fix",
            onConfirm = {
                fixing = null
                scope.launch {
                    try {
                        hub.api { it.fixHook(issue, cwd) }
                        ov.reload()
                        say("Fixed. Saved to ${issue.path?.let { shortPath(it) }}.")
                    } catch (e: Exception) {
                        say("Could not save the fix. ${errorText(e)}")
                    }
                }
            },
            onDismiss = { fixing = null },
        )
    }
}

@Composable
private fun EventSection(
    info: HookEventInfo, lint: List<HookLintIssue>, titles: Map<String, String>,
    onAdd: () -> Unit, onEdit: (HookGroup, Int) -> Unit, onRemove: (HookGroup, Int) -> Unit, onTest: (HookGroup) -> Unit,
    onRuns: (HookHandler?) -> Unit, onRecipe: (String) -> Unit, onFix: (HookLintIssue) -> Unit,
) {
    val c = Conclave.colors
    var open by rememberSaveable(info.event) { mutableStateOf(false) }
    val doc = HookDocs.DOCS[info.event]
    val n = info.groups.sumOf { it.hooks.size }
    Row(Modifier.fillMaxWidth().clickable { open = !open }.padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(info.event, style = CodeStyle, color = c.fg)
            Text(info.gloss.ifEmpty { doc?.`when`.orEmpty() }, style = ConclaveType.meta, color = c.fg2)
            if (!info.fires) Text("Conclave does not fire this event yet.", style = ConclaveType.meta, color = c.fg3)
        }
        Text(if (n > 0) ExtFormat.plural(n, "handler") else "none", style = ConclaveType.meta, color = c.fg3)
    }
    lint.forEach { i ->
        Text(i.text, style = ConclaveType.meta, color = if (i.level == "error") c.fault else c.warn)
        if (i.fix != null && i.path != null) Act("Fix") { onFix(i) }
    }
    if (open && doc != null) {
        Text("Stdin: ${(HookDocs.STDIN_COMMON + doc.stdin).joinToString(", ")}", style = ConclaveType.meta, color = c.fg3)
        Text("Exit 2: ${doc.exit2}", style = ConclaveType.meta, color = c.fg3)
        Text("Other exit codes: ${HookDocs.OTHER_EXIT}", style = ConclaveType.meta, color = c.fg3)
        doc.plainStdout?.let { Text("Plain stdout: $it", style = ConclaveType.meta, color = c.fg3) }
        doc.stdout.forEach { f -> Text("${f.field}: ${f.does}", style = ConclaveType.meta, color = c.fg3) }
    }
    info.groups.forEach { g ->
        Text(
            listOfNotNull(g.matcher?.ifEmpty { null } ?: "any", HookDocs.sourceWords(g), if (g.active) null else "off until trusted").joinToString(", "),
            style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 4.dp),
        )
        g.hooks.forEachIndexed { i, h ->
            val last = HookWords.runsFor(info.last, h).firstOrNull()
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(HookWords.withPluginRoot(HookWords.handlerText(h), h.pluginRoot), style = CodeStyle, color = if (g.active) c.fg else c.fg3, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Text(
                        listOfNotNull(
                            h.timeout?.let { "timeout ${it.toString().removeSuffix(".0")}s" } ?: HookWords.defaultTimeoutWords(info.event),
                            if (h.async == true) "async" else null,
                            HookWords.recipeOf(h)?.let { "from recipe ${titles[it] ?: it}" },
                        ).joinToString(", "),
                        style = ConclaveType.meta, color = c.fg3,
                    )
                    if (HookWords.networkWithoutTimeout(h)) Text("Calls the network with no timeout set.", style = ConclaveType.meta, color = c.warn)
                    last?.let { r ->
                        Row(Modifier.clickable { onRuns(h) }) {
                            Text("last run ", style = ConclaveType.meta, color = c.fg3)
                            StateWordText(HookWords.resultWord(r.result), HookWords.resultTone(r.result))
                            Text(", ${ExtFormat.duration(r.durationMs)}", style = ConclaveType.meta, color = c.fg3)
                        }
                    }
                }
                MoreMenu("Handler actions", buildList {
                    add("Test this group" to if (g.active) ({ onTest(g) }) else null)
                    add("Last runs" to { onRuns(h) })
                    HookWords.recipeOf(h)?.let { id -> add("Open recipe" to { onRecipe(id) }) }
                    add("Edit" to if (g.editable) ({ onEdit(g, i) }) else null)
                    add("Remove" to if (g.editable) ({ onRemove(g, i) }) else null)
                })
            }
        }
    }
    Row {
        Act("Add a handler", onClick = onAdd)
        if (info.last.isNotEmpty()) Act("Last runs ${info.last.size}") { onRuns(null) }
    }
    HorizontalDivider(color = c.rule2)
}

/** Add or edit one handler at user or project scope (web hooks/HandlerForm.tsx). */
@Composable
private fun HandlerSheet(initial: Draft, editing: Boolean, cwd: String?, data: HooksOverview, onDismiss: () -> Unit, onSave: suspend (Draft) -> String?) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var s by remember { mutableStateOf(initial.scope) }
    var event by remember { mutableStateOf(initial.event) }
    var matcher by remember { mutableStateOf(initial.matcher) }
    var type by remember { mutableStateOf(initial.handler.type.takeIf { it == "prompt" || it == "mcp_tool" } ?: "command") }
    var text by remember { mutableStateOf(HookWords.handlerText(initial.handler)) }
    var timeout by remember { mutableStateOf(initial.handler.timeout?.toString()?.removeSuffix(".0").orEmpty()) }
    var async by remember { mutableStateOf(initial.handler.async == true) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val t = timeout.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull()
    val badTimeout = timeout.isNotBlank() && (t == null || t <= 0)
    ExtSheet(if (editing) "Edit handler" else "Add a handler", if (s == "user") "Saved in ~/.conclave/config.json." else "Saved in .conclave/settings.json of this project.", onDismiss) {
        Text("Scope", style = ConclaveType.meta, color = c.fg2)
        Segmented(s, listOf("user" to "User", "project" to "This project"), { if (it == "user" || cwd != null) s = it }, Modifier.fillMaxWidth())
        Text("Event", style = ConclaveType.meta, color = c.fg2)
        @OptIn(ExperimentalLayoutApi::class)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            data.events.forEach { e -> if (e.event == event) Button(onClick = {}) { Text(e.event) } else OutlinedButton(onClick = { event = e.event }) { Text(e.event) } }
        }
        HookDocs.DOCS[event]?.let { Text(it.`when`, style = ConclaveType.meta, color = c.fg3) }
        if (HookWords.matcherField(event) != null) {
            OutlinedTextField(matcher, { matcher = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(), label = { Text("Matcher") },
                supportingText = { Text("A regex on ${HookWords.matcherField(event)}. Empty matches every call.") })
        }
        if (type == "mcp_tool") {
            // the phone edits an MCP tool handler's timeout, scope, event and matcher; server, tool and input stay as saved
            Text("Calls the MCP tool ${initial.handler.tool ?: "?"} on ${initial.handler.server ?: "?"}. Its server, tool and input stay as they are.", style = ConclaveType.body, color = c.fg2)
        } else {
            Segmented(type, listOf("command" to "Command", "prompt" to "Prompt"), { type = it }, Modifier.fillMaxWidth())
            OutlinedTextField(text, { text = it }, textStyle = CodeStyle, minLines = 2, modifier = Modifier.fillMaxWidth(), label = { Text(if (type == "command") "Command" else "Prompt") })
            if (type == "command" && !initial.handler.args.isNullOrEmpty()) Text("Arguments kept: ${initial.handler.args.orEmpty().joinToString(" ")}", style = CodeStyle, color = c.fg3)
        }
        OutlinedTextField(timeout, { timeout = it }, singleLine = true, modifier = Modifier.fillMaxWidth(), label = { Text("Timeout in seconds") }, isError = badTimeout,
            supportingText = { Text(HookWords.defaultTimeoutWords(event)) })
        if (type == "command") Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Run in the background", style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
            Switch(checked = async, onCheckedChange = { async = it })
        }
        error?.let { Text("Failed. $it", style = ConclaveType.body, color = c.fault) }
        Button(onClick = {
            busy = true
            scope.launch {
                error = onSave(Draft(s, event, matcher, HookWords.edited(initial.handler, type, text, t, async)))
                busy = false
                if (error == null) onDismiss()
            }
        }, enabled = (type == "mcp_tool" || text.isNotBlank()) && !badTimeout && !busy && (s == "user" || cwd != null)) { Text(if (busy) "Saving" else "Save") }
    }
}

/** Fire one event at the real hub and show what each handler did (web hooks/TestRunner.tsx). */
@Composable
private fun TestSheet(hub: HubRepository, cwd: String?, start: TestStart, data: HooksOverview?, onRan: () -> Unit, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var event by remember { mutableStateOf(start.event) }
    var input by remember(event) { mutableStateOf(if (event == start.event && start.input != null) start.input else HookWords.SAMPLES[event] ?: "{}") }
    var mv by remember(event) { mutableStateOf(if (event == start.event) start.matcher.orEmpty() else "") }
    // a handler's Test runs only its group; another event, or Only this group off, runs every match
    val group = start.group?.takeIf { event == start.event }
    var only by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var result by remember(event) { mutableStateOf<Result<HookTestResult>?>(null) }
    val (parsed, err) = parseObject(input, "{\"tool_name\": \"Bash\"}")
    ExtSheet("Test a hook", "Runs the hooks for this event on the hub with this input. Nothing else happens.", onDismiss) {
        @OptIn(ExperimentalLayoutApi::class)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            (data?.events?.map { it.event } ?: HookDocs.DOCS.keys.toList()).forEach { e ->
                if (e == event) Button(onClick = {}) { Text(e) } else OutlinedButton(onClick = { event = e }) { Text(e) }
            }
        }
        OutlinedTextField(input, { input = it }, textStyle = CodeStyle, minLines = 5, modifier = Modifier.fillMaxWidth(), label = { Text("Input") },
            isError = err != null, supportingText = err?.let { e -> { Text(e) } })
        HookWords.matcherField(event)?.let { f ->
            OutlinedTextField(mv, { mv = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(), label = { Text("Matcher value") },
                supportingText = { Text("Empty: $f from the input.") })
        }
        if (group != null) Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Only this group", style = ConclaveType.body, color = c.fg)
                Text("${group.matcher?.ifEmpty { null } ?: "No matcher"} from ${HookDocs.sourceWords(group)}. Off runs every active group that matches.", style = ConclaveType.meta, color = c.fg3)
            }
            Switch(checked = only, onCheckedChange = { only = it })
        }
        Button(onClick = {
            busy = true
            scope.launch {
                result = runCatching { hub.api { it.testHook(event, parsed, mv.ifBlank { null }, cwd, group?.takeIf { only }?.let(HookWords::onlyOf)) } }
                busy = false
                onRan()
            }
        }, enabled = parsed != null && !busy) { Text(if (busy) "Running" else "Run") }
        result?.let { r ->
            r.exceptionOrNull()?.let { Text("Failed. ${errorText(it)}", style = ConclaveType.body, color = c.fault) }
            r.getOrNull()?.let { t ->
                Text(if (t.blocked) "Blocked. ${t.reason.orEmpty()}" else t.permissionDecision?.let { "Decision: $it. ${t.reason.orEmpty()}" } ?: "Not blocked.",
                    style = ConclaveType.body, color = if (t.blocked) c.fault else c.fg)
                if (t.trace.isEmpty()) Text("No handler matched.", style = ConclaveType.meta, color = c.fg3)
                t.trace.forEach { RunRow(it) }
                t.updatedInput?.let { Text("Changed input", style = ConclaveType.meta, color = c.fg3); CodeBox(pretty(it), wrap = true) }
                t.systemMessages.forEach { Text(it, style = ConclaveType.body, color = c.fg2) }
                if (t.modelWouldSee.isNotBlank()) { Text("The model would see", style = ConclaveType.meta, color = c.fg3); CodeBox(t.modelWouldSee, wrap = true, maxLines = 16) }
            }
        }
    }
}

@Composable
private fun RunRow(r: HookRun) {
    val c = Conclave.colors
    val now = System.currentTimeMillis()
    Column(Modifier.padding(vertical = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StateWordText(HookWords.resultWord(r.result), HookWords.resultTone(r.result))
            Text(
                "  " + listOfNotNull(r.exitCode?.let { "exit $it" }, ExtFormat.duration(r.durationMs), r.contextChars?.let { "${ExtFormat.num(it)} chars" }, r.at.takeIf { it > 0 }?.let { ExtFormat.ago(it, now) }).joinToString(", "),
                style = ConclaveType.meta, color = c.fg3,
            )
        }
        Text(r.label, style = CodeStyle, color = c.fg2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        r.note?.let { Text(it, style = ConclaveType.meta, color = c.fg2) }
        r.stdout?.trim()?.takeIf { it.isNotEmpty() }?.let { CodeBox(it, wrap = true, maxLines = 8) }
        r.stderr?.trim()?.takeIf { it.isNotEmpty() }?.let { CodeBox(it, wrap = true, maxLines = 8) }
    }
}

/** The Last runs drawer: recent runs of one event, or of one handler (web hooks/RunsDrawer.tsx). */
@Composable
private fun RunsSheet(event: String, handler: HookHandler?, runs: List<HookRun>, onDismiss: () -> Unit) {
    val c = Conclave.colors
    ExtSheet("Last runs, $event", handler?.let { HookWords.withPluginRoot(HookWords.handlerText(it), it.pluginRoot) } ?: "Every handler of this event.", onDismiss) {
        if (runs.isEmpty()) Text("No runs yet. Runs show here once a session fires $event.", style = ConclaveType.body, color = c.fg2)
        runs.forEach { RunRow(it); HorizontalDivider(color = c.rule2) }
        Text("The hub keeps the latest runs per event in memory; a restart clears them.", style = ConclaveType.meta, color = c.fg3)
    }
}

private val IMPORT_FILES = mapOf("gemini" to "~/.gemini/settings.json and .gemini/settings.json in the project", "codex" to "~/.codex/hooks.json, ~/.codex/config.toml and the same files in the project")

@Composable
private fun ImportSheet(hub: HubRepository, start: String, cwd: String?, onDismiss: () -> Unit, onSave: suspend (String, HookImportResult) -> String?) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var from by remember { mutableStateOf(start) }
    var s by remember { mutableStateOf("user") }
    val preview = rememberLoad(from) { hub.api { it.importHooks(from, cwd) } }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val name = if (from == "gemini") "Gemini CLI" else "Codex"
    val p = preview.value
    val n = p?.let { HookWords.countHandlers(it.hooks) } ?: 0
    ExtSheet("Import hooks", "Nothing is saved until you add them.", onDismiss) {
        Segmented(from, listOf("codex" to "Codex", "gemini" to "Gemini CLI"), { from = it }, Modifier.fillMaxWidth())
        Text("Reads ${IMPORT_FILES[from]} on the hub.", style = ConclaveType.meta, color = c.fg3)
        Heading("Preview", p?.let { n.toString() })
        if (p == null && preview.error == null) Text("Reading $name settings.", style = ConclaveType.meta, color = c.fg3)
        (preview.error ?: error)?.let { Text("Failed. $it", style = ConclaveType.body, color = c.fault) }
        if (p != null && n == 0) Text("No $name hooks found in ${IMPORT_FILES[from]}. Nothing to import.", style = ConclaveType.body, color = c.fg2)
        p?.hooks?.forEach { (ev, groups) ->
            (groups as? JsonArray)?.forEach { g ->
                val go = g.jsonObject
                (go["hooks"] as? JsonArray)?.forEach { h ->
                    val ho = h.jsonObject
                    Text("$ev ${(go["matcher"] as? JsonPrimitive)?.content ?: "any"}, ${(ho["timeout"] as? JsonPrimitive)?.let { "timeout ${it.content}s" } ?: "default timeout"}", style = ConclaveType.meta, color = c.fg3)
                    Text(((ho["command"] ?: ho["prompt"]) as? JsonPrimitive)?.content.orEmpty(), style = CodeStyle, color = c.fg2)
                }
            }
        }
        if (p != null && p.skipped.isNotEmpty()) Text("Skipped: ${p.skipped.joinToString(", ")}. Conclave has no matching event, so they are left out.", style = ConclaveType.meta, color = c.fg2)
        if (p != null && p.notes.isNotEmpty()) {
            Text("Behaviour differences", style = ConclaveType.meta, color = c.fg3)
            p.notes.forEach { Text("• $it", style = ConclaveType.meta, color = c.fg2) }
        }
        if (n > 0) {
            Text("Save to", style = ConclaveType.meta, color = c.fg2)
            Segmented(s, listOf("user" to "User", "project" to "This project"), { if (it == "user" || cwd != null) s = it }, Modifier.fillMaxWidth())
            Text(if (s == "user") "Added after your hooks in ~/.conclave/config.json." else "Added after the hooks in .conclave/settings.json of this project.", style = ConclaveType.meta, color = c.fg3)
        }
        Button(onClick = {
            val r = p ?: return@Button
            saving = true
            scope.launch { error = onSave(s, r); saving = false; if (error == null) onDismiss() }
        }, enabled = n > 0 && !saving && (s == "user" || cwd != null)) { Text(if (saving) "Adding" else if (n > 0) "Add ${ExtFormat.plural(n, "handler")}" else "Add") }
    }
}

// ------------------------------------------------------------------ Recipes

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RecipesView(hub: HubRepository, recipes: Loaded<List<HookRecipe>>, say: (String) -> Unit, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var goal by rememberSaveable { mutableStateOf("all") }
    var adding by remember { mutableStateOf<String?>(null) }
    val list = recipes.value
    val starter = list.orEmpty().filter { it.id in RecipeWords.STARTER }
    val notAdded = starter.filter { r -> r.installed.none { it.scope == "user" } }
    val todo = notAdded.filter { it.ready.ok }
    val lacking = notAdded.flatMap { if (it.ready.ok) emptyList() else it.ready.missing }.distinct()
    Heading("Starter set")
    Text(
        "Eight recipes that guard git work, secrets, Proxmox and MCP writes, catch injected instructions, trim test output, question new dependencies and check work before the agent stops. Each needs only bash and jq on the hub, and goes into config.json for every session on this hub.",
        style = ConclaveType.body, color = c.fg2,
    )
    if (lacking.isNotEmpty()) {
        val k = notAdded.size - todo.size
        Text("${ExtFormat.plural(k, "recipe")} of the set ${if (k == 1) "needs" else "need"} ${lacking.joinToString(" and ")}, which ${if (lacking.size == 1) "is" else "are"} not on the hub. Install ${lacking.joinToString(" and ")} there to add ${if (k == 1) "it" else "them"}.", style = ConclaveType.meta, color = c.warn)
    }
    adding?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
    OutlinedButton(onClick = {
        scope.launch {
            var ok = 0
            var failed = 0
            val notes = mutableListOf<String>()
            for (r in todo) {
                adding = "Adding ${r.title}"
                try {
                    val res = hub.api { it.installHookRecipe(r.id, buildJsonObject { put("scope", "user") }) }
                    val bad = res.tests.count { !it.ok }
                    if (bad > 0) notes += "${r.title}: $bad of ${res.tests.size} tests failed"
                    ok++
                } catch (e: Exception) {
                    failed++
                    notes += "${r.title}: ${errorText(e)}"
                }
            }
            adding = null
            recipes.reload()
            say(if (failed > 0 || notes.isNotEmpty()) "Added $ok of ${todo.size}. ${notes.joinToString(". ")}." else "Added ${ExtFormat.plural(ok, "recipe")}. Every test passed.")
        }
    }, enabled = list != null && todo.isNotEmpty() && adding == null) {
        Text(if (list == null) "Add 8 recipes" else if (todo.isNotEmpty()) "Add ${ExtFormat.plural(todo.size, "recipe")}" else if (notAdded.isNotEmpty()) "Nothing to add yet" else "All added")
    }
    if (list == null) {
        recipes.error?.let { Failed("the recipes", it, recipes.reload) } ?: Text("Loading.", style = ConclaveType.meta, color = c.fg3)
        return
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(top = 8.dp)) {
        RecipeWords.GOALS.forEach { g ->
            val label = "${g.label} ${list.count { RecipeWords.inGoal(it.category, g.value) }}"
            if (g.value == goal) Button(onClick = {}) { Text(label) } else OutlinedButton(onClick = { goal = g.value }) { Text(label) }
        }
    }
    if (goal != "all") Text(RecipeWords.GOALS.first { it.value == goal }.gloss, style = ConclaveType.meta, color = c.fg3)
    HorizontalDivider(color = c.rule2)
    RecipeWords.sorted(list, goal).forEach { r ->
        val meta = listOfNotNull(
            RecipeWords.eventsWords(r.handlers), RecipeWords.CATEGORY_WORD[r.category], if (r.recommended) "recommended" else null,
            ExtFormat.plural(r.testCount ?: 0, "test"), if (r.installed.isNotEmpty()) "added to ${r.installed.joinToString(" and ") { RecipeWords.installWords(it) }}" else null,
        ).joinToString(", ")
        Row(Modifier.fillMaxWidth().clickable { onOpen(r.id) }.padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Text(r.title, style = ConclaveType.rowTitle, color = c.fg)
                Text(meta, style = ConclaveType.meta, color = c.fg3)
                Text(r.summary, style = ConclaveType.body, color = c.fg2, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (!r.ready.ok) Text("Needs ${r.ready.missing.joinToString(" and ")} on the hub.", style = ConclaveType.meta, color = c.warn)
            }
            if (r.installed.isNotEmpty()) Text("added", style = ConclaveType.meta, color = c.fg3) else OutlinedButton(onClick = { onOpen(r.id) }) { Text("Add") }
        }
        HorizontalDivider(color = c.rule2)
    }
    Text(
        "Every recipe reads Claude Code's hook JSON and prints Claude Code's answers, so the same script also works in ~/.claude/settings.json and Codex. Its tests run through the hub's own hook runner when you add it.",
        style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 12.dp),
    )
}

@Composable
private fun TestLines(tests: List<RecipeTestResult>) {
    val c = Conclave.colors
    tests.forEach { t ->
        Row { Text(if (t.ok) "passed " else "failed ", style = ConclaveType.body, color = if (t.ok) c.ok else c.fault); Text(t.name, style = ConclaveType.body, color = c.fg2) }
        if (!t.ok) t.why?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
    }
}

/** One recipe: tunables, the config and script it adds, needs, tests, and where it is added (web hooks/RecipeSheet.tsx). */
@Composable
private fun RecipeSheet(hub: HubRepository, id: String, row: HookRecipe?, cwd: String?, say: (String) -> Unit, onChanged: () -> Unit, onTry: (String, String?, String?) -> Unit, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    val detail = rememberLoad(id, tick) { hub.api { it.hookRecipe(id) } }
    val r = detail.value
    val allTargets = r?.targets ?: row?.targets ?: listOf("conclave")
    val conclaveOk = allTargets.isEmpty() || "conclave" in allTargets
    val clis = RecipeWords.cliTargets(allTargets)
    var where by remember(r?.id) { mutableStateOf(if (conclaveOk) "user" else "cli") }
    var cli by remember(r?.id) { mutableStateOf(clis.firstOrNull()) }
    val devices by hub.devices.collectAsStateWithLifecycle()
    val deviceList = remember(devices) { devices.sortedWith(compareBy<dev.conclave.client.model.Device>({ !it.online }, { it.name })) }
    var device by remember { mutableStateOf<String?>(null) }
    val pickedDevice = device?.takeIf { d -> deviceList.any { it.id == d } } ?: (deviceList.firstOrNull { it.online && it.id != "local" } ?: deviceList.firstOrNull())?.id
    val deviceName = { d: String -> deviceList.firstOrNull { it.id == d }?.name ?: d }
    val env = remember(r?.id) { mutableStateMapOf<String, String>().apply { r?.env?.forEach { e -> put(e.name, r.installed.firstOrNull()?.env?.get(e.name) ?: e.default) } } }
    var busy by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf<RecipeInstallResult?>(null) }
    var tests by remember { mutableStateOf<List<RecipeTestResult>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val changed = env.filter { (k, v) -> r?.env?.firstOrNull { it.name == k }?.default != v }
    val badEnv = changed.entries.firstOrNull { !RecipeWords.goodEnv(it.value) }
    val installed = r?.installed ?: row?.installed.orEmpty()
    val same = installed.firstOrNull {
        when (where) {
            "user" -> it.scope == "user"
            "project" -> it.scope == "project" && it.cwd == cwd
            else -> it.scope == cli && (it.device ?: "local") == pickedDevice
        }
    }
    fun add(force: Boolean) = scope.launch {
        val rr = r ?: return@launch
        busy = if (rr.tests.orEmpty().isNotEmpty()) "Adding, then running ${ExtFormat.plural(rr.tests!!.size, "test")}" else "Adding"
        error = null
        done = null
        try {
            done = hub.api {
                it.installHookRecipe(rr.id, RecipeWords.installRequest(where, cwd, changed, cli, pickedDevice, force))
            }
            onChanged()
            tick++
        } catch (e: Exception) {
            error = errorText(e)
        } finally {
            busy = null
        }
    }
    ExtSheet(
        r?.title ?: row?.title ?: "Hook recipe",
        r?.let { listOfNotNull(RecipeWords.CATEGORY_WORD[it.category], if (it.recommended) "recommended" else null, ExtFormat.plural(it.tests.orEmpty().size, "test"), it.source?.let { s -> "idea from $s" }).joinToString(", ") },
        onDismiss,
    ) {
        detail.error?.let { Text("Failed. Could not load the recipe: $it", style = ConclaveType.body, color = c.fault) }
        if (r == null) { if (detail.error == null) Text("Loading.", style = ConclaveType.meta, color = c.fg3); return@ExtSheet }
        Text(r.summary, style = ConclaveType.body, color = c.fg)
        busy?.let { Text("$it.", style = ConclaveType.body, color = c.fg2) }
        done?.let { d ->
            val passed = d.tests.count { it.ok }
            Text("Added to ${d.file}. " + if (d.tests.isNotEmpty()) "$passed of ${d.tests.size} tests passed." else "It has no tests to run.", style = ConclaveType.body, color = if (passed == d.tests.size) c.fg else c.fault)
            d.note?.let { Text(it, style = ConclaveType.meta, color = c.fg2) }
            if (d.tests.any { !it.ok }) { TestLines(d.tests); Text("The recipe stays added. Fix what the failed test names, or remove it below.", style = ConclaveType.meta, color = c.fg3) }
            val first = r.tests?.firstOrNull()
            Act("Try it in the test runner") { onTry(first?.event ?: r.handlers.first().event, first?.input?.let { pretty(it) }, first?.matcherValue) }
        }
        error?.let { e ->
            Text("Failed. $e", style = ConclaveType.body, color = c.fault)
            if (Regex("needs .* on ").containsMatchIn(e)) Act("Add it anyway") { add(true) }
        }
        Heading("Add to")
        Segmented(where, listOf("user" to "This hub", "project" to "This project", "cli" to "Another CLI"), {
            if (if (it == "cli") clis.isNotEmpty() else conclaveOk && (it == "user" || cwd != null)) where = it
        }, Modifier.fillMaxWidth())
        if (where == "cli") {
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                clis.forEach { x -> if (x == cli) Button(onClick = {}) { Text(RecipeWords.cliWord(x)) } else OutlinedButton(onClick = { cli = x }) { Text(RecipeWords.cliWord(x)) } }
            }
            deviceList.forEach { d ->
                Row(Modifier.fillMaxWidth().clickable { device = d.id }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(d.name + if (d.online) "" else ", offline", style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
                    if (d.id == pickedDevice) Text("✓", color = c.fg)
                }
            }
        }
        Text(
            when {
                where == "user" -> "Runs in every Conclave session on this hub."
                where == "project" -> if (cwd != null) "Runs in Conclave sessions in this folder once it is trusted." else "Pick a project folder at the top of Extensions first."
                else -> "${RecipeWords.cliWord(cli.orEmpty())} on ${pickedDevice?.let(deviceName) ?: "no device"} runs it itself, with the script copied there. " +
                    when (cli) { "gemini" -> "Gemini CLI gets its own event and tool names, and the timeout in milliseconds."; "codex" -> "Same file format as Conclave. Codex runs a new hook only after you trust it there."; else -> "Same file format as Conclave." } +
                    if (!conclaveOk) " This recipe works only in ${clis.joinToString(" and ") { RecipeWords.cliWord(it) }}." else ""
            } +
                (if (where != "cli" && r.handlers.any { it.runOn == "device" }) " It reads the session's files, so until hooks run on devices it only works for sessions on the hub." else "") +
                (if (same != null) " Already added here; Save changes replaces it with these settings." else ""),
            style = ConclaveType.meta, color = c.fg3,
        )
        r.env?.takeIf { it.isNotEmpty() }?.let { list ->
            Heading("Tunables", list.size.toString())
            list.forEach { e ->
                OutlinedTextField(env[e.name].orEmpty(), { env[e.name] = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(), label = { Text(e.name) },
                    isError = badEnv?.key == e.name,
                    supportingText = { Text(if (badEnv?.key == e.name) "Use letters, digits and . / : , @ % + = - only." else if (e.default.isNotEmpty()) "${e.description} Default ${e.default}." else "${e.description} Empty by default.") })
            }
        }
        Heading("What it adds", r.handlers.size.toString())
        r.handlers.forEach { h ->
            Text(
                RecipeWords.handlerWords(h) + (h.ifRule?.let { " if $it" } ?: "") +
                    listOf(if (h.type == "prompt") ", a prompt for the small model" else ", bash", h.timeout?.let { ", ${it.toString().removeSuffix(".0")}s timeout" } ?: "", if (h.async == true) ", in the background" else "", if (h.runOn == "device") ", reads the session's files" else ", reads only the hook input").joinToString(""),
                style = CodeStyle, color = c.fg2,
            )
        }
        r.script?.let { s ->
            Text("${r.scriptPath ?: "~/.conclave/hooks/recipes/${r.id}.sh"}, ${ExtFormat.num(s.length)} bytes", style = CodeStyle, color = c.fg3)
            CodeBox(s.trimEnd('\n'), maxLines = 14)
        }
        Heading("Needs", r.needs.size.toString())
        Text(r.needs.joinToString(", ") { n -> "$n ${if (n.split(Regex("\\s+")).first() in r.ready.missing) "missing on the hub" else "found"}" }, style = ConclaveType.body, color = c.fg2)
        Heading("Cost and limits")
        Text(r.budget, style = ConclaveType.body, color = c.fg2)
        Text(r.safety, style = ConclaveType.body, color = c.fg2)
        val rt = r.tests.orEmpty()
        Heading("Tests", rt.size.toString())
        if (rt.isEmpty()) Text("No bundled tests${if ("rtk" in r.needs) ": it needs rtk, which the test fixture does not have" else ""}.", style = ConclaveType.body, color = c.fg3)
        else tests?.let { TestLines(it) } ?: run {
            Text(rt.joinToString("; ") { it.name } + ".", style = ConclaveType.body, color = c.fg2)
            Act(if (busy?.startsWith("Running") == true) "Running" else "Run them now") {
                scope.launch {
                    busy = "Running ${ExtFormat.plural(rt.size, "test")}"
                    try { tests = hub.api { it.testHookRecipe(r.id) } } catch (e: Exception) { error = errorText(e) } finally { busy = null }
                }
            }
        }
        if (installed.isNotEmpty()) {
            Heading("Added to", installed.size.toString())
            installed.forEach { i ->
                val key = RecipeWords.installWords(i, deviceName)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(key + i.env.entries.joinToString("") { " ${it.key}=${it.value}" }, style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
                    Act("Remove", color = c.fault) {
                        scope.launch {
                            try {
                                val n = if (i.scope == "user" || i.scope == "project") hub.api { it.removeHookRecipe(r.id, i.scope, i.cwd) }
                                else hub.api { it.removeHookRecipe(r.id, null, null, i.scope, i.device) }
                                say("Removed ${r.title} from $key. ${ExtFormat.plural(n, "handler")} taken out.")
                                done = null
                                onChanged()
                                tick++
                            } catch (e: Exception) {
                                say("Could not remove it. ${errorText(e)}")
                            }
                        }
                    }
                }
            }
        }
        Button(onClick = { add(false) }, enabled = busy == null && badEnv == null && (if (where == "cli") cli != null && pickedDevice != null else conclaveOk && (where != "project" || cwd != null))) {
            Text(if (busy?.startsWith("Adding") == true) "Adding" else if (same != null) "Save changes" else "Add")
        }
    }
}

// ------------------------------------------------------------------ Built in

@Composable
private fun BuiltInView(hub: HubRepository, say: (String) -> Unit) {
    val c = Conclave.colors
    val load = rememberLoad(Unit) { hub.api { it.builtinHooks() } }
    var list by remember { mutableStateOf<List<BuiltinHook>?>(null) }
    var open by remember { mutableStateOf<String?>(null) }
    val shown = list ?: load.value
    val now = System.currentTimeMillis()
    fun lastWords(b: BuiltinHook) = b.lastRun?.let { "last run ${ExtFormat.ago(it.at, now)}: ${HookWords.resultWord(it.result)}, ${ExtFormat.duration(it.durationMs)}" } ?: "no runs yet"
    Text("These run inside the hub at hook points, with no script and no process per call. Each run that adds context is logged with its size, like any hook.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 8.dp))
    if (shown == null) {
        load.error?.let { Failed("the built-in hooks", it, load.reload) } ?: Text("Loading.", style = ConclaveType.meta, color = c.fg3)
        return
    }
    HorizontalDivider(color = c.rule2)
    shown.forEach { b ->
        Row(Modifier.fillMaxWidth().clickable { open = b.id }.padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Text(b.label, style = ConclaveType.rowTitle, color = c.fg)
                Text(listOfNotNull(b.event, ExtFormat.tokenWords(b.tokensPerSession), lastWords(b)).joinToString(", "), style = ConclaveType.meta, color = c.fg3)
                Text(b.description, style = ConclaveType.body, color = c.fg2, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            StateWordText(if (b.enabled) "on" else "off", if (b.enabled) dev.conclave.client.logic.StateTone.OK else dev.conclave.client.logic.StateTone.DIM)
        }
        HorizontalDivider(color = c.rule2)
    }
    shown.firstOrNull { it.id == open }?.let { b ->
        val scope = rememberCoroutineScope()
        var budget by remember(b.id) { mutableStateOf(b.budgetChars?.toString().orEmpty()) }
        var busy by remember { mutableStateOf(false) }
        val n = budget.trim().toIntOrNull()
        val bad = budget.isNotBlank() && (n == null || n < 200 || n > 50_000)
        fun patch(enabled: Boolean?, chars: Int?) = scope.launch {
            busy = true
            try {
                val next = hub.api { it.setBuiltinHook(b.id, enabled, chars) }
                list = shown.map { if (it.id == next.id) next else it }
                say(if (enabled == null) "Saved. ${next.label} adds at most ${ExtFormat.num(next.budgetChars ?: 0)} chars a run." else "${next.label} is ${if (next.enabled) "on" else "off"}.")
            } catch (e: Exception) {
                say("Could not save it. ${errorText(e)}")
            } finally {
                busy = false
            }
        }
        ExtSheet(b.label, b.event, { open = null }) {
            Text(b.description, style = ConclaveType.body, color = c.fg)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(b.onFor ?: if (b.canDisable) "Every session on this hub" else "Always on: long sessions would not fit the model without it", style = ConclaveType.body, color = c.fg2, modifier = Modifier.weight(1f))
                if (b.canDisable) Switch(checked = b.enabled, enabled = !busy, onCheckedChange = { patch(it, null) })
            }
            if (b.budgetChars != null) {
                OutlinedTextField(budget, { budget = it }, singleLine = true, modifier = Modifier.fillMaxWidth(), label = { Text("Budget, chars") }, isError = bad,
                    supportingText = { Text(if (bad) "Write a number from 200 to 50000." else "Most chars it adds to one message or tool result. More is cut, with a note saying so.") })
                OutlinedButton(onClick = { patch(null, n) }, enabled = !bad && n != null && n != b.budgetChars && !busy) { Text("Save") }
            }
            Text("Cost", style = ConclaveType.meta, color = c.fg3)
            Text(b.tokensPerSession?.takeIf { it > 0 }?.let { "About ${ExtFormat.num(it)} tokens per session, from recent sessions." } ?: "Nothing added in recent sessions.", style = ConclaveType.body, color = c.fg2)
            Text("Last run", style = ConclaveType.meta, color = c.fg3)
            Text(b.lastRun?.let { lastWords(b).replaceFirst("last run", "Ran") + (it.contextChars?.let { ch -> ", ${ExtFormat.num(ch)} chars" } ?: "") + "." } ?: "No runs yet.", style = ConclaveType.body, color = c.fg2)
            b.lastRun?.stdout?.trim()?.takeIf { it.isNotEmpty() }?.let { CodeBox(it, wrap = true, maxLines = 8) }
            b.setting?.let { s ->
                Text("Equivalent", style = ConclaveType.meta, color = c.fg3)
                CodeBox("conclave config set $s ${if (s == "context.compactAt") "0.8" else b.enabled}")
            }
        }
    }
}
