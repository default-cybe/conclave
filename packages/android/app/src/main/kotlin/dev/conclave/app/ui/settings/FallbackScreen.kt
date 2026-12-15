package dev.conclave.app.ui.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.AccountWords
import dev.conclave.client.logic.SerialSaver
import dev.conclave.client.saveMemberFallback
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * Settings, Limit fallback and Refusal fallback (web settings/usage-fallback.tsx,
 * refusal.tsx). An ordered list of models; a refusal step may stay on one
 * account. Every change saves at once: the owner's lists are the hub's config
 * (models.limitFallback, models.refusalFallback), a member's their own (PATCH /api/me).
 */
@Composable
fun FallbackScreen(limit: Boolean, onBack: () -> Unit, onOpenAccounts: () -> Unit = {}) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val models by hub.models.collectAsStateWithLifecycle()
    val status by hub.accounts.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val c = Conclave.colors
    val isOwner = me?.isOwner == true
    val key = if (limit) "limitFallback" else "refusalFallback"
    var own by remember { mutableStateOf<JsonObject?>(null) }
    var picking by remember { mutableStateOf<Int?>(null) }
    var account by remember { mutableStateOf<Int?>(null) }
    // every change saves the whole list: one save at a time, a slow reply never puts back an older list
    val saver = remember { SerialSaver(JsonObject(emptyMap())) { own = it } }

    suspend fun fetch(): JsonObject = ((hub.api { it.config() }.config["models"] as? JsonObject)?.get(key) as? JsonObject) ?: JsonObject(emptyMap())
    LaunchedEffect(Unit) {
        runCatching { saver.loaded(fetch()) }.onFailure { snackbar.showSnackbar(errorText(it)) }
        hub.loadAccounts()
    }

    fun write(next: JsonObject) {
        scope.launch {
            try {
                saver.save(next) { v ->
                    if (isOwner) hub.api { it.updateConfig(patchAt(v, "models", key)) } else hub.api { it.saveMemberFallback(limit, v) }
                    fetch()
                }
            } catch (e: Exception) {
                snackbar.showSnackbar("Could not save. ${errorText(e)}")
            }
        }
    }

    val o = own ?: JsonObject(emptyMap())
    fun flag(k: String) = (o[k] as? JsonPrimitive)?.booleanOrNull == true
    fun set(k: String, v: kotlinx.serialization.json.JsonElement) = write(JsonObject(o + (k to v)))
    // limit: plain refs; refusal: { model, account? }
    val list: List<JsonObject> = (o[if (limit) "models" else "entries"] as? JsonArray).orEmpty().mapNotNull { e ->
        if (limit) (e as? JsonPrimitive)?.contentOrNull?.let { buildJsonObject { put("model", it) } } else e as? JsonObject
    }
    fun setList(next: List<JsonObject>) = set(
        if (limit) "models" else "entries",
        JsonArray(if (limit) next.map { it["model"]!! } else next),
    )
    val names = remember(models) { models.flatMap { it.models }.associate { it.ref to it.name.ifBlank { it.id } } }
    val accounts = status?.accounts.orEmpty()

    Scaffold(topBar = { TopBar(if (limit) "Limit fallback" else "Refusal fallback", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            if (own == null) {
                Note("Loading.")
                return@Column
            }
            if (limit) {
                Group("When a model is at its limit", first = true)
                ToggleRow("Use this list", "When a model is at its limit on every account, the next model here takes over, on its own account order.", flag("enabled")) { set("enabled", JsonPrimitive(it)) }
            } else {
                if (isOwner) {
                    val marked = accounts.filter { it.refusal }
                    NavRow(
                        if (marked.isEmpty()) "No plans marked" else "Tried first: ${marked.joinToString(", ") { it.label.ifBlank { it.id } }}",
                        if (marked.isEmpty()) "Mark a plan or key \"Use when a model refuses\" in Accounts" else "Same model, before this list. Change in Accounts",
                        onClick = onOpenAccounts,
                    )
                }
                Group("When a model refuses", first = !isOwner)
                ToggleRow("Try the next model on its own", "Off: a refused reply shows Try the next model instead.", flag("enabled")) { set("enabled", JsonPrimitive(it)) }
                ToggleRow("Stay on the model that answered", "Off: the next message goes to the chat's own model again.", flag("stay")) { set("stay", JsonPrimitive(it)) }
            }
            Group("Order")
            if (list.isEmpty()) {
                Note(if (limit) "No models yet. Off or empty: a limit uses the Refusal fallback list." else "No models yet. Add the ones to try when a model refuses, in order.")
            }
            list.forEachIndexed { i, e ->
                val ref = (e["model"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                val acct = (e["account"] as? JsonPrimitive)?.contentOrNull
                Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("${i + 1}", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.width(20.dp))
                    Column(Modifier.weight(1f)) {
                        NavRow(names[ref] ?: ref, if (limit) null else accounts.firstOrNull { it.id == acct }?.label ?: "Your order", chevron = false, onClick = { if (!limit && isOwner) account = i else picking = i })
                    }
                    IconButton(onClick = { AccountWords.moved(list, i, -1)?.let(::setList) }, enabled = i > 0, modifier = Modifier.size(40.dp)) { Icon(Icons.Outlined.KeyboardArrowUp, "Move up") }
                    IconButton(onClick = { AccountWords.moved(list, i, 1)?.let(::setList) }, enabled = i < list.lastIndex, modifier = Modifier.size(40.dp)) { Icon(Icons.Outlined.KeyboardArrowDown, "Move down") }
                    IconButton(onClick = { setList(list.filterIndexed { j, _ -> j != i }) }, modifier = Modifier.size(40.dp)) { Icon(Icons.Outlined.Close, "Remove") }
                }
            }
            NavRow("Add a model", null, onClick = { picking = -1 })
        }
    }

    picking?.let { i ->
        ModelPickerSheet(
            title = if (i < 0) "Add a model" else "Step ${i + 1} model",
            groups = models,
            current = list.getOrNull(i)?.let { (it["model"] as? JsonPrimitive)?.contentOrNull },
            onPick = { ref ->
                picking = null
                val entry = buildJsonObject { put("model", ref) }
                // a pin stays only on a model of the same vendor (web refusal.tsx)
                setList(if (i < 0) list + entry else list.mapIndexed { j, x -> if (j == i) AccountWords.fallbackWithModel(x, ref, status) else x })
            },
            onDismiss = { picking = null },
        )
    }

    account?.let { i ->
        // the list can change under an open step (a reload); a step that is gone closes
        val e = list.getOrNull(i)
        if (e == null) {
            LaunchedEffect(i) { account = null }
            return@let
        }
        val current = (e["account"] as? JsonPrimitive)?.contentOrNull
        val mine = AccountWords.fallbackAccounts((e["model"] as? JsonPrimitive)?.contentOrNull.orEmpty(), status)
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { account = null },
            title = { Text("Step ${i + 1}") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    CheckRow("Change the model", selected = false, inset = 0.dp) {
                        account = null
                        picking = i
                    }
                    CheckRow("Your order", selected = current == null, inset = 0.dp) {
                        account = null
                        setList(list.mapIndexed { j, x -> if (j == i) JsonObject(x - "account") else x })
                    }
                    mine.forEach { a ->
                        CheckRow(a.label.ifBlank { a.id }, selected = a.id == current, inset = 0.dp) {
                            account = null
                            setList(list.mapIndexed { j, x -> if (j == i) JsonObject(x + ("account" to JsonPrimitive(a.id))) else x })
                        }
                    }
                }
            },
            confirmButton = { androidx.compose.material3.TextButton(onClick = { account = null }) { Text("Close") } },
        )
    }
}
