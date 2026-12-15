package dev.conclave.app.ui.extensions

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.ExtensionWords
import dev.conclave.client.ToolCheckResult
import dev.conclave.client.ToolDetail
import dev.conclave.client.checkTool
import dev.conclave.client.logic.ExtFormat
import dev.conclave.client.toolsDetail
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put

private val GROUP_ORDER = listOf("file", "shell", "web", "agents", "memory", "browser", "other")
private val GROUP_LABEL = mapOf("file" to "Files", "shell" to "Shell", "web" to "Web", "agents" to "Agents and planning", "memory" to "Memory", "browser" to "Browser", "other" to "Other")
private val GROUP_HELP = mapOf("browser" to "Opt-in: an agent gets these only when its tools list names them.")
private const val MCP_PREVIEW = 8
private val RULE_LISTS = listOf("allow" to "Always allow", "ask" to "Always ask", "deny" to "Deny")
private val MODES = listOf(
    "default" to "Asks before anything that changes state",
    "acceptEdits" to "File edits run without asking",
    "plan" to "Read only until a plan is approved",
    "bypass" to "Runs everything except deny rules",
)
private val SAMPLES = mapOf(
    "Read" to "{\n  \"file_path\": \"/etc/hosts\"\n}",
    "Write" to "{\n  \"file_path\": \"notes/todo.md\",\n  \"content\": \"- check backups\"\n}",
    "Edit" to "{\n  \"file_path\": \"src/index.ts\",\n  \"old_string\": \"port: 7420\",\n  \"new_string\": \"port: 7421\"\n}",
    "MultiEdit" to "{\n  \"file_path\": \"src/index.ts\",\n  \"edits\": []\n}",
    "Glob" to "{\n  \"pattern\": \"**/*.ts\"\n}",
    "Grep" to "{\n  \"pattern\": \"TODO\",\n  \"path\": \".\"\n}",
    "WebFetch" to "{\n  \"url\": \"https://docs.anthropic.com/en/docs/claude-code/hooks\"\n}",
    "WebSearch" to "{\n  \"query\": \"proxmox 9 release notes\"\n}",
    "Task" to "{\n  \"description\": \"Find JWT usages\",\n  \"prompt\": \"List every file that signs or verifies a JWT.\",\n  \"subagent_type\": \"explore\"\n}",
    "MemorySave" to "{\n  \"content\": \"madx runs Caddy in front of the hub\",\n  \"kind\": \"fact\"\n}",
)
private val EXAMPLES = listOf("git push origin main", "rm -rf /", "bun test", "git status")

/** The tools grouped: built-in groups in a fixed order, then one group per MCP server (web Tools.tsx). */
internal fun toolGroups(list: List<ToolDetail>): List<Pair<String, List<ToolDetail>>> {
    val m = list.groupBy { it.group }
    val mcp = m.keys.filter { it !in GROUP_ORDER }.sorted()
    return (GROUP_ORDER.filter { it in m } + mcp).map { it to m.getValue(it) }
}

internal fun agentsWord(t: ToolDetail, single: String?): String {
    val yes = t.agents.count { it.visible }
    t.agents.firstOrNull { it.name == single }?.let { return "${it.name} ${if (it.visible) "can use" else "cannot"}" }
    if (t.agents.isEmpty() || yes == 0) return "no agents"
    if (yes == t.agents.size) return "all agents"
    return "$yes of ${t.agents.size} agents"
}

internal fun firstSentence(text: String?, max: Int = 140): String {
    val one = text.orEmpty().replace(Regex("\\s+"), " ").trim()
    val s = Regex("^(.+?[.!?])(\\s|$)").find(one)?.groupValues?.get(1) ?: one
    return if (s.length > max) s.take(max - 1).trimEnd() + "…" else s
}

private fun ruleSourceWords(src: String?): String? = when (src) {
    null -> null
    "config" -> "~/.conclave/config.json"
    "agent" -> "the agent's own rules"
    else -> shortPath(src)
}

