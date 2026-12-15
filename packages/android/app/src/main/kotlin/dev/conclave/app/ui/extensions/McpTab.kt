package dev.conclave.app.ui.extensions

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.McpCallResult
import dev.conclave.client.McpConnectRun
import dev.conclave.client.McpToolDto
import dev.conclave.client.addMcpServer
import dev.conclave.client.callMcpTool
import dev.conclave.client.connectMcp
import dev.conclave.client.disconnectMcpOAuth
import dev.conclave.client.importMcp
import dev.conclave.client.logic.ExtFormat
import dev.conclave.client.logic.McpWords
import dev.conclave.client.logic.StateTone
import dev.conclave.client.mcpConnectPlan
import dev.conclave.client.mcpServers
import dev.conclave.client.mcpTools
import dev.conclave.client.model.McpStatus
import dev.conclave.client.removeMcpServer
import dev.conclave.client.restartMcp
import dev.conclave.client.secrets
import dev.conclave.client.startMcpOAuth
import dev.conclave.client.testMcp
import dev.conclave.client.updateMcpServer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** An MCP server's state in a word (web mcp/StatusWord.tsx). */
internal fun mcpWord(st: McpStatus): Pair<String, StateTone> = when {
    st.status == "connecting" -> "Connecting" to StateTone.SIGNAL
    st.status != "disabled" && st.auth == "needs-auth" -> "not connected" to StateTone.DIM
    st.status == "failed" -> "failed" to StateTone.FAULT
    st.status == "disabled" -> "off" to StateTone.DIM
    else -> "connected" to StateTone.OK
}

private sealed interface TestState {
    data object Busy : TestState
    data class Done(val ok: Boolean, val ms: Long?, val tools: Int?, val error: String?) : TestState
}

