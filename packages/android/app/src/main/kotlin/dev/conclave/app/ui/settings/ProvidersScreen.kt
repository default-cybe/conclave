package dev.conclave.app.ui.settings

import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.cancelSignIn
import dev.conclave.client.finishSignIn
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.Providers
import dev.conclave.client.model.SignInStart
import dev.conclave.client.model.SubscriptionsStatus
import dev.conclave.client.providersWithKeys
import dev.conclave.client.refreshSubscriptionAccount
import dev.conclave.client.removeSubscriptionAccount
import dev.conclave.client.ProviderKey
import dev.conclave.client.ProviderRemoveError
import dev.conclave.client.removeProvider
import dev.conclave.client.addProviderKey
import dev.conclave.client.orderProviderKeys
import dev.conclave.client.providerKeys
import dev.conclave.client.removeProviderKey
import dev.conclave.client.retryProviderKey
import dev.conclave.client.setProviderKey
import dev.conclave.client.signInStatus
import dev.conclave.client.startBuiltinSubscriptions
import dev.conclave.client.startSignIn
import dev.conclave.client.subscriptions
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import dev.conclave.client.probeProvider
import dev.conclave.client.probeProviderModel
import dev.conclave.client.replaceProviderKey
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add

/**
 * A provider's switch, base URL and the models it shows in pickers (web
 * settings/providers.tsx ProviderDetail). Every model checked saves an
 * empty list, so new ones appear on their own.
 */
@Composable
private fun ProviderDetail(
    on: Boolean,
    onOn: (Boolean) -> Unit,
    baseUrl: String,
    onBaseUrl: (String) -> Unit,
    onSaveUrl: () -> Unit,
    models: List<String>,
    chosen: List<String>,
    onModels: (List<String>) -> Unit,
    onRemove: (() -> Unit)?,
) {
    val c = Conclave.colors
    Column(Modifier.padding(top = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("On", modifier = Modifier.weight(1f))
            androidx.compose.material3.Switch(checked = on, onCheckedChange = onOn)
        }
        OutlinedTextField(value = baseUrl, onValueChange = onBaseUrl, label = { Text("Base URL") }, placeholder = { Text("The provider's default") }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
        TextButton(onClick = onSaveUrl) { Text("Save base URL") }
        val all = (models + chosen).distinct()
        if (all.isNotEmpty()) {
            Text("Models in pickers", style = ConclaveType.meta, color = c.fg3)
            all.forEach { m ->
                val checked = chosen.isEmpty() || m in chosen
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.Checkbox(checked = checked, onCheckedChange = { v ->
                        val now = (if (chosen.isEmpty()) all else chosen).let { if (v) it + m else it - m }.distinct()
                        onModels(if (now.size == all.size) emptyList() else now)
                    })
                    Text(m, style = CodeStyle)
                }
            }
        }
        if (onRemove != null) TextButton(onClick = onRemove) { Text("Remove provider", color = c.fault) }
    }
}

/**
 * Add a custom provider (web CustomProviderDialog): name, wire, base URL and
 * key; Find models lists the endpoint's models, a tap tests one, and only
 * models that answered are saved. [onDone] gets the toast, or null on Cancel.
 */
