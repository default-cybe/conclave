package dev.conclave.app.ui.memory

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Button
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.KeyValue
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.addMemoryConnection
import dev.conclave.client.clearImportedMemory
import dev.conclave.client.exportMemory
import dev.conclave.client.exportMemoryTo
import dev.conclave.client.importMemoryFiles
import dev.conclave.client.logic.MemoryConnectionForm
import dev.conclave.client.logic.MemoryConnectionWords
import dev.conclave.client.logic.MemoryFileWords
import dev.conclave.client.mcpServerSnippets
import dev.conclave.client.memoryConnectionPresets
import dev.conclave.client.memoryConnections
import dev.conclave.client.model.McpServerSnippets
import dev.conclave.client.model.MemoryConnection
import dev.conclave.client.model.MemoryConnectionPreset
import dev.conclave.client.model.MemoryConnectionTest
import dev.conclave.client.model.MemoryExport
import dev.conclave.client.model.MemoryFileImport
import dev.conclave.client.removeMemoryConnection
import dev.conclave.client.syncMemoryConnection
import dev.conclave.client.testMemoryConnection
import dev.conclave.client.testMemoryConnectionConfig
import dev.conclave.client.updateMemoryConnection
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.io.File
import java.text.DateFormat

// Memory > Connections, Share and Import & export (web Connections.tsx, ConnectionForm.tsx,
// Share.tsx, ImportExport.tsx; iPad MemoryConnectionsView, MemoryConnectionAdd, MemoryFilesView).

@Composable
private fun Hint(text: String, color: androidx.compose.ui.graphics.Color = Conclave.colors.fg3) =
    Text(text, style = MaterialTheme.typography.bodySmall, color = color)

@Composable
private fun Scroll(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) { content() }
}