/** Extensions > MCP servers (web McpServers.tsx). */
@Composable
internal fun McpTab(hub: HubRepository, say: (String) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val uri = LocalUriHandler.current
    val load = rememberLoad(Unit) { hub.api { it.mcpServers() } }
    val cfgLoad = rememberLoad(load.value) { hub.api { it.config() }.config["mcpServers"] as? JsonObject }
    val servers = cfgLoad.value ?: JsonObject(emptyMap())
    var list by remember { mutableStateOf<List<McpStatus>?>(null) }
    LaunchedEffect(load.value) { load.value?.let { list = it } }
    val tests = remember { mutableStateMapOf<String, TestState>() }
    val restarting = remember { mutableStateMapOf<String, Boolean>() }
    val signing = remember { mutableStateMapOf<String, Boolean>() }
    var form by remember { mutableStateOf<Pair<String?, String>?>(null) }
    var tools by remember { mutableStateOf<String?>(null) }
    var connect by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<String?>(null) }
    var disconnecting by remember { mutableStateOf<String?>(null) }

    // a server that is still connecting is checked again shortly
    val connecting = list?.any { it.status == "connecting" } == true
    LaunchedEffect(connecting) {
        while (connecting) {
            delay(1500)
            load.reload()
        }
    }
    fun patch(st: McpStatus) { list = list?.map { if (it.name == st.name) st else it } }
    fun cfgOf(name: String) = servers[name] as? JsonObject

    fun restart(name: String) = scope.launch {
        restarting[name] = true
        try {
            val st = hub.api { it.restartMcp(name) }
            patch(st)
            tests.remove(name)
            if (st.status == "failed") say("$name still fails to start. ${McpWords.advice(st.error, cfgOf(name))}")
            else say("$name restarted, ${ExtFormat.plural(st.tools, "tool")}.")
        } catch (e: Exception) {
            say(errorText(e))
        } finally {
            restarting[name] = false
        }
    }
    fun test(name: String) = scope.launch {
        tests[name] = TestState.Busy
        tests[name] = try {
            val r = hub.api { it.testMcp(name) }
            load.reload()
            TestState.Done(r.ok, r.ms, r.tools, r.error)
        } catch (e: Exception) {
            TestState.Done(false, null, null, errorText(e))
        }
    }
    // the sign-in opens in the browser and comes back to the hub; reopening this tab reloads
    fun signIn(name: String) = scope.launch {
        signing[name] = true
        try {
            val url = hub.api { it.startMcpOAuth(name) }
            if (!url.startsWith("https://", ignoreCase = true)) say("$name gave a sign-in page that is not https. Conclave did not open it.")
            else {
                uri.openUri(url)
                say("Sign in to $name in the browser, then come back here.")
            }
        } catch (e: Exception) {
            say(errorText(e))
        } finally {
            signing[name] = false
        }
    }
    fun setEnabled(name: String, enabled: Boolean) = scope.launch {
        try {
            patch(hub.api { it.updateMcpServer(name, enabled = enabled) })
            say(if (enabled) "$name is on. The hub starts it now." else "$name is off. Its tools leave new sessions.")
        } catch (e: Exception) {
            say(errorText(e))
        }
    }

    val l = list
    if (l != null && l.isNotEmpty()) {
        val parts = listOfNotNull(
            ExtFormat.plural(l.size, "server"),
            l.count { it.status == "connected" }.takeIf { it > 0 }?.let { "$it connected" },
            l.count { it.status == "failed" && it.auth != "needs-auth" }.takeIf { it > 0 }?.let { "$it failed" },
            l.count { it.status != "disabled" && it.auth == "needs-auth" }.takeIf { it > 0 }?.let { "$it not connected" },
            l.count { it.status == "disabled" }.takeIf { it > 0 }?.let { "$it off" },
        )
        Text(parts.joinToString(", ") + ".", style = ConclaveType.body, color = c.fg2)
    }
    Row(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { form = null to "paste" }) { Text("Paste from another CLI") }
        Button(onClick = { form = null to "form" }) { Text("Add a server") }
    }
    if (load.error != null && l == null) Failed("MCP servers", load.error, load.reload)
    if (l == null && load.error == null) Text("Loading.", style = ConclaveType.meta, color = c.fg3)
    if (l != null && l.isEmpty()) {
        Text(
            "MCP servers give agents extra tools, like your notes in Basic Memory or the Proxmox API. Add one here, or paste the config you already use in Claude Code or Codex.",
            style = ConclaveType.body, color = c.fg2,
        )
    }
    if (!l.isNullOrEmpty()) HorizontalDivider(color = c.rule2)
    l?.forEach { st ->
        val cfg = cfgOf(st.name)
        val own = st.origin != "plugin"
        val off = st.status == "disabled"
        val oauth = (cfg?.get("auth") as? JsonPrimitive)?.contentOrNull == "oauth" && !off
        val needsAuth = oauth && st.auth == "needs-auth"
        val failed = st.status == "failed" && !needsAuth
        val connectLabel = if (signing[st.name] == true) "Opening sign-in" else if (needsAuth && st.error != null) "Reconnect" else if (needsAuth) "Connect" else "Reconnect"
        val t = tests[st.name]
        Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(st.name, style = CodeStyle, color = if (off) c.fg3 else c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                val (word, tone) = mcpWord(st)
                StateWordText(word, tone)
                val items = buildList<Pair<String, (() -> Unit)?>> {
                    if (oauth) {
                        add(connectLabel to { signIn(st.name); Unit })
                        if (!needsAuth) add("Disconnect" to { disconnecting = st.name })
                    }
                    add("Tools" to if (st.status == "connected") ({ tools = st.name }) else null)
                    add("Test" to if (off) null else ({ test(st.name); Unit }))
                    add("Restart" to if (off) null else ({ restart(st.name); Unit }))
                    add("Connect to my CLIs" to { connect = st.name })
                    if (own) {
                        add("Edit" to if (cfg != null) ({ form = st.name to "form" }) else null)
                        add((if (off) "Turn on" else "Turn off") to { setEnabled(st.name, off); Unit })
                        add("Remove" to { removing = st.name })
                    } else add("From plugin ${st.plugin.orEmpty()}, read only" to null)
                }
                MoreMenu("${st.name} actions", items)
            }
            val from = when {
                st.origin == "plugin" && st.plugin != null -> "plugin ${st.plugin}"
                st.origin == "project" -> "this project"
                else -> "your config"
            }
            Text(
                McpWords.transportOf(st, cfg) + (if (st.status == "connected") ", ${ExtFormat.plural(st.tools, "tool")}" else "") + ", from $from",
                style = ConclaveType.meta, color = c.fg3,
            )
            if (cfg != null) Text(McpWords.target(cfg), style = CodeStyle, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (oauth) {
                Text(
                    if (needsAuth) st.error ?: "Not connected. Press Connect and sign in to ${st.name} in your browser." else "Signed in with OAuth. The hub refreshes the sign-in by itself.",
                    style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 6.dp),
                )
                val btn: @Composable () -> Unit = { Text(connectLabel) }
                if (needsAuth) Button(onClick = { signIn(st.name) }, enabled = signing[st.name] != true, content = { btn() })
                else OutlinedButton(onClick = { signIn(st.name) }, enabled = signing[st.name] != true, content = { btn() })
            }
            if (failed) {
                Text(st.error ?: "Failed to start.", style = ConclaveType.body, color = c.fault, modifier = Modifier.padding(top = 6.dp))
                Text(McpWords.advice(st.error, cfg), style = ConclaveType.body, color = c.fg2)
            }
            when (t) {
                TestState.Busy -> Text("Testing", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(top = 6.dp))
                is TestState.Done -> if (t.ok) {
                    Text("Works. ${ExtFormat.plural(t.tools ?: 0, "tool")} in ${ExtFormat.duration(t.ms ?: 0)}.", style = ConclaveType.body, color = c.ok, modifier = Modifier.padding(top = 6.dp))
                } else {
                    Text("Test failed. " + if (failed && t.error == st.error) "Same error as above." else t.error.orEmpty(), style = ConclaveType.body, color = c.fault, modifier = Modifier.padding(top = 6.dp))
                    if (!failed) Text(McpWords.advice(t.error, cfg), style = ConclaveType.body, color = c.fg2)
                }
                null -> Unit
            }
            if (own && off) Act("Turn on") { setEnabled(st.name, true) }
            if (!off && restarting[st.name] == true) Text("Restarting", style = ConclaveType.meta, color = c.fg3)
        }
        HorizontalDivider(color = c.rule2)
    }
    if (!l.isNullOrEmpty()) {
        Text(
            "Tools reach agents as mcp__server__tool. An agent can limit itself to some servers in its editor. Servers in a project .mcp.json are listed in the trust note of Hooks and Tools; Conclave does not start them yet.",
            style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 12.dp),
        )
    }

    form?.let { (name, mode) ->
        ServerFormSheet(hub, name, if (name != null) cfgOf(name) else null, l?.map { it.name } ?: servers.keys.toList(), mode, say, onDismiss = { form = null }, onSaved = { load.reload() })
    }
    tools?.let { ToolsSheet(hub, it) { tools = null } }
    connect?.let { ConnectSheet(hub, it) { connect = null } }
    disconnecting?.let { name ->
        ConfirmDialog(
            title = "Disconnect $name?",
            text = "The hub forgets the sign-in and the tools leave new sessions. The server stays in your list; press Connect to sign in again. To cut access at the source too, remove Conclave in the app's own connection settings.",
            confirmLabel = "Disconnect",
            onConfirm = {
                disconnecting = null
                scope.launch {
                    try {
                        patch(hub.api { it.disconnectMcpOAuth(name) })
                        say("$name is disconnected. The hub forgot its sign-in.")
                    } catch (e: Exception) {
                        say(errorText(e))
                    }
                }
            },
            onDismiss = { disconnecting = null },
        )
    }
    removing?.let { name ->
        ConfirmDialog(
            title = "Remove $name?",
            text = "It stops on the hub and its tools leave every session. Permission rules that name mcp__${name}__ stay until you remove them.",
            confirmLabel = "Remove",
            destructive = true,
            onConfirm = {
                removing = null
                scope.launch {
                    try {
                        hub.api { it.removeMcpServer(name) }
                        list = list?.filter { it.name != name }
                        say("$name removed.")
                    } catch (e: Exception) {
                        say(errorText(e))
                    }
                }
            },
            onDismiss = { removing = null },
        )
    }
}