@Composable
private fun CustomProviderDialog(taken: Set<String>, onDone: (String?) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    val c = Conclave.colors
    var name by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("openai") }
    var url by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<List<String>?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    val checks = remember { mutableStateMapOf<String, String>() }
    var busy by remember { mutableStateOf(false) }
    val problem = Providers.customProblem(name, url)
    val passed = checks.filterValues { it == "ok" }.keys.toList()
    fun reset() {
        found = null
        note = null
        checks.clear()
    }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = { onDone(null) },
        title = { Text("Custom provider") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it.take(60) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("openai" to "OpenAI API", "anthropic" to "Anthropic API").forEach { (v, l) ->
                        androidx.compose.material3.FilterChip(selected = type == v, onClick = { type = v; reset() }, label = { Text(l) })
                    }
                }
                OutlinedTextField(value = url, onValueChange = { url = it; reset() }, label = { Text("Base URL") }, placeholder = { Text("https://api.example.com/v1") }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = key, onValueChange = { key = it; reset() }, label = { Text("API key, optional") }, singleLine = true, textStyle = CodeStyle, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                if (problem != null && name.isNotEmpty()) Text(problem, style = ConclaveType.meta, color = c.warn)
                TextButton(enabled = problem == null && !busy, onClick = {
                    scope.launch {
                        busy = true
                        try {
                            val r = hub.api { it.probeProvider(type, url.trim(), key.trim()) }
                            found = r.models
                            note = if (r.ok) null else r.detail
                        } catch (e: Exception) {
                            found = emptyList()
                            note = errorText(e)
                        }
                        busy = false
                    }
                }) { Text(if (busy) "Looking" else "Find models") }
                note?.let { Text(it, style = ConclaveType.meta, color = c.warn) }
                found?.let { list ->
                    if (list.isEmpty()) Text("No models listed.", style = ConclaveType.meta, color = c.fg3)
                    else Text("Tap a model to test it. Only models that answer are added.", style = ConclaveType.meta, color = c.fg3)
                    list.forEach { m ->
                        NavRow(m, checks[m]?.let { if (it == "ok") "Works" else it } ?: "Not tested", chevron = false, onClick = {
                            checks[m] = "Testing"
                            scope.launch {
                                checks[m] = runCatching { hub.api { it.probeProviderModel(type, url.trim(), key.trim(), m) } }.fold({ if (it.ok) "ok" else it.detail ?: "Failed" }, { errorText(it) })
                            }
                        })
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = problem == null && passed.isNotEmpty() && !busy, onClick = {
                scope.launch {
                    busy = true
                    val id = Providers.customId(name, taken)
                    try {
                        val entry = buildJsonObject {
                            put("type", type)
                            put("name", name.trim())
                            put("baseUrl", url.trim())
                            putJsonArray("models") { passed.forEach { add(it) } }
                        }
                        hub.api { it.updateConfig(patchAt(entry, "providers", id)) }
                        val keyNote = if (key.isNotBlank()) runCatching { hub.api { it.setProviderKey(id, key.trim()) } }.exceptionOrNull()?.let { " Its key was not saved: ${errorText(it)}" }.orEmpty() else ""
                        onDone("${name.trim()} added with ${passed.size} ${if (passed.size == 1) "model" else "models"}.$keyNote")
                    } catch (e: Exception) {
                        note = "Could not add. ${errorText(e)}"
                    }
                    busy = false
                }
            }) { Text("Add") }
        },
        dismissButton = { TextButton(onClick = { onDone(null) }) { Text("Cancel") } },
    )
}

/**
 * Settings, Providers (web settings/providers.tsx; a member's is people.tsx
 * MemberProvidersSection): add, replace or remove an API key per provider,
 * each tested with a list of models. Keys go to the hub and never come back.
 * The owner's keys are the hub's; a member's stay in their own file.
 */
