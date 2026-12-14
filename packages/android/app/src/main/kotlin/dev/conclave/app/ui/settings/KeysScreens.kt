package dev.conclave.app.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.client.SecretInfo
import dev.conclave.client.keysOfKind
import dev.conclave.client.logic.AccountWords
import dev.conclave.client.logic.Format
import dev.conclave.client.model.GatewayKey
import dev.conclave.client.secrets
import dev.conclave.client.setSecret
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * Settings, Secrets (web settings/secrets.tsx): named values MCP servers read
 * as ${secret:name}. The owner's are the hub's, a member's their own. A value
 * is never shown again; the hub's own (set by other pages) are listed only.
 */
@Composable
fun SecretsScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val owner = me?.isOwner == true
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val c = Conclave.colors
    val now by rememberNow(60_000)
    var list by remember { mutableStateOf<List<SecretInfo>?>(null) }
    var edit by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        list = hub.api { it.secrets(owner) }
    }
    fun put(name: String, value: String?) = scope.launch {
        try {
            hub.api { it.setSecret(owner, name, value) }
            load()
            snackbar.showSnackbar(if (value == null) "$name deleted." else "$name saved.")
        } catch (e: Exception) {
            snackbar.showSnackbar(errorText(e))
        }
    }
    LaunchedEffect(owner) { runCatching { load() }.onFailure { snackbar.showSnackbar(errorText(it)) } }

    fun meta(s: SecretInfo) = listOfNotNull(s.prefix?.let { "$it…" }, s.setAt?.let { "set ${Format.relative(it, now)}" }).joinToString(", ")

    Scaffold(topBar = { TopBar("Secrets", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val all = list
            if (all == null) {
                Note("Loading.")
                return@Column
            }
            Group("Your secrets", first = true)
            Note("Use one in an MCP server's env, headers, args or URL as \${secret:name}. The value stays on the hub and is never shown again.")
            all.filter { it.managedBy == null }.forEach { s -> NavRow(s.name, meta(s), chevron = false, onClick = { edit = s.name }) }
            NavRow("Add a secret", null, onClick = { edit = "" })
            val managed = all.filter { it.managedBy != null }
            if (managed.isNotEmpty()) {
                Group("Set by other pages")
                Note(if (owner) "The hub saves these for itself. Change them where they are set." else "Other pages save these in your account. Change them where they are set.")
                managed.forEach { s -> NavRow(s.name, listOf(meta(s), s.managedBy!!).filter { it.isNotEmpty() }.joinToString(" · "), chevron = false, onClick = {}) }
            }
        }
    }

    edit?.let { name ->
        var n by remember(name) { mutableStateOf(name) }
        var v by remember(name) { mutableStateOf("") }
        val problem = if (name.isEmpty()) AccountWords.secretNameError(n, list.orEmpty().map { it.name }) else null
        AlertDialog(
            onDismissRequest = { edit = null },
            title = { Text(if (name.isEmpty()) "Add a secret" else "Replace $name") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (name.isEmpty()) OutlinedTextField(value = n, onValueChange = { n = it.trim() }, label = { Text("Name") }, isError = problem != null, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
                    problem?.let { Text(it, color = c.warn) }
                    OutlinedTextField(value = v, onValueChange = { v = it }, label = { Text("Value") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                TextButton(enabled = n.isNotEmpty() && problem == null && v.isNotEmpty(), onClick = {
                    edit = null
                    put(n, v)
                }) { Text("Save") }
            },
            dismissButton = {
                Row {
                    if (name.isNotEmpty()) TextButton(onClick = { edit = null; removing = name }) { Text("Delete", color = c.fault) }
                    TextButton(onClick = { edit = null }) { Text("Cancel") }
                }
            },
        )
    }

    removing?.let { name ->
        ConfirmDialog(
            title = "Delete $name?",
            text = "Every server that reads \${secret:$name} gets an empty value from now on.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = { removing = null; put(name, null) },
            onDismiss = { removing = null },
        )
    }
}

/**
 * Settings, Gateway keys (web settings/gateway.tsx): one key per CLI and
 * computer, shown once with the lines to paste; revoke one alone; each route
 * on or off (config gateway.routes). Model API keys are on Accounts.
 */
@Composable
fun GatewayScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val devices by hub.devices.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val context = LocalContext.current
    val c = Conclave.colors
    val now by rememberNow(60_000)
    var keys by remember { mutableStateOf<List<GatewayKey>?>(null) }
    var routes by remember { mutableStateOf<JsonObject?>(null) }
    var creating by remember { mutableStateOf(false) }
    var made by remember { mutableStateOf<GatewayKey?>(null) }
    var revoking by remember { mutableStateOf<GatewayKey?>(null) }

    suspend fun load() {
        keys = hub.api { it.gatewayKeys() }
        routes = ((hub.api { it.config() }.config["gateway"] as? JsonObject)?.get("routes") as? JsonObject) ?: JsonObject(emptyMap())
    }
    fun run(done: String?, call: suspend () -> Unit) = scope.launch {
        try {
            call()
            load()
            if (done != null) snackbar.showSnackbar(done)
        } catch (e: Exception) {
            snackbar.showSnackbar(errorText(e))
        }
    }
    LaunchedEffect(Unit) { runCatching { load() }.onFailure { snackbar.showSnackbar(errorText(it)) } }

    Scaffold(topBar = { TopBar("Gateway keys", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val list = keys
            if (list == null) {
                Note("Loading.")
                return@Column
            }
            Group("Keys", first = true)
            Note("Make one per CLI and machine, so you can see which one spends what and revoke it alone.")
            keysOfKind(list, null).forEach { k ->
                val where = k.device?.let { d -> devices.firstOrNull { it.id == d }?.name ?: d } ?: "any device"
                val used = k.lastUsedAt?.let { "used ${Format.relative(it, now)}" } ?: "never used"
                NavRow(k.name, listOfNotNull(k.prefix, where, used, "revoked".takeIf { k.revoked }).joinToString(" · "), chevron = false, onClick = { if (!k.revoked) revoking = k })
            }
            NavRow("New key", null, onClick = { creating = true })
            Group("Routes")
            Note("Each route speaks one API. A CLI that calls a route you turned off gets an error that says so.")
            listOf(
                "anthropic" to ("/gw/anthropic" to "Claude Code and other clients of the Anthropic API."),
                "openai" to ("/gw/openai" to "Codex, OpenCode and other clients of the OpenAI API."),
                "gemini" to ("/gw/gemini" to "Gemini CLI and other clients of the Gemini API."),
                "provider" to ("/gw/p/<provider>" to "Any provider set up on the hub, by its id."),
            ).forEach { (id, r) ->
                val on = (routes?.get(id) as? JsonPrimitive)?.booleanOrNull != false
                ToggleRow(r.first, r.second, on) { v -> run(null) { hub.api { it.updateConfig(patchAt(JsonPrimitive(v), "gateway", "routes", id)) } } }
            }
        }
    }

    if (creating) {
        var name by remember { mutableStateOf("") }
        var device by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { creating = false },
            title = { Text("New gateway key") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedTextField(value = name, onValueChange = { name = it.take(60) }, label = { Text("Name") }, placeholder = { Text("Claude Code on the laptop") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    Text("Device", color = c.fg3)
                    CheckRow("Any device", selected = device == null, inset = 0.dp) { device = null }
                    devices.filter { it.id != "local" }.forEach { d -> CheckRow(d.name.ifBlank { d.id }, selected = device == d.id, inset = 0.dp) { device = d.id } }
                }
            },
            confirmButton = {
                TextButton(enabled = name.isNotBlank(), onClick = {
                    creating = false
                    run(null) { made = hub.api { it.createGatewayKey(name.trim(), device) } }
                }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { creating = false }) { Text("Cancel") } },
        )
    }

    made?.let { k ->
        var cli by remember { mutableStateOf("claude") }
        val (where, code) = AccountWords.gatewaySnippet(cli, hub.currentUrl.orEmpty(), k.key.orEmpty())
        AlertDialog(
            onDismissRequest = { made = null },
            title = { Text(k.name) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Copy it now. It is not shown again.")
                    Text(k.key.orEmpty(), style = CodeStyle)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("claude" to "Claude Code", "codex" to "Codex", "opencode" to "OpenCode").forEach { (v, l) -> FilterChip(selected = cli == v, onClick = { cli = v }, label = { Text(l) }) }
                    }
                    Text(where, color = c.fg3)
                    Text(code, style = CodeStyle)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Gateway key", code))
                    scope.launch { snackbar.showSnackbar("Copied.") }
                }) { Text("Copy lines") }
            },
            dismissButton = { TextButton(onClick = { made = null }) { Text("Done") } },
        )
    }

    revoking?.let { k ->
        ConfirmDialog(
            title = "Revoke ${k.name}?",
            text = "Tools that use it get an error from now on.",
            confirmLabel = "Revoke",
            destructive = true,
            onConfirm = { revoking = null; run("${k.name} revoked.") { hub.api { it.revokeGatewayKey(k.id) } } },
            onDismiss = { revoking = null },
        )
    }
}
