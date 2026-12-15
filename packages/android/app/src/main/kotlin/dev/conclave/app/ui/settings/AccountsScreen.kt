package dev.conclave.app.ui.settings

import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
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
import dev.conclave.client.AccountsOverview
import dev.conclave.client.KeyBudget
import dev.conclave.client.ModelDiscovery
import dev.conclave.client.ModelFinding
import dev.conclave.client.SubscriptionModelExtra
import dev.conclave.client.SubscriptionModelExtras
import dev.conclave.client.accountsOverview
import dev.conclave.client.addSubscriptionModel
import dev.conclave.client.checkAccountHealth
import dev.conclave.client.createApiKey
import dev.conclave.client.discoverModels
import dev.conclave.client.keysOfKind
import dev.conclave.client.logic.AccountWords
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.Limits
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.GatewayKey
import dev.conclave.client.modelDiscovery
import dev.conclave.client.pauseGatewayKey
import dev.conclave.client.removeAccount
import dev.conclave.client.removeSubscriptionModel
import dev.conclave.client.rollbackCpa
import dev.conclave.client.setAccountOrder
import dev.conclave.client.setAccountPrefix
import dev.conclave.client.setCpaChannel
import dev.conclave.client.setSubscriptions
import dev.conclave.client.subscriptionModelExtras
import dev.conclave.client.subscriptions
import dev.conclave.client.tryAccountNow
import dev.conclave.client.updateAccount
import dev.conclave.client.updateCpa
import dev.conclave.client.updateCpaForModel
import dev.conclave.client.useAccountReset
import dev.conclave.client.waitForModel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Settings, Accounts (web settings/accounts/AccountsPage.tsx, SPEC §8, §9):
 * one page for every plan and API-key account, from GET /api/accounts/overview.
 * The summary and open problems on top; then each vendor's plans in the order
 * calls use them (tap one for its actions); CLIProxyAPI's version and updates;
 * Find new models and models added by hand; model API keys. Sign in and the
 * provider keys open their own pages. A member sees their own plans only.
 */