@Composable
fun ProvidersScreen(onBack: () -> Unit, onOpenSubscriptions: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val c = Conclave.colors
    val isOwner = me?.isOwner == true
    var withKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
    var configured by remember { mutableStateOf<Set<String>>(emptySet()) }
    var added by remember { mutableStateOf<List<String>>(emptyList()) }
    val tests = remember { mutableStateMapOf<String, Pair<String, Boolean>>() }
    var editing by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<String?>(null) }
    // a custom provider waiting for Remove provider to be confirmed
    var dropping by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var custom by remember { mutableStateOf(false) }
    // the owner's providers config (enabled, baseUrl, models), from GET /api/config
    var cfgs by remember { mutableStateOf<JsonObject>(JsonObject(emptyMap())) }
    val catalog by hub.models.collectAsStateWithLifecycle()

    fun say(t: String) {
        scope.launch { snackbar.showSnackbar(t) }
    }

    suspend fun load() {
        if (!isOwner) return hub.refreshCatalog()
        val r = hub.api { it.config() }
        withKeys = providersWithKeys(r.secrets)
        cfgs = (r.config["providers"] as? JsonObject) ?: JsonObject(emptyMap())
        configured = ((r.config["providers"] as? JsonObject)?.filter { (_, v) -> (v as? JsonObject)?.get("type")?.toString()?.trim('"') != "acp" }?.keys).orEmpty()
    }

    suspend fun test(id: String) {
        tests[id] = "Testing" to true
        tests[id] = runCatching { Providers.testWords(hub.api { it.testProvider(id) }) }.getOrElse { errorText(it) to false }
    }

    fun saveKey(id: String, key: String?) {
        scope.launch {
            try {
                hub.api { it.setProviderKey(id, key) }
                load()
                if (key != null && isOwner) test(id) else tests.remove(id)
                hub.refreshCatalog()
                say(if (key == null) "Key removed." else "Key saved.")
            } catch (e: Exception) {
                say("Could not save. ${errorText(e)}")
            }
        }
    }

    /** One provider setting (web save({ providers: { [id]: ... } })); null removes the provider. */
    fun setProvider(value: kotlinx.serialization.json.JsonElement, id: String, vararg keys: String) {
        scope.launch {
            try {
                hub.api { it.updateConfig(patchAt(value, "providers", id, *keys)) }
                load()
                hub.refreshCatalog()
            } catch (e: Exception) {
                say("Could not save. ${errorText(e)}")
            }
        }
    }
    fun cfgOf(id: String) = cfgs[id] as? JsonObject
    fun isOn(id: String) = (cfgOf(id)?.get("enabled") as? JsonPrimitive)?.booleanOrNull != false

    LaunchedEffect(isOwner) {
        runCatching { load() }.onFailure { say(errorText(it)) }
        if (isOwner) withKeys.forEach { id -> launch { test(id) } }
    }

    Scaffold(topBar = { TopBar("Providers", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            NavRow("Sign in to an AI plan", "Claude, ChatGPT or Gemini, with your plan instead of a key", onClick = onOpenSubscriptions)
            if (isOwner) {
                val rows = Providers.keyedRows(withKeys, configured) + added.filter { it !in Providers.keyedRows(withKeys, configured) }
                Group("API keys")
                if (rows.isEmpty()) Note("No keys yet. Add one below, or sign in to an AI plan above.")
                rows.forEach { id ->
                    val name = (cfgOf(id)?.get("name") as? JsonPrimitive)?.contentOrNull ?: Providers.name(id)
                    val words = if (!isOn(id)) "Off" to false else tests[id] ?: if (id in withKeys) "Key saved" to true else "Not set" to false
                    NavRow(name, words.first, onClick = { editing = id })
                }
                NavRow("Add a provider", null, onClick = { adding = true })
                Group("Coding agents as engines")
                Note("Run Claude Code, Codex, Gemini CLI or OpenCode, signed in on a computer, as a model.")
                Providers.HARNESSES.forEach { (id, name) ->
                    ToggleRow(name, "Use $name as an engine", isOn(id)) { setProvider(JsonPrimitive(it), id, "enabled") }
                }
                Note("Keys live on the hub only, encrypted with the hub key. Phones and other computers never receive them. Each key is checked when this page opens: a list of models, never a paid request.")
            } else {
                Group("Providers")
                Note("Your keys stay on the hub in your own file. Nobody else's calls use them.")
                me?.providers.orEmpty().forEach { p ->
                    val (word, _, detail) = Providers.accessWords(p) { Format.relative(it) }
                    NavRow(Providers.info(p.provider)?.name ?: p.name, "$word. $detail", onClick = { editing = p.provider })
                }
            }
        }
    }

    if (adding) {
        val rows = Providers.keyedRows(withKeys, configured) + added
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { adding = false },
            title = { Text("Add a provider") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Providers.addable(rows).forEach { p ->
                        NavRow(p.name, p.description, chevron = false, onClick = {
                            adding = false
                            added = added + p.id
                            editing = p.id
                        })
                    }
                    NavRow("Custom provider", "Any OpenAI or Anthropic compatible endpoint", chevron = false, onClick = {
                        adding = false
                        custom = true
                    })
                }
            },
            confirmButton = { TextButton(onClick = { adding = false }) { Text("Close") } },
        )
    }

    editing?.let { id ->
        val name = Providers.name(id)
        val own = if (isOwner) id in withKeys else me?.providers?.firstOrNull { it.provider == id }?.ownKey == true
        var key by remember(id) { mutableStateOf("") }
        var label by remember(id) { mutableStateOf("") }
        // the owner's keys for this provider, in order (web settings/providers.tsx ProviderKeyList); a member has one key of their own
        var keys by remember(id) { mutableStateOf<List<ProviderKey>>(emptyList()) }
        // a key changed in place keeps its place in the order; held as the key, not its index, which a move changes
        var replacing by remember(id) { mutableStateOf<ProviderKey?>(null) }
        var baseUrl by remember(id) { mutableStateOf((cfgOf(id)?.get("baseUrl") as? JsonPrimitive)?.contentOrNull.orEmpty()) }
        fun edit(done: String? = null, call: suspend (dev.conclave.client.ConclaveClient) -> dev.conclave.client.ProviderKeys) {
            scope.launch {
                try {
                    keys = hub.api { call(it) }.keys
                    done?.let(::say)
                    load()
                    hub.refreshCatalog()
                } catch (e: Exception) {
                    say("Could not save. ${errorText(e)}")
                }
            }
        }
        if (isOwner) LaunchedEffect(id) { keys = runCatching { hub.api { it.providerKeys(id) }.keys }.getOrDefault(emptyList()) }
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { editing = null },
            title = { Text(if (isOwner) "$name API key" else "Your $name key") },
            text = {
                Column {
                    if (isOwner && keys.size > 1) {
                        Text("Used in this order. A key that is refused, rate limited or out of credit is skipped until it works again.", style = ConclaveType.meta, color = c.fg3)
                        keys.forEachIndexed { i, k ->
                            Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                                Text("${i + 1}. ${Providers.keyLine(k)}", style = CodeStyle)
                                Text(Providers.keyState(k) { Format.relative(it) }, style = ConclaveType.meta, color = if (k.status == "working") c.ok else c.fg3)
                                // while a key is being changed the list holds still: no moves or removals under it
                                if (replacing == null) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Providers.moved(keys.size, i, -1)?.let { o -> TextButton(onClick = { edit { it.orderProviderKeys(id, o) } }) { Text("Up") } }
                                    Providers.moved(keys.size, i, 1)?.let { o -> TextButton(onClick = { edit { it.orderProviderKeys(id, o) } }) { Text("Down") } }
                                    if (k.status != "working") TextButton(onClick = { edit { it.retryProviderKey(id, i) } }) { Text("Try again") }
                                    TextButton(onClick = { replacing = k }) { Text("Change") }
                                    TextButton(onClick = { edit { it.removeProviderKey(id, i) } }) { Text("Remove", color = c.fault) }
                                }
                            }
                        }
                    }
                    Text(
                        when {
                            replacing != null -> "Paste the new key for ${Providers.keyLine(replacing!!)}. It keeps its place."
                            isOwner && keys.isNotEmpty() -> "Paste another key. Requests move to it when one is refused, rate limited or out of credit."
                            own -> "A key is saved. Paste a new one to replace it."
                            else -> "Paste the key from the provider's console."
                        },
                        style = ConclaveType.meta,
                        color = c.fg3,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    if (isOwner && keys.isNotEmpty()) {
                        OutlinedTextField(value = label, onValueChange = { label = it.take(40) }, placeholder = { Text("Label, optional") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                    }
                    OutlinedTextField(
                        value = key,
                        onValueChange = { key = it },
                        placeholder = { Text(if (isOwner) Providers.placeholder(id) else "Your key") },
                        singleLine = true,
                        textStyle = CodeStyle,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    )
                    if (own && keys.size <= 1) {
                        TextButton(onClick = {
                            editing = null
                            removing = id
                        }) { Text(if (isOwner) "Remove key" else "Remove my key", color = c.fault) }
                    }
                    if (isOwner) ProviderDetail(
                        on = isOn(id),
                        onOn = { setProvider(JsonPrimitive(it), id, "enabled") },
                        baseUrl = baseUrl,
                        onBaseUrl = { baseUrl = it },
                        onSaveUrl = { setProvider(if (baseUrl.isBlank()) JsonNull else JsonPrimitive(baseUrl.trim()), id, "baseUrl") },
                        models = catalog.firstOrNull { it.provider == id }?.models.orEmpty().map { it.id },
                        chosen = (cfgOf(id)?.get("models") as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
                        onModels = { setProvider(JsonArray(it.map { m -> JsonPrimitive(m) }), id, "models") },
                        onRemove = if (Providers.info(id) == null) ({
                            editing = null
                            dropping = id
                        }) else null,
                    )
                }
            },
            confirmButton = {
                TextButton(enabled = key.isNotBlank(), onClick = {
                    editing = null
                    val target = replacing
                    val typed = key.trim()
                    if (isOwner && target != null) {
                        // the index is found again on the hub's list right before the save
                        scope.launch {
                            val at = runCatching { Providers.keyIndex(hub.api { it.providerKeys(id) }.keys, target) }.getOrNull()
                            if (at == null) say("${Providers.keyLine(target)} moved or was removed. Nothing was changed.")
                            else edit("Key changed.") { it.replaceProviderKey(id, at, typed, label) }
                        }
                    } else if (isOwner && keys.isNotEmpty()) {
                        edit("Key added.") { it.addProviderKey(id, typed, label) }
                    } else saveKey(id, typed)
                }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } },
        )
    }

    if (custom) CustomProviderDialog(taken = cfgs.keys, onDone = { added ->
        custom = false
        if (added != null) scope.launch {
            runCatching { load() }
            hub.refreshCatalog()
            say(added)
        }
    })

    dropping?.let { id ->
        val name = (cfgOf(id)?.get("name") as? JsonPrimitive)?.contentOrNull ?: Providers.name(id)
        ConfirmDialog(
            title = "Remove $name?",
            text = "Its entry and its key leave the hub. Sessions on $name models stop.",
            confirmLabel = "Remove provider",
            destructive = true,
            onConfirm = {
                dropping = null
                scope.launch {
                    // keys first, then the entry; a half done removal says which half and offers Remove again
                    try {
                        hub.api { it.removeProvider(id, hasKey = id in withKeys) }
                        say("$name removed.")
                    } catch (e: ProviderRemoveError) {
                        val err = errorText(e.cause ?: e)
                        say(if (e.keysGone) "$name's key was removed but its entry was not: $err. Remove it again." else "Could not remove $name's key: $err. Nothing was removed.")
                    }
                    runCatching { load() }
                    hub.refreshCatalog()
                }
            },
            onDismiss = { dropping = null },
        )
    }

    removing?.let { id ->
        val name = Providers.name(id)
        ConfirmDialog(
            title = "Remove the $name key?",
            text = "Sessions on $name models stop until you add a key again.",
            confirmLabel = "Remove key",
            destructive = true,
            onConfirm = {
                removing = null
                saveKey(id, null)
            },
            onDismiss = { removing = null },
        )
    }
}