/** Copy a snippet to the clipboard. */
private fun copy(ctx: Context, text: String) {
    (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Conclave", text))
}

@Composable
private fun Snippet(text: String) {
    val ctx = LocalContext.current
    var copied by remember(text) { mutableStateOf(false) }
    Column(horizontalAlignment = Alignment.End) {
        TextButton(onClick = { copy(ctx, text); copied = true }) { Text(if (copied) "Copied" else "Copy") }
        CodeBox(text, wrap = true)
    }
}

@Composable
private fun toneColor(t: MemoryConnectionWords.Tone) = when (t) {
    MemoryConnectionWords.Tone.OK -> Conclave.colors.ok
    MemoryConnectionWords.Tone.FAULT -> Conclave.colors.fault
    MemoryConnectionWords.Tone.WARN -> Conclave.colors.warn
    MemoryConnectionWords.Tone.DIM -> Conclave.colors.fg3
}

// ------------------------------------------------------------------ Connections

@Composable
fun MemoryConnectionsTab() {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<MemoryConnection>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    val load: () -> Unit = {
        scope.launch {
            try {
                list = hub.api { it.memoryConnections() }
                error = null
            } catch (e: Exception) {
                error = errorText(e)
            }
        }
    }
    LaunchedEffect(Unit) { load() }
    Scroll {
        Text("Connections are other memory stores. Every session searches them along with Conclave's own notes, and new notes go where each mode says.", style = MaterialTheme.typography.bodyMedium, color = Conclave.colors.fg2)
        OutlinedButton(onClick = { adding = true }) { Text("Add a connection") }
        error?.let { ErrorBanner(it, onRetry = load) }
        val l = list
        when {
            l == null && error == null -> Hint("Loading")
            l != null && l.isEmpty() -> Hint("No connections yet. Notes stay in Conclave's own store. Add Basic Memory, mem0, Cognee or an MCP memory server with Add a connection.")
            l != null -> l.forEachIndexed { i, c ->
                if (i > 0) HorizontalDivider(color = Conclave.colors.rule)
                ConnectionRow(c, open == c.id, toggle = { open = if (open == c.id) null else c.id }) { updated ->
                    list = if (updated == null) list?.filterNot { it.id == c.id } else list?.map { if (it.id == c.id) updated else it }
                    load()
                }
            }
        }
    }
    if (adding) {
        ConnectionAddDialog(onDismiss = { adding = false }) { c ->
            adding = false
            list = list.orEmpty() + c
            open = c.id
            load()
        }
    }
}

@Composable
private fun ConnectionRow(c: MemoryConnection, open: Boolean, toggle: () -> Unit, changed: (MemoryConnection?) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    var steps by remember { mutableStateOf<List<MemoryConnectionTest.Step>>(emptyList()) }
    var editing by remember { mutableStateOf(false) }
    var clearing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val state = MemoryConnectionWords.state(c.status, System.currentTimeMillis())

    // one action at a time; its outcome (or the hub's error) shows under the buttons
    fun run(name: String, f: suspend () -> String?) {
        busy = name
        result = null
        failed = false
        if (name == "test") steps = emptyList()
        scope.launch {
            try {
                result = f()
            } catch (e: Exception) {
                result = errorText(e)
                failed = true
            }
            busy = null
            if (name == "sync" || name == "clear") changed(c)
        }
    }

    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth().clickable(onClick = toggle), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(c.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Hint("${MemoryConnectionWords.typeName(c.type)}, ${MemoryConnectionWords.mode(c.mode).second}")
            }
            Text(state.word, style = MaterialTheme.typography.labelLarge, color = toneColor(state.tone))
        }
        if (open) {
            val where = MemoryConnectionWords.whereOf(c)
            KeyValue("Where", where.ifEmpty { "not set" })
            KeyValue("Can", MemoryConnectionWords.capabilities(c.capabilities))
            KeyValue("Imported", "${c.status.imported} notes")
            ((c.status.lastSync?.get("at") as? JsonPrimitive)?.doubleOrNull)?.let {
                KeyValue("Last sync", DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(it.toLong()))
            }
            state.detail?.let { Hint(it, Conclave.colors.fault) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("On", Modifier.weight(1f))
                Switch(checked = c.enabled, enabled = busy == null, onCheckedChange = { v ->
                    run("toggle") {
                        changed(hub.api { it.updateMemoryConnection(c.id, JsonObject(mapOf("enabled" to JsonPrimitive(v)))) })
                        null
                    }
                })
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(enabled = busy == null, onClick = {
                    run("test") {
                        val r = hub.api { it.testMemoryConnection(c.id) }
                        steps = r.steps
                        if (r.ok) "Works, ${r.latencyMs} ms." else listOfNotNull(r.error, r.hint).joinToString(" ")
                    }
                }) { Text(if (busy == "test") "Testing" else "Test") }
                OutlinedButton(enabled = busy == null && c.enabled, onClick = {
                    run("sync") { "Synced: ${MemoryConnectionWords.sync(hub.api { it.syncMemoryConnection(c.id) })}." }
                }) { Text(if (busy == "sync") "Syncing" else "Sync now") }
                OutlinedButton(onClick = { editing = true }) { Text("Edit") }
                if (c.status.imported > 0) TextButton(onClick = { clearing = true }) { Text("Clear imported notes") }
                TextButton(onClick = { removing = true }) { Text("Remove", color = Conclave.colors.fault) }
            }
            steps.forEach { s -> Hint((if (s.ok) "\u2713 " else "\u2717 ") + (s.detail?.let { "${s.step}: $it" } ?: s.step), if (s.ok) Conclave.colors.fg2 else Conclave.colors.fault) }
            result?.let { Hint(it, if (failed) Conclave.colors.fault else Conclave.colors.fg2) }
        }
    }
    if (editing) ConnectionEditDialog(c, onDismiss = { editing = false }) { editing = false; changed(it) }
    if (clearing) {
        ConfirmDialog(
            title = "Clear the ${c.status.imported} notes imported from ${c.name}?",
            text = "The next sync brings them back unless you turn the connection off.",
            confirmLabel = "Clear imported notes",
            destructive = true,
            onConfirm = { clearing = false; run("clear") { hub.api { it.clearImportedMemory(c.id) }; "Imported notes cleared." } },
            onDismiss = { clearing = false },
        )
    }
    if (removing) {
        AlertDialog(
            onDismissRequest = { removing = false },
            title = { Text("Remove ${c.name}?") },
            text = { Text("Sessions stop searching it. The store itself is not touched.") },
            confirmButton = {
                TextButton(onClick = {
                    removing = false
                    run("remove") { hub.api { it.removeMemoryConnection(c.id, keepImported = false) }; changed(null); null }
                }) { Text("Remove and delete its imported notes", color = Conclave.colors.fault) }
            },
            dismissButton = {
                TextButton(onClick = {
                    removing = false
                    run("remove") { hub.api { it.removeMemoryConnection(c.id, keepImported = true) }; changed(null); null }
                }) { Text("Remove, keep imported notes") }
            },
        )
    }
}