@Composable
fun AccountsScreen(onBack: () -> Unit, onOpenSignIn: () -> Unit, onOpenKeys: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val plans by hub.accounts.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val context = LocalContext.current
    val c = Conclave.colors
    val now by rememberNow(30_000)
    val isOwner = me?.isOwner == true
    var o by remember { mutableStateOf<AccountsOverview?>(null) }
    var discovery by remember { mutableStateOf<ModelDiscovery?>(null) }
    var extras by remember { mutableStateOf<SubscriptionModelExtras?>(null) }
    var keys by remember { mutableStateOf<List<GatewayKey>>(emptyList()) }
    // an account, and the per-model order (match) it was opened from; null: its vendor's order
    var open by remember { mutableStateOf<Pair<AccountDto, String?>?>(null) }
    var confirmReset by remember { mutableStateOf<AccountDto?>(null) }
    var addingModel by remember { mutableStateOf(false) }
    var setup by remember { mutableStateOf(false) }
    var newKey by remember { mutableStateOf(false) }
    var shownKey by remember { mutableStateOf<GatewayKey?>(null) }
    var revoking by remember { mutableStateOf<GatewayKey?>(null) }
    var confirmUpdate by remember { mutableStateOf<Pair<String, String>?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }

    fun say(t: String) {
        scope.launch { snackbar.showSnackbar(t) }
    }

    suspend fun load() {
        o = hub.api { it.accountsOverview() }
        hub.accounts.value = o?.accounts
        if (isOwner) {
            discovery = runCatching { hub.api { it.modelDiscovery() } }.getOrNull()
            extras = runCatching { hub.api { it.subscriptionModelExtras() } }.getOrNull()
            keys = runCatching { hub.api { it.gatewayKeys() } }.getOrDefault(emptyList())
        }
    }

    /** One action, then the page again; [done] is the toast. */
    fun act(label: String, done: String? = null, call: suspend () -> Unit) {
        scope.launch {
            busy = label
            try {
                call()
                load()
                if (done != null) say(done)
            } catch (e: Exception) {
                say(errorText(e))
            }
            busy = null
        }
    }

    LaunchedEffect(isOwner, plans?.refreshedAt) { runCatching { load() }.onFailure { say(errorText(it)) } }

    Scaffold(topBar = { TopBar("Accounts", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val ov = o
            if (ov == null) {
                Note("Loading.")
                return@Column
            }
            Note(AccountWords.summary(ov.summary), c.fg2)
            ov.alerts.forEach { a -> Note(a.title, if (AccountWords.alertUrgent(a.reason)) c.fault else c.warn) }
            if (isOwner) {
                Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(enabled = busy == null, onClick = {
                        act("check") {
                            val r = hub.api { it.checkAccountHealth() }
                            val bad = r.checked.count { !it.ok }
                            say(r.note ?: if (r.checked.isNotEmpty()) "${r.checked.size} checked, $bad failing." else "Every plan looks healthy. Nothing was called.")
                        }
                    }) { Text(if (busy == "check") "Checking" else "Check now") }
                    TextButton(enabled = busy == null, onClick = { act("find", "Looking for new models.") { discovery = hub.api { it.discoverModels() } } }) { Text("Find new models") }
                    TextButton(onClick = onOpenSignIn) { Text("+ Add account") }
                }
            }

            // ------------------------------------------------ plans, per vendor, in the order calls use them
            AccountWords.vendors(ov.accounts).forEachIndexed { vi, (vendorName, list) ->
                Group(if (vi == 0) "Plans and order · $vendorName" else vendorName, first = vi == 0)
                list.forEach { a ->
                    val parts = listOfNotNull(
                        a.plan,
                        Limits.stateWord(a, next = ov.accounts.now.firstOrNull { it.vendor == a.vendor }?.account == a.id, now = now).word,
                        AccountWords.windows(a),
                        AccountWords.resets(a.resets),
                        a.budget?.let { b -> "${Format.usd(b.spentUsd)} of ${Format.usd(b.usd)}" },
                        "Used when a model refuses".takeIf { a.refusal },
                    )
                    NavRow(a.label.ifBlank { a.id }, parts.joinToString(" · "), onClick = { open = a to null })
                    a.detail?.let { Note(it, c.warn) }
                }
            }
            // ------------------------------------------------ per-model orders: calls for that model use them instead of the vendor's
            AccountWords.perModel(ov.accounts).takeIf { it.isNotEmpty() }?.let { routes ->
                Group("Per model")
                Note("An order for one model. Calls for that model use it instead of the vendor's order above.")
                routes.forEach { (r, list) ->
                    list.forEachIndexed { i, a -> NavRow("${r.match} · ${i + 1}. ${a.label.ifBlank { a.id }}", a.plan, onClick = { open = a to r.match }) }
                }
            }
            if (ov.accounts.accounts.isEmpty()) Note("No plans or keys connected.")

            NavRow("Sign in", if (isOwner) "Claude, ChatGPT, Gemini and other plans" else "Your own plans", onClick = onOpenSignIn)
            NavRow("API keys", "${ov.providerKeys.sumOf { it.keys.size }} keys", onClick = onOpenKeys)

            if (isOwner) {
                // ------------------------------------------------ CLIProxyAPI
                val cpa = ov.cliproxy
                Group("CLIProxyAPI")
                NavRow(AccountWords.cpa(cpa) ?: "CLIProxyAPI", "How the hub reaches it: ${cpa?.mode ?: "off"}", onClick = { setup = true })
                val u = cpa?.updater
                if (cpa?.mode == "builtin") {
                    Note(AccountWords.updater(u))
                    if (u != null) {
                        // a fresh hub is stable but untrusted: only stable with trust installs anything (web subscriptions.tsx)
                        ToggleRow("Install stable releases by itself", "Releases are not signed: the hub checks their checksums and test-starts them, installs only stable releases a day old, between 02:00 and 06:00, and goes back if calls start failing.", AccountWords.autoInstall(u)) { on ->
                            act("channel") { hub.api { it.setCpaChannel(if (on) "stable" else "off", trust = on) } }
                        }
                        Row(Modifier.padding(horizontal = 12.dp)) {
                            u.candidate?.let { cand ->
                                TextButton(enabled = busy == null, onClick = { act("update", "Installing ${cand.tag}.") { hub.api { it.updateCpa(cand.tag) } } }) { Text("Update to ${cand.tag}") }
                            }
                            if (u.canRollback) TextButton(enabled = busy == null, onClick = { act("rollback", "Rolled back.") { hub.api { it.rollbackCpa() } } }) { Text("Roll back") }
                        }
                    }
                }
                cpa?.plugins?.takeIf { it.isNotEmpty() }?.let { p -> Note("Plugins: ${p.joinToString(", ") { it.name.ifBlank { it.id } + (it.version?.let { v -> " $v" } ?: "") }}") }

                // ------------------------------------------------ Find new models
                Group("New models")
                val d = discovery
                Note(
                    when {
                        d == null -> "Not checked yet."
                        d.running -> "Looking now."
                        d.error != null -> d.error!!
                        d.at != null -> "Checked ${Format.relative(d.at!!, now)}. ${d.findings.size} new."
                        else -> "Not checked yet."
                    },
                )
                d?.findings?.forEach { f -> FindingRow(f, busy == null, onUpdate = {
                    act("update", null) {
                        val r = hub.api { it.updateCpaForModel(f.id) }
                        val ask = AccountWords.updateConfirm(r)
                        if (ask != null) confirmUpdate = f.id to ask else say("Updating CLIProxyAPI for ${f.id}.")
                    }
                }, onWait = { act("wait", "Waiting for ${f.id}.") { hub.api { it.waitForModel(f.id) } } }, onAdd = { addingModel = true }) }
                d?.gone?.takeIf { it.isNotEmpty() }?.let { Note("No longer listed: ${it.joinToString(", ")}") }

                // ------------------------------------------------ models added by hand
                Group("Added by hand")
                extras?.extras?.forEach { x ->
                    NavRow(x.name ?: x.id, "${x.vendor}, like ${x.like}. Tap to remove", chevron = false, onClick = {
                        act("rm", "${x.id} removed.") { extras = hub.api { it.removeSubscriptionModel(x.vendor, x.id) } }
                    })
                }
                NavRow("Add model by hand", "A model CLIProxyAPI does not list yet, like one it does", onClick = { addingModel = true })

                // ------------------------------------------------ model API keys
                Group("Model API keys")
                Note("Keys for tools that call your models through the hub. A key is shown once.")
                keysOfKind(keys, "owner").forEach { k ->
                    val words = listOfNotNull(
                        k.prefix,
                        if (k.revoked) "revoked" else if (k.paused) "paused" else null,
                        k.expiresAt?.let { "expires ${Limits.resetWords(it, now)}" },
                        k.lastUsedAt?.let { "used ${Format.relative(it, now)}" } ?: "never used",
                    )
                    // what the key may reach and what it used against its budget (web api-keys.tsx)
                    NavRow(k.name, words.joinToString(" · ") + "\n" + AccountWords.keyScope(k), chevron = false, onClick = { if (!k.revoked) revoking = k })
                    Note(AccountWords.keyUse(k))
                }
                NavRow("New model API key", null, onClick = { newKey = true })
            }
        }
    }

    open?.let { (a, match) -> AccountSheet(a, match, isOwner, ov = o, now = now, onDismiss = { open = null }, act = { label, done, call -> open = null; act(label, done, call) }, onUseReset = { open = null; confirmReset = a }) }

    confirmReset?.let { a ->
        ConfirmDialog(
            title = "Use a saved reset?",
            text = AccountWords.resetConfirm(a, now),
            confirmLabel = "Use reset",
            onConfirm = {
                confirmReset = null
                // the credit the dialog named; the answer says whether it was spent (web ResetLine use)
                val credit = AccountWords.resetCredit(a, now)?.id
                act("reset") {
                    val s = hub.api { it.useAccountReset(a.id, credit) }
                    say(AccountWords.resetOutcome(a.label.ifBlank { a.id }, s.accounts.firstOrNull { it.id == a.id }?.resets).first)
                }
            },
            onDismiss = { confirmReset = null },
        )
    }

    confirmUpdate?.let { (id, ask) ->
        ConfirmDialog(title = "Update CLIProxyAPI?", text = ask, confirmLabel = "Update", onConfirm = {
            confirmUpdate = null
            act("update", "Updating CLIProxyAPI for $id.") { hub.api { it.updateCpaForModel(id, confirm = true) } }
        }, onDismiss = { confirmUpdate = null })
    }

    if (addingModel) AddModelDialog(extras, onDismiss = { addingModel = false }) { x ->
        addingModel = false
        act("add", "${x.id} added.") { extras = hub.api { it.addSubscriptionModel(x) } }
    }

    if (setup) CliproxySetupDialog(current = o?.cliproxy?.mode ?: "off", onDismiss = { setup = false }) { mode, url, key, mkey ->
        setup = false
        act("setup", "Saved.") { hub.api { it.setSubscriptions(mode, url, key, mkey) } }
    }

    if (newKey) NewApiKeyDialog(onDismiss = { newKey = false }) { k ->
        newKey = false
        scope.launch {
            try {
                shownKey = hub.api { it.createApiKey(k.name, k.days?.let { d -> System.currentTimeMillis() + d * 86_400_000L }, k.models, k.network, k.budget, k.paid) }
                load()
            } catch (e: Exception) {
                say(errorText(e))
            }
        }
    }

    shownKey?.let { k ->
        AlertDialog(
            onDismissRequest = { shownKey = null },
            title = { Text(k.name) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Copy it now. It is not shown again.")
                    Text(k.key.orEmpty(), style = CodeStyle)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    copySensitive(context, "Model API key", k.key.orEmpty())
                    shownKey = null
                    say("Copied.")
                }) { Text("Copy") }
            },
            dismissButton = { TextButton(onClick = { shownKey = null }) { Text("Close") } },
        )
    }

    revoking?.let { k ->
        ConfirmDialog(
            title = k.name,
            text = "Revoke it: tools that use it get an error from now on. Or pause it for a while.",
            confirmLabel = "Revoke",
            destructive = true,
            onConfirm = {
                revoking = null
                act("revoke", "${k.name} revoked.") { hub.api { it.revokeGatewayKey(k.id) } }
            },
            onDismiss = { revoking = null },
            extra = {
                TextButton(onClick = {
                    revoking = null
                    act("pause", if (k.paused) "${k.name} resumed." else "${k.name} paused.") { hub.api { it.pauseGatewayKey(k.id, !k.paused) } }
                }) { Text(if (k.paused) "Resume" else "Pause") }
            },
        )
    }
}