/**
 * Settings, Subscriptions (web components/subscriptions/Subscriptions.tsx):
 * sign in to a Claude, ChatGPT or Gemini plan through the hub's CLIProxyAPI.
 * The provider's page opens in a Custom Tab; it ends on a localhost page the
 * phone cannot load, so its address is pasted back here. A member signs in
 * on their own CLIProxyAPI; how the hub reaches one is the owner's (web).
 */
@Composable
fun SubscriptionsScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val c = Conclave.colors
    var status by remember { mutableStateOf<SubscriptionsStatus?>(null) }
    var more by remember { mutableStateOf(false) }
    var flow by remember { mutableStateOf<SignInStart?>(null) }
    var flowName by remember { mutableStateOf("") }
    var pasted by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }

    fun say(t: String) {
        scope.launch { snackbar.showSnackbar(t) }
    }

    fun open(url: String) {
        runCatching { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(url)) }.onFailure { say("Could not open the browser.") }
    }

    fun done(ok: Boolean, error: String?) {
        flow = null
        pasted = ""
        scope.launch {
            status = runCatching { hub.api { it.subscriptions() } }.getOrNull() ?: status
            hub.refreshCatalog()
        }
        say(if (ok) "Signed in." else error ?: "Sign in did not finish.")
    }

    fun signIn(id: String, name: String) {
        scope.launch {
            busy = true
            try {
                val s = status
                if (s != null && Providers.needsStart(s)) status = hub.api { it.startBuiltinSubscriptions() }
                val start = hub.api { it.startSignIn(id) }
                flowName = name
                flow = start
                open(start.url)
            } catch (e: Exception) {
                say("Could not start. ${errorText(e)}")
            }
            busy = false
        }
    }

    LaunchedEffect(Unit) { status = runCatching { hub.api { it.subscriptions() } }.onFailure { say(errorText(it)) }.getOrNull() }
    // a device code or a caught redirect finishes on the hub: ask until it says so
    LaunchedEffect(flow?.state) {
        val f = flow ?: return@LaunchedEffect
        while (flow?.state == f.state) {
            delay(2_000)
            val st = runCatching { hub.api { it.signInStatus(f.state) } }.getOrNull() ?: continue
            if (st.status != "wait") return@LaunchedEffect done(st.status == "ok", st.error)
        }
    }

    Scaffold(topBar = { TopBar("Subscriptions", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val s = status
            if (s == null) {
                Note("Loading.")
                return@Column
            }
            val (word, rest) = Providers.statusLine(s)
            Note("$word $rest")
            if (!Providers.usable(s)) Note(s.managementNote ?: "Sign in needs the hub's CLIProxyAPI with its management key. Set it up in the web app: Settings, Subscriptions.", color = c.warn)

            val f = flow
            if (f != null) {
                Group("Signing in to $flowName")
                val paste = Providers.needsPaste(f, forced = true)
                Note(Providers.waitingLine(f, flowName, paste))
                f.userCode?.let { Text(it, style = CodeStyle, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp)) }
                if (paste) {
                    OutlinedTextField(
                        value = pasted,
                        onValueChange = { pasted = it },
                        placeholder = { Text("http://localhost:.../callback?code=...", style = CodeStyle) },
                        singleLine = true,
                        textStyle = CodeStyle,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp),
                    )
                }
                Row(Modifier.padding(horizontal = 20.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (paste) {
                        Button(enabled = pasted.isNotBlank() && !busy, colors = solidButtonColors(), modifier = Modifier.heightIn(min = 48.dp), onClick = {
                            scope.launch {
                                busy = true
                                try {
                                    val st = hub.api { it.finishSignIn(f.state, pasted.trim()) }
                                    if (st.status != "wait") done(st.status == "ok", st.error)
                                } catch (e: Exception) {
                                    say(errorText(e))
                                }
                                busy = false
                            }
                        }) { Text("Finish") }
                    }
                    OutlinedButton(onClick = { open(f.url) }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.heightIn(min = 48.dp)) { Text("Open again") }
                    TextButton(onClick = {
                        scope.launch { runCatching { hub.api { it.cancelSignIn(f.state) } } }
                        flow = null
                        pasted = ""
                    }) { Text("Cancel") }
                }
            }

            Group("Plans")
            Providers.rows(s, more).forEach { p ->
                NavRow(p.name, "${p.plan.ifBlank { p.name }}. ${Providers.who(s, p)}", onClick = {
                    if (!busy && flow == null && Providers.usable(s)) signIn(p.id, p.name)
                })
            }
            if (!more && s.providers.any { it.more }) NavRow("More plans", null, onClick = { more = true })
            Note("Tap a plan to sign in, or to add another account. Tokens stay on the hub.")

            if (s.accounts.isNotEmpty()) {
                Group("Accounts")
                s.accounts.forEach { a ->
                    val (w, _) = Providers.accountWord(a.state)
                    NavRow(Providers.accountLabel(a), listOfNotNull(a.providerName, w, a.detail).joinToString(". "), chevron = false, onClick = { removing = a.name })
                }
            }
        }
    }

    removing?.let { name ->
        val a = status?.accounts?.firstOrNull { it.name == name }
        ConfirmDialog(
            title = "Sign out ${a?.let { Providers.accountLabel(it) } ?: name}?",
            text = "Sessions on this plan stop using it. Sign in again any time.",
            confirmLabel = "Sign out",
            destructive = true,
            onConfirm = {
                removing = null
                scope.launch {
                    try {
                        status = hub.api { it.removeSubscriptionAccount(name) }
                        hub.refreshCatalog()
                    } catch (e: Exception) {
                        say(errorText(e))
                    }
                }
            },
            onDismiss = { removing = null },
            extra = if (a?.canRefresh == true) {
                {
                    TextButton(onClick = {
                        removing = null
                        scope.launch { runCatching { status = hub.api { it.refreshSubscriptionAccount(name) } }.onFailure { say(errorText(it)) } }
                    }) { Text("Refresh instead") }
                }
            } else {
                null
            },
        )
    }
}