/** Edit: name, mode, search and the store's text settings. Credentials show masked and keep their saved value unless replaced. */
@Composable
private fun ConnectionEditDialog(c: MemoryConnection, onDismiss: () -> Unit, saved: (MemoryConnection) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(c.name) }
    var mode by remember { mutableStateOf(c.mode) }
    var search by remember { mutableStateOf(c.search) }
    val fields = remember {
        mutableStateMapOf<String, String>().apply {
            c.options.entries.sortedBy { it.key }.forEach { (k, v) -> (v as? JsonPrimitive)?.takeIf { it.isString }?.let { put(k, it.content) } }
        }
    }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit ${c.name}") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true)
                Segmented(mode, MemoryConnectionWords.MODES.map { it to MemoryConnectionWords.mode(it).first }, { mode = it })
                Hint(MemoryConnectionWords.mode(mode).second)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Search it in every session", Modifier.weight(1f))
                    Switch(search, { search = it })
                }
                fields.keys.sorted().forEach { k -> OutlinedTextField(fields[k].orEmpty(), { fields[k] = it }, label = { Text(k) }, singleLine = true) }
                error?.let { Hint(it, Conclave.colors.fault) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && name.isNotBlank(), onClick = {
                busy = true
                val options = c.options.toMutableMap().apply { fields.forEach { (k, v) -> put(k, JsonPrimitive(v)) } }
                val patch = JsonObject(mapOf("name" to JsonPrimitive(name.trim()), "mode" to JsonPrimitive(mode), "search" to JsonPrimitive(search), "options" to JsonObject(options)))
                scope.launch {
                    try {
                        saved(hub.api { it.updateMemoryConnection(c.id, patch) })
                    } catch (e: Exception) {
                        error = errorText(e)
                    }
                    busy = false
                }
            }) { Text(if (busy) "Saving" else "Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Add a connection: pick a store type, fill its fields, pick a mode, Test the unsaved form, then Add connection. */
@Composable
private fun ConnectionAddDialog(onDismiss: () -> Unit, added: (MemoryConnection) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var presets by remember { mutableStateOf<List<MemoryConnectionPreset>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var preset by remember { mutableStateOf<MemoryConnectionPreset?>(null) }
    var name by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("mirror") }
    var search by remember { mutableStateOf(true) }
    var timeout by remember { mutableStateOf("") }
    val values = remember { mutableStateMapOf<String, String>() }
    var tried by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var test by remember { mutableStateOf<MemoryConnectionTest?>(null) }
    var testError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var saveError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            presets = hub.api { it.memoryConnectionPresets() }
        } catch (e: Exception) {
            loadError = errorText(e)
        }
    }
    val p = preset
    val built = p?.let { MemoryConnectionForm.build(it, name, mode, search, timeout, values.toMap()) }
    LaunchedEffect(built?.first) { test = null; testError = null }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add a connection") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Hint("Search another memory store from every session.")
                loadError?.let { Hint("Could not load the store types: $it", Conclave.colors.fault) }
                if (p == null) {
                    presets?.forEach { pr ->
                        Column(Modifier.fillMaxWidth().clickable {
                            preset = pr
                            val s = MemoryConnectionForm.start(pr)
                            name = s.name; mode = s.mode; search = s.search; timeout = s.timeout
                            values.clear(); values.putAll(s.values)
                            tried = false; saveError = null
                        }.padding(vertical = 6.dp)) {
                            Text(pr.label, style = MaterialTheme.typography.bodyLarge)
                            Hint(pr.description)
                        }
                    } ?: if (loadError == null) Hint("Loading") else Unit
                } else if (built != null) {
                    val (input, errors) = built
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(p.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                        TextButton(onClick = { preset = null }) { Text("Change") }
                    }
                    OutlinedTextField(name, { name = it }, label = { Text("Name") }, placeholder = { Text(MemoryConnectionWords.typeName(p.type)) }, singleLine = true, supportingText = { Text("Shown in lists and in notes it imports.") })
                    MemoryConnectionForm.fields(p).forEach { f ->
                        val info = MemoryConnectionForm.info(f.key, p.type)
                        val multi = info.kind in setOf(MemoryConnectionForm.Kind.HEADERS, MemoryConnectionForm.Kind.ENV, MemoryConnectionForm.Kind.JSON)
                        val err = if (tried) errors[f.key] else null
                        OutlinedTextField(
                            values[f.key].orEmpty(), { values[f.key] = it },
                            label = { Text(info.label + if (f.optional) " (optional)" else "") },
                            placeholder = { Text(info.placeholder) },
                            singleLine = !multi, minLines = if (multi) 3 else 1,
                            isError = err != null,
                            supportingText = { Text(err ?: info.help) },
                            visualTransformation = if (info.kind == MemoryConnectionForm.Kind.SECRET) PasswordVisualTransformation() else VisualTransformation.None,
                        )
                    }
                    Segmented(mode, MemoryConnectionWords.MODES.map { it to MemoryConnectionWords.mode(it).first }, { mode = it })
                    if (MemoryConnectionForm.readOnly(input) && mode != "read") {
                        Hint("Without a write tool this store can only be read. Pick Read, or name a write tool.", Conclave.colors.fault)
                    } else {
                        Hint(MemoryConnectionWords.mode(mode).second)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Search it on every recall")
                            Hint(if (search) "A slow or broken store is skipped without delaying the answer." else "Sessions use the notes a sync imported instead.")
                        }
                        Switch(search, { search = it })
                    }
                    if (search) {
                        OutlinedTextField(
                            timeout, { v -> timeout = v.filter { it.isDigit() } },
                            label = { Text("Wait at most (ms)") }, placeholder = { Text("2500") }, singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            isError = tried && errors["timeoutMs"] != null,
                            supportingText = { Text((if (tried) errors["timeoutMs"] else null) ?: "Per search. Cognee and remote stores need more than the default 2500.") },
                        )
                    }
                    SectionHeader("Test")
                    Hint("Connects, lists the tools and runs a harmless search. Nothing is saved.", Conclave.colors.fg2)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedButton(enabled = !testing, onClick = {
                            tried = true
                            if (errors.isEmpty()) {
                                testing = true; test = null; testError = null
                                scope.launch {
                                    try { test = hub.api { it.testMemoryConnectionConfig(input) } } catch (e: Exception) { testError = errorText(e) }
                                    testing = false
                                }
                            }
                        }) { Text(if (testing) "Testing" else "Test") }
                        val t = test
                        val words = when {
                            testing -> "Testing"
                            t != null -> if (t.ok) "Works, ${t.latencyMs} ms" else "Test failed"
                            testError != null -> "Test failed"
                            tried && errors.isNotEmpty() -> "Fix the fields marked in red first."
                            else -> "Not tested yet"
                        }
                        Hint(words, if (t?.ok == true) Conclave.colors.ok else if (t != null || testError != null) Conclave.colors.fault else Conclave.colors.fg3)
                    }
                    test?.let { t ->
                        t.steps.forEach { s -> Hint((if (s.ok) "\u2713 " else "\u2717 ") + (s.detail?.let { "${s.step}: $it" } ?: s.step), if (s.ok) Conclave.colors.fg2 else Conclave.colors.fault) }
                        listOfNotNull(t.error, t.hint).joinToString(" ").takeIf { it.isNotEmpty() }?.let { Hint(it, Conclave.colors.fault) }
                    }
                    testError?.let { Hint(it, Conclave.colors.fault) }
                    saveError?.let { Hint(it, Conclave.colors.fault) }
                }
            }
        },
        confirmButton = {
            if (built != null) {
                Button(enabled = !saving, onClick = {
                    tried = true
                    saveError = null
                    val (input, errors) = built
                    if (errors.isNotEmpty()) {
                        saveError = if (errors.size == 1) "Fix the field marked in red." else "Fix the ${errors.size} fields marked in red."
                    } else {
                        saving = true
                        scope.launch {
                            try { added(hub.api { it.addMemoryConnection(input) }) } catch (e: Exception) { saveError = errorText(e) }
                            saving = false
                        }
                    }
                }) { Text(if (saving) "Saving" else "Add connection") }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ------------------------------------------------------------------ Share

private val CLI_LABELS = mapOf("claude" to "Claude Code", "codex" to "Codex", "opencode" to "OpenCode", "gemini" to "Gemini CLI")

/** The hub's MCP endpoint, its tools, and per CLI the HTTP setup with a gateway key made for that tool (shown once) and the stdio setup. */
@Composable
fun MemoryShareTab() {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var s by remember { mutableStateOf<McpServerSnippets?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var cli by remember { mutableStateOf("claude") }
    // a key is shown once: kept while the owner looks at the other CLIs
    val keys = remember { mutableStateMapOf<String, String>() }
    var making by remember { mutableStateOf(false) }
    var keyError by remember { mutableStateOf<String?>(null) }
    val load: () -> Unit = {
        scope.launch {
            try {
                s = hub.api { it.mcpServerSnippets() }
                error = null
            } catch (e: ConclaveApiException) {
                error = if (e.status == 404) "This hub is older and does not serve its memory over MCP. Update the hub, then come back here." else "Could not load the setup snippets. ${errorText(e)}"
            } catch (e: Exception) {
                error = "Could not load the setup snippets. ${errorText(e)}"
            }
        }
    }
    LaunchedEffect(Unit) { load() }
    Scroll {
        Text("Claude Code, Codex, OpenCode and Gemini CLI can search and save Conclave memory over MCP. A fact you tell Codex today is there in Claude Code tomorrow.", style = MaterialTheme.typography.bodyMedium, color = Conclave.colors.fg2)
        error?.let { ErrorBanner(it, onRetry = load) }
        val sn = s ?: return@Scroll
        SectionHeader("Endpoint")
        KeyValue("URL", sn.url)
        KeyValue("Sign in", "A gateway key, a paired device's token or the hub token, as a bearer token. The snippets read it from ${sn.tokenEnv}.")
        SectionHeader("Tools")
        sn.tools.forEach { t ->
            Column {
                Row { Text(t.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium); Hint(if (t.readOnly) "read only" else "changes memory") }
                Hint(t.description, Conclave.colors.fg2)
            }
        }
        SectionHeader("Add it to a CLI")
        val clis = listOf("claude", "codex", "opencode", "gemini").filter { c -> sn.http.any { it.cli == c } || sn.stdio.any { it.cli == c } }
        if (clis.isNotEmpty()) Segmented(cli, clis.map { it to (CLI_LABELS[it] ?: it) }, { cli = it })
        val label = CLI_LABELS[cli] ?: cli
        Text("Over HTTP", style = MaterialTheme.typography.titleSmall)
        Hint("From any machine that can reach the hub. Make a key for $label first, then set it as ${sn.tokenEnv} there.")
        val key = keys[cli]
        if (key != null) {
            Hint("Created $label memory. Copy it now. It is not shown again.", Conclave.colors.ok)
            Snippet("export ${sn.tokenEnv}=$key")
        } else {
            OutlinedButton(enabled = !making, onClick = {
                making = true
                keyError = null
                val which = cli
                scope.launch {
                    try {
                        hub.api { it.createGatewayKey("$label memory") }.key?.let { keys[which] = it }
                    } catch (e: Exception) {
                        keyError = "Could not create the key. ${errorText(e)}"
                    }
                    making = false
                }
            }) { Text(if (making) "Creating" else "Create a key for this tool") }
            Hint(keyError ?: "Named $label memory. Revoke it any time in Settings, Gateway keys.", if (keyError == null) Conclave.colors.fg3 else Conclave.colors.fault)
        }
        sn.http.firstOrNull { it.cli == cli }?.let { StepBox(it) }
        Text("With the Conclave CLI", style = MaterialTheme.typography.titleSmall)
        Hint("On a machine where you ran conclave login. No token needed.")
        sn.stdio.firstOrNull { it.cli == cli }?.let { StepBox(it) }
        if (sn.notes.isNotEmpty()) {
            SectionHeader("Good to know")
            sn.notes.forEach { Hint(it, Conclave.colors.fg2) }
        }
    }
}

/** A CLI's setup: the command when it has one, else the file and the snippet to merge into it. */
@Composable
private fun StepBox(step: McpServerSnippets.Step) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val command = step.command
        if (command != null) {
            Snippet(command)
            Hint("Or by hand, in ${step.file}:")
        } else {
            Hint("In ${step.file}:")
        }
        Snippet(step.snippet)
        step.note?.let { Hint(it) }
    }
}

// ------------------------------------------------------------------ Import & export

/** Read other tools' memory files on a device, preview, then import; export all memory as markdown to share, or write it into a folder on a device. */
@Composable
fun MemoryFilesTab(onPastChats: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val devices by hub.devices.collectAsStateWithLifecycle()
    val online = listOf("local" to "The hub") + devices.filter { it.id != "local" && it.online }.map { it.id to it.name.ifEmpty { it.id } }
    fun name(id: String) = if (id == "local") "the hub" else devices.firstOrNull { it.id == id }?.name ?: id
    var device by remember { mutableStateOf("local") }
    var cwd by remember { mutableStateOf("") }
    var force by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf<String?>(null) }
    // the preview with the exact request it answered: Import sends that request, never the form's newer fields
    var preview by remember { mutableStateOf<Pair<Triple<String, String, Boolean>, MemoryFileImport>?>(null) }
    var done by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var showMissing by remember { mutableStateOf(false) }
    var layout by remember { mutableStateOf("single") }
    var includeImported by remember { mutableStateOf(false) }
    var export by remember { mutableStateOf<MemoryExport?>(null) }
    var exportError by remember { mutableStateOf<String?>(null) }
    var exportDevice by remember { mutableStateOf("local") }
    var exportDir by remember { mutableStateOf("") }
    var written by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(device, cwd, force) { preview = null; done = null; error = null }
    LaunchedEffect(layout, includeImported) { export = null; exportError = null; written = null }
    val form by rememberUpdatedState(Triple(device, cwd.trim(), force))

    fun run(ask: Triple<String, String, Boolean>, dry: Boolean) {
        busy = if (dry) "preview" else "import"
        scope.launch {
            try {
                val r = hub.api { it.importMemoryFiles(ask.first, ask.second, ask.third, dry) }
                error = null
                // a preview of fields changed since is stale: drop it
                if (dry) { if (ask == form) { preview = ask to r; done = null } } else { preview = null; done = MemoryFileWords.imported(r, name(ask.first)) }
            } catch (e: Exception) {
                error = "Failed. " + errorText(e)
            }
            busy = null
        }
    }

    Scroll {
        SectionHeader("Past chats")
        Hint("Claude Code, Codex and Gemini CLI chats on your machines, and claude.ai or ChatGPT exports.")
        OutlinedButton(onClick = onPastChats) { Text("Import past chats") }

        SectionHeader("Memory files from other tools")
        Hint("Claude Code, Codex, Gemini CLI and OpenCode keep what they know about you in markdown files. Lines that look like keys are dropped.")
        DevicePicker(device, online) { device = it }
        OutlinedTextField(cwd, { cwd = it }, label = { Text("Project folder") }, placeholder = { Text("~/code/app") }, singleLine = true, supportingText = { Text("Optional. Also reads that project's CLAUDE.md, AGENTS.md and GEMINI.md.") }, modifier = Modifier.fillMaxWidth())
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Read files again even if they did not change", Modifier.weight(1f))
            Switch(force, { force = it })
        }
        Button(enabled = busy == null, onClick = { run(form, true) }) { Text(if (busy == "preview") "Reading" else "Preview") }
        error?.let { Hint(it, Conclave.colors.fault) }
        preview?.let { (ask, r) ->
            val found = r.files.filter { it.status != "missing" }
            val missing = r.files.filter { it.status == "missing" }
            SectionHeader("Files, ${found.size}")
            if (found.isEmpty()) Hint("None of the memory files exist on ${name(device)}. Try another device, or add a project folder.")
            (found + if (showMissing) missing else emptyList()).forEach { f ->
                val (word, strong) = MemoryFileWords.status(f)
                Column {
                    Row {
                        Text(MemoryFileWords.tilde(f.path), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                        Hint(word, if (f.status == "error") Conclave.colors.fault else if (strong) Conclave.colors.fg2 else Conclave.colors.fg3)
                    }
                    Hint(MemoryFileWords.origin(f))
                    f.error?.let { Hint("$it ${MemoryFileWords.hint(it)}", Conclave.colors.fault) }
                }
            }
            if (missing.isNotEmpty()) TextButton(onClick = { showMissing = !showMissing }) { Text(if (showMissing) "Hide files not found" else "${missing.size} not found") }
            if (r.proposed.isNotEmpty()) {
                SectionHeader("New notes, ${r.proposed.size}")
                r.proposed.forEach { p -> Column { Text(p.content); Hint(MemoryFileWords.proposed(p)) } }
            }
            if (r.proposedUpdates.isNotEmpty()) {
                SectionHeader("Changes to notes you have, ${r.proposedUpdates.size}")
                r.proposedUpdates.forEach { u -> Column { Text(u.content); Hint("From ${MemoryFileWords.tilde(u.file)}") } }
            }
            val label = MemoryFileWords.importLabel(r)
            if (label != null) Button(enabled = busy == null, onClick = { run(ask, false) }) { Text(if (busy == "import") "Importing" else label) } else Hint("Nothing new to import.", Conclave.colors.fg2)
            MemoryFileWords.dropped(r.dropped)?.let { Hint(it) }
        }
        done?.let { Hint(it, Conclave.colors.ok) }

        SectionHeader("Export")
        Hint("All memory as markdown, for a backup or a git repo. The order is stable, so a nightly export shows only real changes.")
        Segmented(layout, listOf("single" to "One file", "folder" to "Folder of notes"), { layout = it })
        Hint(if (layout == "single") "conclave-memory.md, grouped by profile, facts and sessions." else "Basic Memory style notes under conclave-memory/. Write them to their own folder, not your Basic Memory notes.")
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text("Include notes imported from connections"); Hint("They already live in those stores.") }
            Switch(includeImported, { includeImported = it })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(enabled = busy == null, onClick = {
                busy = "export"
                scope.launch {
                    try { export = hub.api { it.exportMemory(layout, includeImported) }; exportError = null } catch (e: Exception) { exportError = "Could not load the export. " + errorText(e) }
                    busy = null
                }
            }) { Text(if (busy == "export") "Loading" else "Show the export") }
            export?.let { e ->
                Button(onClick = { runCatching { shareExport(ctx, e) }.onFailure { exportError = "Could not share it. " + errorText(it) } }) {
                    Text(if (e.files.size == 1) "Share ${e.files[0].path.substringAfterLast('/')}" else "Share ${e.files.size} files")
                }
            }
        }
        export?.let { e ->
            Hint(MemoryFileWords.exportCount(e))
            e.files.take(3).forEach { f ->
                val lines = f.content.split("\n")
                Hint(f.path, Conclave.colors.fg2)
                CodeBox(lines.take(16).joinToString("\n") + if (lines.size > 16) "\n\u2026" else "", wrap = true)
            }
        }
        exportError?.let { Hint(it, Conclave.colors.fault) }

        SectionHeader("Write to a folder on a device")
        DevicePicker(exportDevice, online) { exportDevice = it }
        OutlinedTextField(exportDir, { exportDir = it }, label = { Text("Folder") }, placeholder = { Text("~/notes/conclave-export") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedButton(enabled = busy == null && exportDir.isNotBlank(), onClick = {
            busy = "write"
            scope.launch {
                written = try {
                    val w = hub.api { it.exportMemoryTo(exportDir.trim(), exportDevice, layout, includeImported) }
                    "Wrote ${w.count} memories in ${w.files.size} ${if (w.files.size == 1) "file" else "files"} to ${w.dir} on ${name(exportDevice)}."
                } catch (e: Exception) {
                    "Failed. " + errorText(e)
                }
                busy = null
            }
        }) { Text(if (busy == "write") "Writing" else "Write files") }
        written?.let { Hint(it, Conclave.colors.fg2) }
        Spacer(Modifier.padding(24.dp))
    }
}

@Composable
private fun DevicePicker(value: String, options: List<Pair<String, String>>, onChange: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Device", Modifier.width(64.dp), color = Conclave.colors.fg3)
        options.forEach { (id, label) -> FilterChip(selected = value == id, onClick = { onChange(id) }, label = { Text(label) }) }
    }
}

/** Writes the export under the cache's shared folder and opens the share sheet. */
private fun shareExport(ctx: Context, e: MemoryExport) {
    val dir = File(ctx.cacheDir, "shared/memory-export").apply { deleteRecursively(); mkdirs() }
    val uris = e.files.map { f ->
        // the hub's paths are relative; drop any ".." so nothing lands outside dir
        val file = MemoryFileWords.safeParts(f.path).fold(dir) { d, part -> File(d, part) }
        file.parentFile?.mkdirs()
        file.writeText(f.content)
        FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file)
    }
    val send = if (uris.size == 1) {
        Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
    } else {
        Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
    }
    send.setType("text/markdown").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    ctx.startActivity(Intent.createChooser(send, "Share the memory export"))
}