/** One finding of Find new models, with what can be done about it. */
@Composable
private fun FindingRow(f: ModelFinding, enabled: Boolean, onUpdate: () -> Unit, onWait: () -> Unit, onAdd: () -> Unit) {
    val r = f.research
    NavRow(f.id, listOfNotNull(AccountWords.probe(f), r?.summary?.ifBlank { null }).joinToString(". "), chevron = false, onClick = {})
    if (f.probe != "ok" && !f.waiting) {
        Row(Modifier.padding(horizontal = 12.dp)) {
            when (r?.verdict) {
                "update-cpa" -> TextButton(enabled = enabled, onClick = onUpdate) { Text("Update CLIProxyAPI${r.tag?.let { " to $it" }.orEmpty()}") }
                "add-by-hand" -> TextButton(enabled = enabled, onClick = onAdd) { Text("Add by hand") }
                else -> {}
            }
            TextButton(enabled = enabled, onClick = onWait) { Text("Wait") }
        }
    }
}

/** A plan's or key's actions (web settings/accounts.tsx AccountRow menu). */
@Composable
private fun AccountSheet(
    a: AccountDto,
    match: String?,
    isOwner: Boolean,
    ov: AccountsOverview?,
    now: Long,
    onDismiss: () -> Unit,
    act: (String, String?, suspend () -> Unit) -> Unit,
    onUseReset: () -> Unit,
) {
    val hub = LocalAppContainer.current.hub
    val context = LocalContext.current
    val c = Conclave.colors
    var label by remember(a.id) { mutableStateOf(a.label) }
    var prefix by remember(a.id) { mutableStateOf(a.prefix.orEmpty()) }
    val status = ov?.accounts
    // opened from a per-model order: Move edits that order (with its match), as on the web
    val route = match?.let { m -> status?.routes?.firstOrNull { it.match == m } }
    val order = route?.order ?: status?.let { AccountWords.orderOf(it, a.vendor) }.orEmpty()
    fun patch(done: String, body: JsonObject) = act("patch", done) { hub.api { it.updateAccount(a.id, body) } }
    fun move(delta: Int) = AccountWords.moved(order, order.indexOf(a.id), delta)?.let { next -> act("order", "Order saved.") { hub.api { it.setAccountOrder(route?.vendor ?: a.vendor, next, route?.match) } } }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(a.label.ifBlank { a.id }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                listOfNotNull(a.email, a.plan, a.detail, AccountWords.windows(a), AccountWords.resets(a.resets), a.resets?.warning, a.resets?.note, a.starter?.reason).forEach {
                    Text(it, color = c.fg2, modifier = Modifier.padding(bottom = 4.dp))
                }
                a.models.takeIf { it.isNotEmpty() }?.let { m -> Text("Models: ${m.joinToString(", ") { it.id }}", color = c.fg3, modifier = Modifier.padding(bottom = 8.dp)) }
                OutlinedTextField(value = label, onValueChange = { label = it.take(60) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                TextButton(enabled = label.trim() != a.label, onClick = { patch("Renamed.", buildJsonObject { put("label", label.trim()) }) }) { Text("Save name") }
                if (a.kind == "subscription" && isOwner && status?.management == true) {
                    OutlinedTextField(value = prefix, onValueChange = { prefix = it.take(40) }, label = { Text("Short name") }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
                    TextButton(enabled = prefix.trim() != a.prefix.orEmpty(), onClick = { act("prefix", "Short name saved.") { hub.api { it.setAccountPrefix(a.id, prefix.trim()) } } }) { Text("Save short name") }
                }
                route?.match?.let { Text("Order for $it", color = c.fg3) }
                if (order.size > 1) Row {
                    TextButton(enabled = order.indexOf(a.id) > 0, onClick = { move(-1) }) { Text("Move up") }
                    TextButton(enabled = order.indexOf(a.id) < order.lastIndex, onClick = { move(1) }) { Text("Move down") }
                }
                ToggleRow("On", "Off: calls skip it.", a.enabled) { on -> patch(if (on) "Resumed." else "Paused.", buildJsonObject { put("enabled", on) }) }
                if (isOwner) {
                    ToggleRow("Use when a model refuses", "A refused reply goes here first, same model.", a.refusal) { on -> patch("Saved.", buildJsonObject { put("refusal", on) }) }
                    if (a.kind == "subscription") {
                        ToggleRow("Window starter", "One tiny call when the window resets, so the next one starts early.", a.starter?.enabled == true) { on ->
                            patch("Saved.", buildJsonObject { put("starter", buildJsonObject { put("enabled", on) }) })
                        }
                    }
                }
                val r = a.resets
                // the automatic policy is the hub's config (owner); Use is self-scoped, so a member uses their own
                if (r?.how == "api" && isOwner) {
                    ToggleRow("Use saved resets on their own", "Off: Ask. On: used when every plan of this vendor is blocked 2 hours or more.", r.auto) { on ->
                        act("policy", AccountWords.resetPolicy(r.copy(auto = on))) { hub.api { it.updateConfig(patchAt(JsonPrimitive(on), "models", "cliproxy", "autoResets")) } }
                    }
                }
                if (r != null && AccountWords.canUseReset(r, now)) {
                    r.error?.let { Text(it, color = c.warn) }
                    TextButton(enabled = !r.busy, onClick = onUseReset) { Text(if (r.pending) "Check the last reset" else "Use a saved reset") }
                }
                r?.link?.takeIf { r.how == "link" }?.let { link ->
                    TextButton(onClick = { runCatching { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(link)) } }) { Text("Reset in ${a.vendorName.ifBlank { "the app" }}") }
                }
                if (a.kind == "subscription" && a.state != "ready" && status?.management == true) TextButton(onClick = { act("try", "Trying it on the next call.") { hub.api { it.tryAccountNow(a.id) } } }) { Text("Try now") }
                if (a.kind == "api") {
                    val b = a.budget
                    Text(if (b == null) "No spend cap." else "Spent ${Format.usd(b.spentUsd)} of ${Format.usd(b.usd)} this ${b.period ?: "month"}.", color = c.fg3)
                    // web BudgetDialog: amount, period and hard stop; the reset day, hour, zone and warning stay as saved
                    var usd by remember(a.id) { mutableStateOf(b?.usd?.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }.orEmpty()) }
                    var period by remember(a.id) { mutableStateOf(b?.period ?: "month") }
                    var stop by remember(a.id) { mutableStateOf(b?.hardStop != false) }
                    val amount = usd.toDoubleOrNull()?.takeIf { it > 0 }
                    OutlinedTextField(value = usd, onValueChange = { usd = it.filter { ch -> ch.isDigit() || ch == '.' }.take(10) }, label = { Text("Spend cap in US dollars") }, isError = usd.isNotEmpty() && amount == null, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("month" to "Month", "week" to "Week", "day" to "Day").forEach { (v, l) -> FilterChip(selected = period == v, onClick = { period = v }, label = { Text(l) }) }
                    }
                    ToggleRow("Stop calls when spent", "Off: you hear about it, calls go on.", stop) { stop = it }
                    Row {
                        TextButton(enabled = amount != null, onClick = {
                            patch("Spend cap saved.", buildJsonObject {
                                put("budget", buildJsonObject {
                                    put("usd", amount)
                                    put("period", period)
                                    // a day of the month does not fit a week, so it is kept only for the same period
                                    if (period == b?.period) b.resetDay?.let { put("resetDay", it) }
                                    b?.resetHour?.let { put("resetHour", it) }
                                    b?.tz?.let { put("tz", it) }
                                    b?.warnAt?.let { put("warnAt", it) }
                                    put("hardStop", stop)
                                })
                            })
                        }) { Text("Save spend cap") }
                        if (b != null) TextButton(onClick = { patch("Spend cap removed.", buildJsonObject { put("budget", JsonNull) }) }) { Text("Remove spend cap") }
                    }
                }
                if (a.gone) TextButton(onClick = { act("remove", "Removed.") { hub.api { it.removeAccount(a.id) } } }) { Text("Remove", color = c.fault) }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

/** Add a model by hand (web AddModelDialog): its id, the vendor and an existing model it works like. */
@Composable
private fun AddModelDialog(extras: SubscriptionModelExtras?, onDismiss: () -> Unit, onAdd: (SubscriptionModelExtra) -> Unit) {
    val templates = extras?.templates.orEmpty()
    var id by remember { mutableStateOf("") }
    var like by remember { mutableStateOf(templates.firstOrNull()) }
    val taken = id.trim() in extras?.existingIds.orEmpty()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add model by hand") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(value = id, onValueChange = { id = it.trim().take(80) }, label = { Text("Model id") }, placeholder = { Text("gpt-6.2-sol") }, isError = taken, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
                if (taken) Text("CLIProxyAPI already lists it.", color = Conclave.colors.warn)
                Text("Works like", color = Conclave.colors.fg3, modifier = Modifier.padding(top = 8.dp))
                templates.forEach { t -> CheckRow("${t.name ?: t.id} (${t.vendor})", selected = t == like, inset = 0.dp) { like = t } }
                if (templates.isEmpty()) Text("No models to copy yet. Sign in to a plan first.", color = Conclave.colors.fg3)
            }
        },
        confirmButton = {
            TextButton(enabled = id.isNotBlank() && !taken && like != null, onClick = { like?.let { onAdd(SubscriptionModelExtra(id = id.trim(), vendor = it.vendor, like = it.id)) } }) { Text("Add") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** How the hub reaches CLIProxyAPI (web subscriptions SetupCard): off, built in, or one already running. Keys stay on the hub. */
@Composable
private fun CliproxySetupDialog(current: String, onDismiss: () -> Unit, onSave: (String, String?, String?, String?) -> Unit) {
    var mode by remember { mutableStateOf(current) }
    var url by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var mkey by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("CLIProxyAPI") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("off" to "Off", "builtin" to "Built in", "external" to "My own").forEach { (v, l) -> FilterChip(selected = mode == v, onClick = { mode = v }, label = { Text(l) }) }
                }
                Text(
                    when (mode) {
                        "builtin" -> "The hub downloads, checks and runs it, and keeps it updated."
                        "external" -> "One you run. Empty keys keep the saved ones."
                        else -> "Nothing runs. Signed in plans stop answering."
                    },
                    color = Conclave.colors.fg3,
                )
                if (mode == "external") {
                    OutlinedTextField(value = url, onValueChange = { url = it.trim() }, label = { Text("Address") }, placeholder = { Text("http://192.168.1.10:8317") }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = key, onValueChange = { key = it }, label = { Text("Client key") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = mkey, onValueChange = { mkey = it }, label = { Text("Management key, optional") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                }
            }
        },
        confirmButton = { TextButton(enabled = mode != "external" || url.startsWith("http"), onClick = { onSave(mode, url.ifBlank { null }, key.trim(), mkey.trim()) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** What the new key dialog asks for (core OwnerKeyInput). */
private data class NewKey(val name: String, val days: Int?, val models: List<String>?, val network: List<String>, val budget: KeyBudget, val paid: Boolean)

/** A new model API key (web api-keys.tsx NewApiKeyDialog): name, models, expiry, budget, paid fallback and network. */
@Composable
private fun NewApiKeyDialog(onDismiss: () -> Unit, onCreate: (NewKey) -> Unit) {
    val c = Conclave.colors
    var name by remember { mutableStateOf("") }
    var days by remember { mutableStateOf<Int?>(30) }
    var allModels by remember { mutableStateOf(true) }
    var models by remember { mutableStateOf("") }
    var period by remember { mutableStateOf("day") }
    var tokens by remember { mutableStateOf("") }
    var requests by remember { mutableStateOf("") }
    var share by remember { mutableStateOf("") }
    var paid by remember { mutableStateOf(false) }
    var usd by remember { mutableStateOf("") }
    var net by remember { mutableStateOf("both") }
    fun num(s: String) = s.trim().toDoubleOrNull()?.takeIf { it > 0 }
    val picked = models.split(Regex("[\\s,]+")).filter { it.isNotBlank() }
    val ok = name.isNotBlank() && (!paid || num(usd) != null) && (allModels || picked.isNotEmpty())
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New model API key") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Personal tools only. Plan terms forbid sharing.", color = c.fg3)
                OutlinedTextField(value = name, onValueChange = { name = it.take(60) }, label = { Text("Name") }, placeholder = { Text("n8n") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Text("Models", color = c.fg3)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(selected = allModels, onClick = { allModels = true }, label = { Text("All my plan models") })
                    FilterChip(selected = !allModels, onClick = { allModels = false }, label = { Text("Pick") })
                }
                if (!allModels) OutlinedTextField(value = models, onValueChange = { models = it }, placeholder = { Text("cliproxy/personal-claude/*, cliproxy/main/gpt-6.3") }, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
                Text("Expires", color = c.fg3)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(1 to "1 day", 7 to "7 days", 30 to "30 days", null to "Never").forEach { (v, l) -> FilterChip(selected = days == v, onClick = { days = v }, label = { Text(l) }) }
                }
                Text("Budget, optional. A token budget may go over by one reply; request caps are exact.", color = c.fg3)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("day", "week", "month").forEach { p -> FilterChip(selected = period == p, onClick = { period = p }, label = { Text("per $p") }) }
                }
                val digits = KeyboardOptions(keyboardType = KeyboardType.Number)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedTextField(value = tokens, onValueChange = { tokens = it.filter(Char::isDigit).take(12) }, label = { Text("Tokens") }, singleLine = true, keyboardOptions = digits, modifier = Modifier.weight(1f))
                    OutlinedTextField(value = requests, onValueChange = { requests = it.filter(Char::isDigit).take(9) }, label = { Text("Requests") }, singleLine = true, keyboardOptions = digits, modifier = Modifier.weight(1f))
                }
                OutlinedTextField(value = share, onValueChange = { share = it.filter(Char::isDigit).take(3) }, label = { Text("At most % of a plan window") }, singleLine = true, keyboardOptions = digits, modifier = Modifier.fillMaxWidth())
                ToggleRow("Paid fallback", "Off by default. Uses paid API keys when plans are out, up to a dollar budget.", paid) { paid = it }
                if (paid) OutlinedTextField(value = usd, onValueChange = { usd = it.filter { ch -> ch.isDigit() || ch == '.' }.take(10) }, label = { Text("At most $") }, isError = usd.isNotEmpty() && num(usd) == null, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                Text("Network", color = c.fg3)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("both" to "Tailscale + LAN", "tailscale" to "Tailscale", "any" to "Any").forEach { (v, l) -> FilterChip(selected = net == v, onClick = { net = v }, label = { Text(l) }) }
                }
                if (net == "any") Text("Needs remote access on.", color = c.fg3)
            }
        },
        confirmButton = {
            TextButton(enabled = ok, onClick = {
                onCreate(
                    NewKey(
                        name = name.trim(),
                        days = days,
                        models = if (allModels) null else picked,
                        network = when (net) { "both" -> listOf("tailscale", "lan"); "tailscale" -> listOf("tailscale"); else -> listOf("any") },
                        budget = KeyBudget(period, num(tokens)?.toLong(), num(requests)?.toLong(), num(share)?.let { minOf(100.0, it) / 100 }, num(usd)),
                        paid = paid,
                    ),
                )
            }) { Text("Make key") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