private fun strings(o: JsonObject?, k: String) = (o?.get(k) as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.orEmpty()

/** Extensions > Tools (web Tools.tsx). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ToolsTab(hub: HubRepository, cwd: String?, say: (String) -> Unit, open: (ExtTab) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val agents by hub.agents.collectAsStateWithLifecycle()
    var agent by rememberSaveable { mutableStateOf("all") }
    var kind by rememberSaveable { mutableStateOf("all") }
    var q by rememberSaveable { mutableStateOf("") }
    var testTool by remember { mutableStateOf("Bash") }
    var trustTick by remember { mutableStateOf(0) }
    val tools = rememberLoad(cwd, agent, trustTick) { hub.api { it.toolsDetail(cwd, agent.takeIf { a -> a != "all" }) } }
    val cfg = rememberLoad(Unit) { hub.api { it.config() }.config }
    val perms = cfg.value?.get("permissions") as? JsonObject
    val openRows = remember { mutableStateOf(setOf<String>()) }

    // permissions.allow/ask/deny are replaced as whole lists, so start from what the hub has now
    fun setRule(tool: String, to: String?) = scope.launch {
        val now = try {
            hub.api { it.config() }.config["permissions"] as? JsonObject ?: JsonObject(emptyMap())
        } catch (e: Exception) {
            say("Could not read your current rules from the hub, so nothing changed. Try again.")
            return@launch
        }
        val prev = RULE_LISTS.associate { (l, _) -> l to strings(now, l) }
        val next = prev.mapValues { (l, v) -> v.filter { it != tool } + if (l == to) listOf(tool) else emptyList() }
        fun body(p: Map<String, List<String>>) = buildJsonObject { put("permissions", JsonObject(p.mapValues { JsonArray(it.value.map(::JsonPrimitive)) })) }
        try {
            hub.api { it.updateConfig(body(next)) }
        } catch (e: Exception) {
            say("Could not save the rule. ${ExtensionWords.sentence(errorText(e))} Try again.")
            return@launch
        }
        tools.reload()
        cfg.reload()
        say(if (to != null) "Added $tool to permissions.$to." else "Removed the $tool rule.")
    }

    TrustBanner(hub, cwd, null) { trustTick++ }
    OutlinedTextField(q, { q = it }, singleLine = true, placeholder = { Text("Filter by name or description") }, modifier = Modifier.fillMaxWidth())
    val list = tools.value.orEmpty()
    Segmented(
        kind,
        listOf(
            "all" to "All${tools.value?.let { " ${it.size}" } ?: ""}",
            "builtin" to "Built in${tools.value?.let { " ${it.count { t -> t.kind == "builtin" }}" } ?: ""}",
            "mcp" to "MCP${tools.value?.let { " ${it.count { t -> t.kind == "mcp" }}" } ?: ""}",
        ),
        { kind = it }, Modifier.fillMaxWidth().padding(top = 8.dp),
    )
    Text("Agent", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(top = 8.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        (listOf("all" to "All agents") + agents.map { it.name to it.name }).forEach { (v, label) ->
            if (v == agent) Button(onClick = {}) { Text(label) } else OutlinedButton(onClick = { agent = v }) { Text(label) }
        }
    }
    if (tools.value == null) {
        tools.error?.let { Failed("tools", it, tools.reload) } ?: Text("Loading.", style = ConclaveType.meta, color = c.fg3)
    } else {
        val needle = q.trim().lowercase()
        val shown = list.filter { (kind == "all" || it.kind == kind) && (needle.isEmpty() || it.name.lowercase().contains(needle) || it.description.lowercase().contains(needle)) }
        val groups = toolGroups(shown)
        if (groups.isEmpty()) Text(if (needle.isNotEmpty()) "No tool matches \"${q.trim()}\"." else "No tools of this kind.", style = ConclaveType.body, color = c.fg2)
        groups.forEach { (id, ts) ->
            val mcp = id !in GROUP_ORDER
            var all by remember(id) { mutableStateOf(false) }
            val long = mcp && !all && needle.isEmpty() && ts.size > MCP_PREVIEW
            Heading(if (mcp) "$id MCP server" else GROUP_LABEL[id] ?: id, ts.size.toString())
            if (mcp) Act("Server") { open(ExtTab.MCP) }
            GROUP_HELP[id]?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
            (if (long) ts.take(MCP_PREVIEW) else ts).forEach { t ->
                val isOpen = t.name in openRows.value
                ToolRow(t, isOpen, agent.takeIf { it != "all" }) { openRows.value = if (isOpen) openRows.value - t.name else openRows.value + t.name }
                if (isOpen) ToolPanel(t, perms, ::setRule, onTest = { testTool = t.name }, openHooks = { open(ExtTab.HOOKS) })
                HorizontalDivider(color = c.rule2)
            }
            if (long) Act("Show all ${ts.size}") { all = true }
        }
    }
    Heading("Test a call")
    TestForm(hub, list, testTool, { testTool = it }, cwd, agents.map { it.name })
    Heading("How tools load")
    cfg.value?.let { config ->
        val mcpCfg = config["mcp"] as? JsonObject
        val deferAbove = (mcpCfg?.get("deferAbove") as? JsonPrimitive)?.intOrNull
        val docling = ((config["documents"] as? JsonObject)?.get("docling") as? JsonObject)?.get("url")?.let { (it as? JsonPrimitive)?.contentOrNull }.orEmpty()
        ConfigField(
            hub, say, cfg.reload, "Load MCP tools on demand above", (deferAbove ?: 30).toString(), numeric = true,
            help = "Past this many MCP tools, a request carries their names only and the model loads the ones it needs. Fewer tokens per turn. 0 to 10,000 tools. 0 always loads them on demand. Default 30.",
        ) { v -> buildJsonObject { put("mcp", buildJsonObject { put("deferAbove", v.toInt()) }) } }
        ConfigField(
            hub, say, cfg.reload, "Document reader", docling, placeholder = "http://192.168.1.50:5001",
            help = "A docling-serve address. Read sends it scanned PDFs, tables and Office files from your sessions, and falls back to the built-in readers when it fails. Empty: the built-in readers only.",
        ) { v -> buildJsonObject { put("documents", buildJsonObject { put("docling", buildJsonObject { if (v.isEmpty()) put("url", JsonNull) else put("url", v) }) }) } }
    }
}

/** One config value with Save once it changes; numbers are checked against 0 to 10,000. */
@Composable
private fun ConfigField(
    hub: HubRepository, say: (String) -> Unit, reload: () -> Unit, label: String, saved: String, help: String,
    numeric: Boolean = false, placeholder: String = "", patch: (String) -> JsonObject,
) {
    val scope = rememberCoroutineScope()
    var text by remember(saved) { mutableStateOf(saved) }
    val v = text.trim()
    val bad = numeric && v.toIntOrNull()?.let { it !in 0..10_000 } != false
    OutlinedTextField(
        text, { text = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(), label = { Text(label) },
        placeholder = { Text(placeholder) }, isError = bad, supportingText = { Text(help) },
    )
    if (v != saved) {
        Button(onClick = {
            scope.launch {
                try {
                    hub.api { it.updateConfig(patch(v)) }
                    say(if (v.isEmpty()) "$label cleared." else "$label saved.")
                    reload()
                } catch (e: Exception) {
                    say(errorText(e))
                }
            }
        }, enabled = !bad) { Text("Save") }
    }
}

@Composable
private fun ToolRow(t: ToolDetail, open: Boolean, single: String?, onToggle: () -> Unit) {
    val c = Conclave.colors
    val d = t.permission.decision
    Row(Modifier.fillMaxWidth().then(if (open) Modifier.background(c.bgRaise) else Modifier).clickable(onClick = onToggle).padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(t.name, style = CodeStyle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(firstSentence(t.description, 90), style = ConclaveType.body, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("${if (t.readOnly) "read only" else "writes"}, ${agentsWord(t, single)}", style = ConclaveType.meta, color = c.fg3)
        }
        Text(d, style = ConclaveType.meta, color = when (d) { "deny" -> c.fault; "ask" -> c.fg2; else -> c.fg3 })
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ToolPanel(t: ToolDetail, perms: JsonObject?, onRule: (String, String?) -> Unit, onTest: () -> Unit, openHooks: () -> Unit) {
    val c = Conclave.colors
    val yes = t.agents.filter { it.visible }
    val no = t.agents.filter { !it.visible }
    val inConfig = RULE_LISTS.map { it.first }.firstOrNull { t.name in strings(perms, it) }
    val p = t.permission
    Column(Modifier.padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(t.description, style = ConclaveType.body, color = c.fg2)
        Text(
            listOf(if (t.readOnly) "Read only: it does not change files or state" else "Changes files or state", if (t.optIn) "opt-in" else "", t.server?.let { "from the $it MCP server" } ?: "built in")
                .filter { it.isNotEmpty() }.joinToString(", ") + ".",
            style = ConclaveType.meta, color = c.fg3,
        )
        Text("Which agents can use it", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(top = 6.dp))
        if (t.agents.isEmpty()) Text("No agents loaded.", style = ConclaveType.meta, color = c.fg3)
        if (yes.isNotEmpty()) Text("Yes: ${yes.joinToString(", ") { it.name }}", style = ConclaveType.body, color = c.fg2)
        no.forEach { a -> Text("${a.name}: no, ${a.why ?: "not available"}", style = ConclaveType.body, color = c.fg3) }
        Text("Permission now", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(top = 6.dp))
        val reason = if (p.rule != null && Regex("^(Allowed by rule|Denied by rule|Rule )").containsMatchIn(p.reason)) "" else ExtensionWords.sentence(p.reason)
        Text(
            "${when (p.decision) { "allow" -> "Allowed"; "ask" -> "Asks first"; else -> "Denied" }}. $reason".trim(),
            style = ConclaveType.body, color = if (p.decision == "deny") c.fault else c.fg,
        )
        Text(
            p.rule?.let { "Rule $it in ${ruleSourceWords(p.ruleSource)}." } ?: "No rule matches a call without input, so the mode default applies.",
            style = ConclaveType.meta, color = c.fg3,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            RULE_LISTS.forEach { (l, label) ->
                OutlinedButton(onClick = { onRule(t.name, l) }, enabled = inConfig != l) { Text(label, color = if (l == "deny") c.fault else c.fg) }
            }
            if (inConfig != null) Act("Remove rule") { onRule(t.name, null) }
        }
        Text(
            (if (inConfig != null) "${t.name} is in permissions.$inConfig in config.json. " else "Adds ${t.name} to permissions in config.json. ") +
                "Deny beats ask, and ask beats allow." + if (t.name == "Bash") " Dangerous commands still ask." else "",
            style = ConclaveType.meta, color = c.fg3,
        )
        val pre = t.hooks["PreToolUse"] ?: 0
        val post = t.hooks["PostToolUse"] ?: 0
        if (pre > 0) Act("${ExtFormat.plural(pre, "hook")} ${if (pre == 1) "runs" else "run"} before this tool", onClick = openHooks)
        if (post > 0) Act("${ExtFormat.plural(post, "hook")} ${if (post == 1) "runs" else "run"} after this tool", onClick = openHooks)
        if (pre == 0 && post == 0) Text("No hooks run for this tool.", style = ConclaveType.meta, color = c.fg3)
        Act("Test a call with ${if (t.kind == "mcp") "this tool" else t.name}", onClick = onTest)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TestForm(hub: HubRepository, tools: List<ToolDetail>, tool: String, onTool: (String) -> Unit, cwd: String?, agents: List<String>) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var agent by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("default") }
    var command by remember { mutableStateOf("git push origin main") }
    var json by remember(tool) { mutableStateOf(SAMPLES[tool] ?: "{}") }
    var jsonError by remember(tool) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var result by remember(tool, agent, mode, cwd) { mutableStateOf<Triple<String, String, Result<ToolCheckResult>>?>(null) }
    var picking by remember { mutableStateOf(false) }

    Text("Runs the same permission check a session runs, with the rules for ${cwd?.let { shortPath(it) } ?: "no project"}. Nothing is executed.", style = ConclaveType.body, color = c.fg2)
    Text("Tool", style = ConclaveType.meta, color = c.fg2)
    OutlinedButton(onClick = { picking = true }) { Text(tool, style = CodeStyle) }
    Text("Agent: its tools list, rules and mode apply.", style = ConclaveType.meta, color = c.fg2)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        (listOf("" to "No agent") + agents.map { it to it }).forEach { (v, label) ->
            if (v == agent) Button(onClick = {}) { Text(label) } else OutlinedButton(onClick = { agent = v }) { Text(label) }
        }
    }
    Text("Mode: ${MODES.first { it.first == mode }.second}", style = ConclaveType.meta, color = c.fg2)
    Segmented(mode, MODES.map { it.first to it.first }, { mode = it }, Modifier.fillMaxWidth())
    if (tool == "Bash") {
        OutlinedTextField(
            command, { command = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(), label = { Text("Command") },
            isError = jsonError != null, supportingText = jsonError?.let { e -> { Text(e) } },
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.Center) {
            Text("Try", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 12.dp))
            EXAMPLES.forEach { x -> Act(x) { command = x } }
        }
    } else {
        OutlinedTextField(
            json, { json = it }, textStyle = CodeStyle, minLines = 4, modifier = Modifier.fillMaxWidth(), label = { Text("Input") },
            isError = jsonError != null, supportingText = { Text(jsonError ?: "JSON, as the model would send it.") },
        )
    }
    Button(onClick = {
        val input: JsonObject
        if (tool == "Bash") {
            if (command.isBlank()) { jsonError = "Type a command to check, for example git push origin main."; return@Button }
            input = buildJsonObject { put("command", command.trim()) }
        } else if (json.isNotBlank()) {
            val (o, err) = parseObject(json, "{\"file_path\": \"/etc/hosts\"}")
            if (o == null) { jsonError = err; return@Button }
            input = o
        } else input = JsonObject(emptyMap())
        jsonError = null
        busy = true
        scope.launch {
            val r = runCatching { hub.api { it.checkTool(tool, input, agent.ifEmpty { null }, mode, cwd) } }
            result = Triple(tool, (input["command"] as? JsonPrimitive)?.contentOrNull ?: tool, r)
            busy = false
        }
    }, enabled = !busy) { Text(if (busy) "Checking" else "Check") }
    result?.let { (t, what, r) -> CheckResult(t, what, r) }
    if (picking) {
        ExtSheet("Tool", null, { picking = false }) {
            val builtin = tools.filter { it.kind == "builtin" }.ifEmpty { null }
            Heading("Built in")
            (builtin?.map { it.name } ?: listOf("Bash")).forEach { n -> ItemRow(n, null, null, mono = true, onClick = { onTool(n); picking = false }) }
            tools.filter { it.kind == "mcp" }.groupBy { it.server ?: it.group }.forEach { (server, ts) ->
                Heading("$server MCP server")
                ts.forEach { x -> ItemRow(x.name, null, null, mono = true, onClick = { onTool(x.name); picking = false }) }
            }
        }
    }
}

@Composable
private fun CheckResult(tool: String, what: String, res: Result<ToolCheckResult>) {
    val c = Conclave.colors
    HorizontalDivider(color = c.rule, modifier = Modifier.padding(top = 12.dp))
    val r = res.getOrElse { e ->
        val m = e.message.orEmpty()
        Text(
            when {
                m.startsWith("unknown tool") -> "$tool is not a tool on this hub. Pick one from the list."
                m.startsWith("unknown agent") -> "$m. Pick an agent from the list."
                else -> "Could not check the call. ${errorText(e)}"
            },
            style = ConclaveType.body, color = c.fault,
        )
        return
    }
    val (word, tone) = when (r.decision) { "allow" -> "Allowed" to c.ok; "ask" -> "Asks first" to c.warn; else -> "Denied" to c.fault }
    Row { Text("$word. ", style = ConclaveType.rowTitle, color = tone); Text(what, style = CodeStyle, color = c.fg) }
    val dangerous = (r.dangerous as? JsonPrimitive)?.takeIf { it.isString }?.content
    KV("Reason", ExtensionWords.sentence(r.reason))
    KV("Rule", r.rule ?: "No rule matched. The mode decides.")
    if (r.rule != null) KV("Defined in", ruleSourceWords(r.ruleSource) ?: "unknown")
    KV(
        "Dangerous command guard",
        if (dangerous != null) "Fired. ${ExtensionWords.sentence(dangerous)} A command like this always asks, even with an allow rule."
        else if (tool == "Bash") "Did not fire." else "Only checks Bash commands.",
    )
    KV("Hooks", if (r.hooks > 0) "${ExtFormat.plural(r.hooks, "PreToolUse hook")} would run first. A hook can still block the call or answer the prompt." else "No PreToolUse hook matches this call.")
}

@Composable
private fun KV(k: String, v: String) {
    Text(k, style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(top = 4.dp))
    Text(v, style = ConclaveType.body, color = Conclave.colors.fg2)
}