private data class Format(val value: String, val label: String, val file: String, val example: String)

private val FORMATS = listOf(
    Format("claude", "Claude Code", ".mcp.json or ~/.claude.json", "{\n  \"mcpServers\": {\n    \"memory\": { \"command\": \"uvx\", \"args\": [\"basic-memory\", \"mcp\"] }\n  }\n}"),
    Format("codex", "Codex", "~/.codex/config.toml", "[mcp_servers.memory]\ncommand = \"uvx\"\nargs = [\"basic-memory\", \"mcp\"]"),
    Format("opencode", "OpenCode", "opencode.json", "{\n  \"mcp\": {\n    \"memory\": { \"type\": \"local\", \"command\": [\"uvx\", \"basic-memory\", \"mcp\"] }\n  }\n}"),
    Format("gemini", "Gemini CLI", "~/.gemini/settings.json", "{\n  \"mcpServers\": {\n    \"memory\": { \"command\": \"uvx\", \"args\": [\"basic-memory\", \"mcp\"] }\n  }\n}"),
)

private fun JsonObject.s(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.pairs(k: String): List<Pair<String, String>> = (this[k] as? JsonObject)?.map { (n, v) -> n to ((v as? JsonPrimitive)?.contentOrNull ?: v.toString()) }.orEmpty()

/** Add or edit a server: a form, or "Paste from another CLI" previewed through importMcp (web mcp/ServerForm.tsx). */
@Composable
private fun ServerFormSheet(hub: HubRepository, name: String?, cfg: JsonObject?, taken: List<String>, startMode: String, say: (String) -> Unit, onDismiss: () -> Unit, onSaved: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf(if (name != null) "form" else startMode) }
    var n by remember { mutableStateOf(name.orEmpty()) }
    var kind by remember { mutableStateOf(if (cfg?.s("url") != null) (if (cfg.s("type") == "sse") "sse" else "http") else "stdio") }
    var cmd by remember { mutableStateOf(cfg?.takeIf { it.s("command") != null }?.let { McpWords.joinCommand(it) }.orEmpty()) }
    var url by remember { mutableStateOf(cfg?.s("url").orEmpty()) }
    val env = remember { mutableStateListOf<Pair<String, String>>().apply { addAll(cfg?.pairs("env").orEmpty()) } }
    val headers = remember { mutableStateListOf<Pair<String, String>>().apply { addAll(cfg?.pairs("headers").orEmpty()) } }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var format by remember { mutableStateOf("claude") }
    var text by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<Map<String, JsonObject>?>(null) }
    val picked = remember { mutableStateMapOf<String, Boolean>() }
    val saved = rememberLoad(Unit) { hub.api { it.secrets(true) }.map { s -> s.name } }

    val slug = n.trim()
    val nameErr = if (name == null && slug.isNotEmpty()) {
        if (!McpWords.SERVER_NAME.matches(slug)) "Use 1 to 64 letters, digits, dashes and underscores."
        else if (slug in taken) "$slug already exists. Edit that one, or pick another name." else null
    } else null
    val urlErr = if (kind != "stdio" && url.isNotBlank() && !Regex("^https?://").containsMatchIn(url.trim())) "The URL must start with http:// or https://." else null
    val ready = slug.isNotEmpty() && nameErr == null && urlErr == null && (if (kind == "stdio") cmd.isNotBlank() else url.isNotBlank())
    val missing = saved.value?.let { McpWords.missingSecrets(if (kind == "stdio") listOf(cmd) + env.map { it.second } else listOf(url) + headers.map { it.second }, it) }.orEmpty()

    fun build(): JsonObject = buildJsonObject {
        fun vars(rows: List<Pair<String, String>>) = rows.filter { it.first.isNotBlank() }.associate { it.first.trim() to it.second }
        if (kind == "stdio") {
            val parts = McpWords.splitCommand(cmd)
            put("command", parts.firstOrNull().orEmpty())
            if (parts.size > 1) put("args", JsonArray(parts.drop(1).map(::JsonPrimitive)))
            vars(env).takeIf { it.isNotEmpty() }?.let { put("env", JsonObject(it.mapValues { e -> JsonPrimitive(e.value) })) }
        } else {
            put("type", kind)
            put("url", url.trim())
            vars(headers).takeIf { it.isNotEmpty() }?.let { put("headers", JsonObject(it.mapValues { e -> JsonPrimitive(e.value) })) }
        }
        if ((cfg?.get("enabled") as? JsonPrimitive)?.contentOrNull == "false") put("enabled", false)
        cfg?.get("tools")?.let { put("tools", it) }
    }
    fun saveForm() = scope.launch {
        busy = true
        error = null
        try {
            if (name != null) hub.api { it.updateMcpServer(name, config = build()) } else hub.api { it.addMcpServer(slug, build()) }
            say("$slug saved. The hub connects to it now.")
            onSaved()
            onDismiss()
        } catch (e: Exception) {
            error = errorText(e)
        } finally {
            busy = false
        }
    }
    val fmt = FORMATS.first { it.value == format }
    fun readPaste() = scope.launch {
        busy = true
        error = null
        preview = null
        try {
            val r = hub.api { it.importMcp(format, text) }
            preview = r
            picked.clear()
            r.keys.forEach { picked[it] = it !in taken }
        } catch (e: Exception) {
            error = "${errorText(e)} Check that you pasted the whole file in the ${fmt.label} format."
        } finally {
            busy = false
        }
    }
    val chosen = preview?.keys?.filter { picked[it] == true && it !in taken }.orEmpty()
    fun addPicked() = scope.launch {
        val p = preview ?: return@launch
        busy = true
        error = null
        val failed = mutableListOf<String>()
        for (k in chosen) {
            try {
                hub.api { it.addMcpServer(k, p.getValue(k)) }
            } catch (e: Exception) {
                failed += "$k: ${errorText(e)}"
            }
        }
        busy = false
        val added = chosen.size - failed.size
        if (added > 0) {
            say("Added ${ExtFormat.plural(added, "server")}. The hub connects to them now.")
            onSaved()
        }
        if (failed.isNotEmpty()) error = "Could not add ${failed.joinToString(" ")}" else onDismiss()
    }

    ExtSheet(
        if (name != null) "Edit $name" else "Add an MCP server",
        if (name != null) "Saved in ~/.conclave/config.json. The server restarts with the new settings." else "Saved in ~/.conclave/config.json and started on the hub.",
        onDismiss,
    ) {
        if (name == null) Segmented(mode, listOf("form" to "Fill in", "paste" to "Paste from another CLI"), { mode = it; error = null }, Modifier.fillMaxWidth())
        if (mode == "form") {
            OutlinedTextField(
                n, { n = it }, enabled = name == null, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(),
                label = { Text("Name") }, placeholder = { Text("basic-memory") }, isError = nameErr != null,
                supportingText = { Text(nameErr ?: if (name == null) "Its tools reach agents as mcp__${slug.ifEmpty { "name" }}__tool." else "") },
            )
            Text("Transport", style = ConclaveType.meta, color = c.fg2)
            Segmented(kind, listOf("stdio" to "Command", "http" to "HTTP", "sse" to "SSE"), { kind = it }, Modifier.fillMaxWidth())
            if (kind == "stdio") {
                OutlinedTextField(
                    cmd, { cmd = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(),
                    label = { Text("Command and arguments") }, placeholder = { Text("uvx basic-memory mcp") },
                    supportingText = { Text("Runs on the hub. Quote arguments that contain spaces.") },
                )
                Pairs("Environment", env, "GITHUB_TOKEN", "Add a variable")
            } else {
                OutlinedTextField(
                    url, { url = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(), label = { Text("URL") },
                    placeholder = { Text(if (kind == "sse") "http://ha.lan:8123/mcp_server/sse" else "https://api.githubcopilot.com/mcp/") },
                    isError = urlErr != null, supportingText = urlErr?.let { e -> { Text(e) } },
                )
                Pairs("Headers", headers, "Authorization", "Add a header")
            }
            Text(
                "Keep secrets out of the config: \${env:NAME} reads a variable on the hub, \${secret:name} reads a secret saved in Settings, Secrets.",
                style = ConclaveType.meta, color = c.fg3,
            )
            if (missing.isNotEmpty()) {
                Text(
                    "Missing. No secret called ${missing.joinToString(", ")} is saved yet, so the server gets an empty value. Add it in Settings, Secrets.",
                    style = ConclaveType.meta, color = c.warn,
                )
            }
            Button(onClick = { saveForm() }, enabled = ready && !busy) { Text(if (busy) "Saving" else "Save") }
        } else {
            Text("Format", style = ConclaveType.meta, color = c.fg2)
            FORMATS.forEach { f ->
                Row(Modifier.fillMaxWidth().clickable { format = f.value; preview = null }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(f.label, style = ConclaveType.body, color = c.fg)
                        Text(f.file, style = CodeStyle, color = c.fg3)
                    }
                    if (f.value == format) Text("✓", color = c.fg)
                }
            }
            Text("Paste the file, or just its servers part. From ${fmt.file}.", style = ConclaveType.meta, color = c.fg3)
            OutlinedTextField(
                text, { text = it; preview = null }, textStyle = CodeStyle, minLines = 7, modifier = Modifier.fillMaxWidth(),
                label = { Text("Config") }, placeholder = { Text(fmt.example, style = CodeStyle) },
            )
            preview?.let { p ->
                Heading("What will be added", chosen.size.toString())
                if (p.isEmpty()) Text("No servers found in that text. Paste the part with mcpServers, mcp or [mcp_servers.name].", style = ConclaveType.body, color = c.fg2)
                p.forEach { (k, sc) ->
                    val exists = k in taken
                    val keys = (sc["env"] as? JsonObject ?: sc["headers"] as? JsonObject)?.keys.orEmpty()
                    Row(verticalAlignment = Alignment.Top) {
                        Checkbox(checked = picked[k] == true && !exists, onCheckedChange = { picked[k] = it }, enabled = !exists)
                        Column(Modifier.weight(1f).padding(top = 12.dp)) {
                            Text(k, style = CodeStyle, color = c.fg)
                            if (exists) Text("A server with this name exists, so it is skipped.", style = ConclaveType.meta, color = c.warn)
                            Text(
                                (if (sc.s("url") != null) (if (sc.s("type") == "sse") "sse" else "http") else "stdio") + ", " + McpWords.target(sc) +
                                    (if (keys.isNotEmpty()) ", ${if (sc["env"] != null) "env" else "headers"} ${keys.joinToString(", ")}" else "") +
                                    (if (sc.s("enabled") == "false") ", off" else ""),
                                style = ConclaveType.meta, color = c.fg3,
                            )
                        }
                    }
                }
                Button(onClick = { addPicked() }, enabled = chosen.isNotEmpty() && !busy) { Text(if (busy) "Adding" else if (chosen.isNotEmpty()) "Add ${ExtFormat.plural(chosen.size, "server")}" else "Add") }
            } ?: Button(onClick = { readPaste() }, enabled = text.isNotBlank() && !busy) { Text(if (busy) "Reading" else "Preview") }
        }
        error?.let { Text("Failed. $it", style = ConclaveType.body, color = c.fault) }
    }
}

