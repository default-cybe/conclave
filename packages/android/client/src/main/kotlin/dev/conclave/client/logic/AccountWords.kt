package dev.conclave.client.logic

import dev.conclave.client.AccountsSummary
import dev.conclave.client.CliproxyInfo
import dev.conclave.client.CpaUpdate
import dev.conclave.client.ModelFinding
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.AccountResets
import dev.conclave.client.model.AccountRoute
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.GatewayKey
import dev.conclave.client.model.ResetCredit
import dev.conclave.client.model.Session
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Words for Settings, Accounts and the Usage page (web settings/accounts/AccountsPage.tsx,
 * lib/accounts.ts, usage/value.ts). Pure, so the unit tests read them.
 */
object AccountWords {
    /** "6 ready · 1 limited · 1 needs attention"; zero counts left out, ready always shown. */
    fun summary(s: AccountsSummary, short: Boolean = false): String {
        val one = s.attention == 1
        val attention = if (short) (if (one) "issue" else "issues") else if (one) "needs attention" else "need attention"
        return listOfNotNull("${s.ready} ready", "${s.limited} limited".takeIf { s.limited > 0 }, "${s.attention} $attention".takeIf { s.attention > 0 }).joinToString(" · ")
    }

    /** The vendors in route order (the vendor's default order first), each with its accounts in that order. */
    fun vendors(status: AccountsStatus): List<Pair<String, List<AccountDto>>> {
        val byVendor = status.accounts.groupBy { it.vendor }
        return byVendor.keys.sortedBy { v -> status.routes.indexOfFirst { it.vendor == v }.let { if (it < 0) Int.MAX_VALUE else it } }.map { v ->
            val order = orderOf(status, v)
            val list = byVendor.getValue(v).sortedBy { a -> order.indexOf(a.id).let { if (it < 0) Int.MAX_VALUE else it } }
            (list.firstOrNull { it.vendorName.isNotBlank() }?.vendorName ?: v) to list
        }
    }

    /** The vendor's default order: the route with no match, else the accounts as listed. */
    fun orderOf(status: AccountsStatus, vendor: String): List<String> {
        val all = status.accounts.filter { it.vendor == vendor }.map { it.id }
        val route = status.routes.firstOrNull { it.vendor == vendor && it.match == null }?.order.orEmpty()
        return (route.filter { it in all } + all).distinct()
    }

    /** The list with item [i] moved by [delta]; null when that goes off either end. */
    fun <T> moved(list: List<T>, i: Int, delta: Int): List<T>? {
        val j = i + delta
        if (i < 0 || i >= list.size || j < 0 || j >= list.size) return null
        return list.toMutableList().also { it.add(j, it.removeAt(i)) }
    }

    /** "5h 12% · wk 33%": each window with a known share. */
    fun windows(a: AccountDto): String? = a.windows.mapNotNull { w ->
        val pct = w.usedPercent ?: return@mapNotNull null
        val name = when {
            w.kind == "weekly" || w.name == "7d" -> "wk"
            w.kind == "monthly" -> "mo"
            else -> w.name
        }
        "$name ${pct.roundToInt()}%"
    }.joinToString(" · ").ifEmpty { null }

    /** "2 saved resets", "resets: use in app", or null when the plan has none (web ResetLine). */
    fun resets(r: AccountResets?): String? = when {
        r == null -> null
        r.how == "api" && (r.available ?: r.credits.size) > 0 -> (r.available ?: r.credits.size).let { "$it saved reset${if (it == 1) "" else "s"}" }
        r.how == "link" -> "resets: use in app"
        else -> null
    }

    /** "Reset policy: Use" or "Ask", for a plan whose resets the hub can use. */
    fun resetPolicy(r: AccountResets?): String? = if (r?.how == "api") "Reset policy: ${if (r.auto) "Use" else "Ask"}" else null

    /** The saved reset Use spends: the unexpired one that expires soonest (web ResetLine). */
    fun resetCredit(a: AccountDto, now: Long): ResetCredit? =
        a.resets?.credits?.filter { it.expiresAt == null || it.expiresAt > now }?.minByOrNull { it.expiresAt ?: Long.MAX_VALUE }

    /** Use shows for anyone whose plan has a saved reset (the route is self-scoped), or while the last use is unclear. */
    fun canUseReset(r: AccountResets?, now: Long): Boolean =
        r?.how == "api" && (r.pending || (r.available ?: r.credits.count { it.expiresAt == null || it.expiresAt > now }) > 0)

    /** The confirm text before a saved reset is spent; the soonest to expire goes first. */
    fun resetConfirm(a: AccountDto, now: Long): String {
        val expiry = resetCredit(a, now)?.expiresAt?.let { " It expires ${Limits.resetWords(it, now)}." }.orEmpty()
        return "Use one saved reset on ${a.label.ifBlank { a.id }} now? Its limits start again.$expiry"
    }

    private val RESET_CODES = mapOf("reset" to "used", "nothing_to_reset" to "nothing to reset", "no_credit" to "none left", "already_redeemed" to "already used", "failed" to "use failed")