@Composable
private fun Pairs(label: String, rows: MutableList<Pair<String, String>>, keyHint: String, addLabel: String) {
    Text(label, style = ConclaveType.meta, color = Conclave.colors.fg2)
    rows.forEachIndexed { i, (k, v) ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(k, { rows[i] = it to rows[i].second }, singleLine = true, textStyle = CodeStyle, placeholder = { Text(keyHint) }, modifier = Modifier.weight(0.4f))
            Spacer(Modifier.width(6.dp))
            OutlinedTextField(v, { rows[i] = rows[i].first to it }, singleLine = true, textStyle = CodeStyle, placeholder = { Text("\${secret:name}") }, modifier = Modifier.weight(0.6f))
            Act("Remove") { rows.removeAt(i) }
        }
    }
    Act(addLabel) { rows.add("" to "") }
}

private fun resultText(r: McpCallResult): String = when (val content = r.content) {
    null -> ""
    is JsonPrimitive -> content.contentOrNull.orEmpty()
    is JsonArray -> content.joinToString("\n") { item ->
        val o = item as? JsonObject
        if (o?.s("type") == "text") o.s("text").orEmpty() else "[${o?.s("type") ?: "?"}]"
    }
    else -> content.toString()
}

/** One server's tools, each with its schema and Try (web mcp/ToolsDrawer.tsx). */
@Composable
private fun ToolsSheet(hub: HubRepository, server: String, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val tools = rememberLoad(server) { hub.api { it.mcpTools(server) } }
    var q by remember { mutableStateOf("") }
    var open by remember { mutableStateOf<String?>(null) }
    val list = tools.value
    val ro = list?.count { it.readOnly } ?: 0
    ExtSheet("Tools, $server", list?.let { "${ExtFormat.plural(it.size, "tool")}, $ro read only. Agents see them as mcp__${server}__<tool>." }, onDismiss) {
        tools.error?.let { Text("Failed. $it Restart the server, then open its tools again.", style = ConclaveType.body, color = c.fault) }
        if (list == null && tools.error == null) Text("Loading.", style = ConclaveType.meta, color = c.fg3)
        if (list != null && list.size > 8) OutlinedTextField(q, { q = it }, singleLine = true, placeholder = { Text("Filter tools") }, modifier = Modifier.fillMaxWidth())
        if (list != null && list.isEmpty()) Text("This server offers no tools.", style = ConclaveType.body, color = c.fg2)
        list?.filter { q.isBlank() || "${it.name} ${it.description.orEmpty()}".lowercase().contains(q.trim().lowercase()) }?.forEach { t ->
            ToolRow(hub, server, t, open == t.name) { open = if (open == t.name) null else t.name }
            HorizontalDivider(color = c.rule2)
        }
    }
}