    /** What the hub said after Use (web ResetLine use): its error, or the last code in words. True: it worked. */
    fun resetOutcome(label: String, after: AccountResets?): Pair<String, Boolean> {
        after?.error?.let { return it to false }
        val code = after?.last?.code ?: "reset"
        return "$label: saved reset ${RESET_CODES[code] ?: code}." to (code == "reset")
    }

    /** CLIProxyAPI's line: "CLIProxyAPI 8.1.23, v8.1.25 ready" or its state. */
    fun cpa(c: CliproxyInfo?): String? {
        c ?: return null
        val ready = c.updater?.candidate?.let { ", ${it.tag} ready" }.orEmpty()
        return "CLIProxyAPI ${c.version ?: c.state}$ready"
    }

    /** Stable releases install by themselves only on the stable channel with trust on (server updater.ts); a fresh hub is stable but untrusted. */
    fun autoInstall(u: CpaUpdate?): Boolean = u?.channel == "stable" && u.trusted

    /** The updater in words: "Installs by itself, verifying v8.1.25" or "Updates by hand". */
    fun updater(u: CpaUpdate?): String {
        u ?: return "Updates are not available for this CLIProxyAPI."
        val channel = if (autoInstall(u)) "Installs by itself" else "Updates by hand"
        val phase = when (u.phase) {
            "idle" -> u.candidate?.let { "next ${it.tag}${if (it.major) " (new major version, needs a tap)" else ""}" }
            "verifying" -> "verifying ${u.candidate?.tag.orEmpty()}".trim()
            "staged", "swapping", "watching" -> "installing ${u.candidate?.tag.orEmpty()}".trim()
            "rolledback" -> "rolled back${u.lastError?.let { ": $it" }.orEmpty()}"
            "failed" -> "update failed${u.lastError?.let { ": $it" }.orEmpty()}"
            else -> null
        }
        return listOfNotNull(channel, phase).joinToString(", ")
    }

    /** What one probe of Find new models said. */
    fun probe(f: ModelFinding): String = when (f.probe) {
        "ok" -> "Works"
        "not_on_plan" -> "Not on your plan"
        "catalog_gap", "needs_newer_cpa" -> "CLIProxyAPI cannot route it yet"
        else -> f.note ?: "Not checked"
    } + if (f.waiting) ". Waiting" else ""