@Composable
private fun ToolRow(hub: HubRepository, server: String, tool: McpToolDto, open: Boolean, onToggle: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var args by remember(tool.name) { mutableStateOf(McpWords.argsTemplate(tool.inputSchema)) }
    var busy by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<McpCallResult?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val (parsed, parseErr) = parseObject(args, "{ \"query\": \"pbs\" }")
    fun run() = scope.launch {
        val a = parsed ?: return@launch
        busy = true
        error = null
        result = null
        try {
            result = hub.api { it.callMcpTool(server, tool.name, a) }
        } catch (e: Exception) {
            error = errorText(e)
        } finally {
            busy = false
        }
    }
    Column(Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(vertical = 10.dp)) {
        Row {
            Text(tool.name, style = CodeStyle, color = c.fg, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (tool.readOnly) "read only" else "can change things", style = ConclaveType.meta, color = if (tool.readOnly) c.fg3 else c.fg2)
        }
        tool.description?.let { Text(it, style = ConclaveType.body, color = c.fg2, maxLines = if (open) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis) }
    }
    if (!open) return
    Text(tool.fullName, style = CodeStyle, color = c.fg3)
    Text("Input schema", style = ConclaveType.meta, color = c.fg3)
    CodeBox(pretty(tool.inputSchema ?: buildJsonObject { put("type", "object") }), maxLines = 14)
    OutlinedTextField(
        args, { args = it }, textStyle = CodeStyle, minLines = 3, modifier = Modifier.fillMaxWidth(), label = { Text("Arguments") },
        isError = parseErr != null, supportingText = parseErr?.let { e -> { Text(e) } },
    )
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedButton(onClick = { if (tool.readOnly) run() else confirm = true }, enabled = parsed != null && !busy) { Text(if (busy) "Running" else "Try") }
        Text(if (tool.readOnly) "Runs on the server now." else "Asks first: this tool can change things.", style = ConclaveType.meta, color = c.fg3)
    }
    error?.let { Text("Failed. $it", style = ConclaveType.body, color = c.fault) }
    result?.let { r ->
        Text(if (r.isError) "The tool returned an error" else "Result", style = ConclaveType.meta, color = if (r.isError) c.fault else c.fg3)
        CodeBox(resultText(r).ifEmpty { "(empty)" }, wrap = true, maxLines = 18)
    }
    if (confirm) {
        ConfirmDialog(
            title = "Run ${tool.name} on $server?",
            text = "It is not marked read only, so it may change things on the server.",
            confirmLabel = "Run it",
            onConfirm = { confirm = false; run() },
            onDismiss = { confirm = false },
            extra = { CodeBox(pretty(parsed), modifier = Modifier.padding(top = 8.dp)) },
        )
    }
}