    /**
     * The question before Update CLIProxyAPI installs a release the automatic updater would not
     * (core ModelUpdateConfirm): "Install v8.2.0? It is under 24 hours old." Null: it installed.
     */
    fun updateConfirm(answer: JsonObject): String? {
        val c = answer["confirm"] as? JsonObject ?: return null
        val tag = (c["tag"] as? JsonPrimitive)?.contentOrNull ?: "the newer release"
        val why = (c["why"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        return "Install $tag?" + if (why.isEmpty()) "" else " " + why.joinToString(" ")
    }

    /** An alert that stops calls (sign-in, ToS) shows red; the rest amber. */
    fun alertUrgent(reason: String): Boolean = reason == "tos" || reason == "signin"

    /** "up 12% on the range before" (web usage/value.ts deltaWords); null with nothing to compare. */
    fun delta(cur: Double, prev: Double?): String? {
        if (prev == null || prev <= 0 || cur <= 0) return null
        val change = (cur - prev) / prev
        if (abs(change) < 0.005) return "same as before"
        return "${if (change > 0) "up" else "down"} ${(abs(change) * 100).roundToInt()}% on the range before"
    }

    /** The model a limit falls back to (web lib/accounts.ts limitFallbackRoute): the first of models.limitFallback when it is on. */
    fun limitFallback(models: JsonObject?): String? {
        val chain = models?.get("limitFallback") as? JsonObject ?: return null
        if ((chain["enabled"] as? JsonPrimitive)?.booleanOrNull != true) return null
        return (chain["models"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }?.firstOrNull { "/" in it }
    }

    /** Why a new secret's name cannot be saved, or null (web secrets.tsx secretNameError). */
    fun secretNameError(name: String, taken: Collection<String>): String? = when {
        name.isEmpty() -> null
        !Regex("^[a-z0-9._-]{1,64}$").matches(name) || name == "__proto__" || name == "constructor" -> "Use 1 to 64 lowercase letters, digits, dots, dashes and underscores."
        name in taken -> "$name exists. Use Replace on its row."
        else -> null
    }

    /** A shell word: single quotes, so $( ) and backticks in a hub address stay text. */
    private fun sh(s: String) = "'" + s.replace("'", "'\\''") + "'"

    /** A JSON string; also a valid TOML basic string. */
    private fun js(s: String) = JsonPrimitive(s).toString()

    /** Where a gateway key goes for each CLI, and the lines to paste (web gateway.tsx snippet). Each value is quoted for where it lands. */
    fun gatewaySnippet(cli: String, hub: String, key: String): Pair<String, String> {
        val h = hub.trimEnd('/')
        return when (cli) {
            "claude" -> "In your shell profile, on the machine that runs Claude Code." to "export ANTHROPIC_BASE_URL=${sh("$h/gw/anthropic")}\nexport ANTHROPIC_AUTH_TOKEN=${sh(key)}"
            "codex" -> "In ~/.codex/config.toml, and CONCLAVE_KEY in your shell profile." to "model_provider = \"conclave\"\n\n[model_providers.conclave]\nname = \"Conclave\"\nbase_url = ${js("$h/gw/openai/v1")}\nenv_key = \"CONCLAVE_KEY\"\n\n# shell profile\n# export CONCLAVE_KEY=${sh(key)}"
            else -> "In opencode.json, in the project or in ~/.config/opencode." to "{\n  \"provider\": {\n    \"conclave\": {\n      \"npm\": \"@ai-sdk/openai-compatible\",\n      \"options\": { \"baseURL\": ${js("$h/gw/openai/v1")}, \"apiKey\": ${js(key)} }\n    }\n  }\n}"
        }
    }

    /** The per-model orders (routes with a match), each with its accounts in that order (web accounts.tsx Per model). */
    fun perModel(status: AccountsStatus): List<Pair<AccountRoute, List<AccountDto>>> {
        val byId = status.accounts.associateBy { it.id }
        return status.routes.filter { it.match != null }.map { r -> r to r.order.mapNotNull { byId[it] } }
    }

    /** The accounts a fallback step may pin: only the model's own vendor (web refusal.tsx EntryRow). */
    fun fallbackAccounts(ref: String, status: AccountsStatus?): List<AccountDto> {
        status ?: return emptyList()
        val vendor = Limits.vendorOf(ref, status) ?: return emptyList()
        return status.accounts.filter { it.vendor == vendor }
    }

    /** A step with a new model: its pin stays only when the new model has the same vendor (web refusal.tsx onChange). */
    fun fallbackWithModel(entry: JsonObject, ref: String, status: AccountsStatus?): JsonObject {
        val pin = (entry["account"] as? JsonPrimitive)?.contentOrNull
        val keep = pin != null && fallbackAccounts(ref, status).any { it.id == pin }
        return JsonObject(if (keep) mapOf("model" to JsonPrimitive(ref), "account" to JsonPrimitive(pin!!)) else mapOf("model" to JsonPrimitive(ref)))
    }

    private fun short(n: Long) = if (n >= 1_000_000) String.format(java.util.Locale.US, "%.1fM", n / 1e6) else if (n >= 10_000) "${(n / 1e3).roundToInt()}k" else "$n"

    private val NET = mapOf("loopback" to "this machine", "lan" to "LAN", "tailscale" to "Tailscale", "any" to "any network")

    /** A model API key's reach: "all plan models · Tailscale + LAN" (web api-keys.tsx). */
    fun keyScope(k: GatewayKey): String = (k.models?.joinToString(", ") ?: "all plan models") + " · " + k.network.orEmpty().joinToString(" + ") { NET[it] ?: it }

    /** What a model API key used against its budget (web api-keys.tsx keyUse). */
    fun keyUse(k: GatewayKey): String {
        val per = k.budgetPeriod?.let { " per $it" }.orEmpty()
        val parts = mutableListOf(
            k.maxRequests?.let { "${k.usedRequests ?: 0}/$it req$per" } ?: "${k.usedRequests ?: 0} req",
            k.maxTokens?.let { "${short(k.usedTokens ?: 0)}/${short(it)} tok$per" } ?: "${short(k.usedTokens ?: 0)} tok",
        )
        k.maxWindowShare?.let { parts += "max ${(it * 100).roundToInt()}% of a window" }
        if (k.paidFallback) parts += "$" + String.format(java.util.Locale.US, "%.2f", k.usedUsd ?: 0.0) + "/$" + (k.maxUsd?.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() } ?: "0")
        return parts.joinToString(" · ")
    }

    /** One automatic switch the hub recorded on a session (meta.autoSwitches). */
    data class AutoSwitch(val at: Long, val from: String, val to: String, val estimateUsd: Double?, val paid: Boolean, val sessionId: String)

    /** The last [n] automatic switches in [from]..[to], newest first (web UsagePage AutoSwitches). */
    fun autoSwitches(sessions: List<Session>, from: Long, to: Long, n: Int = 5): List<AutoSwitch> = sessions.flatMap { s ->
        (s.meta?.get("autoSwitches") as? JsonArray).orEmpty().mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            fun str(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull
            val at = (o["at"] as? JsonPrimitive)?.longOrNull ?: return@mapNotNull null
            AutoSwitch(at, str("from").orEmpty(), str("to") ?: return@mapNotNull null, (o["estimateUsd"] as? JsonPrimitive)?.doubleOrNull, (o["paid"] as? JsonPrimitive)?.booleanOrNull == true, s.id)
        }
    }.filter { it.at in from..to }.sortedByDescending { it.at }.take(n)
}