private val CLI_LABEL = mapOf("claude" to "Claude Code", "codex" to "Codex", "opencode" to "OpenCode", "gemini" to "Gemini CLI")

/** Add one server to the owner's CLIs on a device (web mcp/ConnectDrawer.tsx). */
@Composable
private fun ConnectSheet(hub: HubRepository, server: String, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val sorted = remember(devices) { devices.sortedWith(compareByDescending<dev.conclave.client.model.Device> { it.online }.thenBy { if (it.id == "local") 0 else 1 }.thenBy { it.name }) }
    var device by remember { mutableStateOf("local") }
    val steps = rememberLoad(server) { hub.api { it.mcpConnectPlan(server) } }
    val dev = devices.firstOrNull { it.id == device }
    val clis = dev?.info?.clis.orEmpty()
    val picked = remember { mutableStateMapOf<String, Boolean>() }
    var confirm by remember { mutableStateOf(false) }
    var running by remember { mutableStateOf(false) }
    var results by remember { mutableStateOf<List<McpConnectRun>?>(null) }
    var runError by remember { mutableStateOf<String?>(null) }
    // pre-check the CLIs that have a command and are installed on the device
    LaunchedEffect(steps.value, device) {
        steps.value?.forEach { s -> picked[s.cli] = s.command != null && clis[s.cli] != null }
        results = null
    }
    val chosen = steps.value.orEmpty().filter { picked[it.cli] == true }.map { it.cli }
    val devName = dev?.name ?: device
    ExtSheet("Connect $server to my CLIs", "Each CLI keeps its own MCP list. These steps add this server to them at user scope.", onDismiss) {
        steps.error?.let { Text("Failed. $it", style = ConclaveType.body, color = c.fault) }
        val list = steps.value ?: return@ExtSheet
        Text("Run on", style = ConclaveType.meta, color = c.fg2)
        sorted.forEach { d ->
            Row(Modifier.fillMaxWidth().clickable(enabled = d.online) { device = d.id }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(d.name, style = ConclaveType.body, color = if (d.online) c.fg else c.fg3, modifier = Modifier.weight(1f))
                Text(if (!d.online) "offline" else if (d.id == "local") "hub" else "", style = ConclaveType.meta, color = c.fg3)
                if (d.id == device) Text("  ✓", color = c.fg)
            }
        }
        if (dev != null && !dev.online) Text("${dev.name} is offline. Pick another device, or copy the commands.", style = ConclaveType.meta, color = c.warn)
        list.forEach { s ->
            HorizontalDivider(color = c.rule2)
            val r = results?.firstOrNull { it.cli == s.cli }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(CLI_LABEL[s.cli] ?: s.cli, style = ConclaveType.rowTitle, color = c.fg)
                    Text(clis[s.cli]?.let { "$it on $devName" } ?: "not installed on $devName", style = ConclaveType.meta, color = c.fg3)
                }
                if (s.command != null) {
                    Text("Run", style = ConclaveType.meta, color = c.fg2)
                    Checkbox(checked = picked[s.cli] == true, onCheckedChange = { picked[s.cli] = it })
                }
            }
            if (s.command != null) CodeBox(s.command!!, wrap = true)
            else Text("${CLI_LABEL[s.cli] ?: s.cli} has no command for this. Paste the snippet into its file.", style = ConclaveType.body, color = c.fg2)
            Text(s.file, style = CodeStyle, color = c.fg3)
            CodeBox(s.snippet, maxLines = 12)
            s.note?.let { Text(it, style = ConclaveType.meta, color = c.fg2) }
            if (r != null) {
                if (r.skipped != null) Text("Skipped: ${r.skipped}.", style = ConclaveType.meta, color = c.fg3)
                else {
                    Text("${if (r.exitCode == 0) "Done" else "Failed"}, exit ${r.exitCode ?: "none"}", style = ConclaveType.body, color = if (r.exitCode == 0) c.ok else c.fault)
                    if (r.stdout.isNotBlank()) CodeBox(r.stdout.trim(), wrap = true, maxLines = 8)
                    if (r.stderr.isNotBlank()) CodeBox(r.stderr.trim(), wrap = true, maxLines = 8)
                }
            }
        }
        runError?.let { Text("Failed. $it", style = ConclaveType.body, color = c.fault) }
        Button(onClick = { confirm = true }, enabled = chosen.isNotEmpty() && dev?.online == true && !running) {
            Text(if (running) "Running" else if (chosen.isNotEmpty()) "Run on $devName" else "Pick a CLI to run")
        }
    }
    if (confirm) {
        ConfirmDialog(
            title = "Run ${ExtFormat.plural(chosen.size, "command")} on $devName?",
            text = "This changes the MCP settings of ${chosen.joinToString(" and ") { CLI_LABEL[it] ?: it }} on $devName. If $server is already there, that CLI may say so and leave it as it is.",
            confirmLabel = "Run",
            onConfirm = {
                confirm = false
                scope.launch {
                    running = true
                    runError = null
                    try {
                        results = hub.api { it.connectMcp(server, device, chosen) }
                    } catch (e: Exception) {
                        runError = errorText(e)
                    } finally {
                        running = false
                    }
                }
            },
            onDismiss = { confirm = false },
        )
    }
}
