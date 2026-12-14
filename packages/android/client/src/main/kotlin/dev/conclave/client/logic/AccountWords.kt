package dev.conclave.client.logic

import dev.conclave.client.AccountsSummary
import dev.conclave.client.CliproxyInfo
import dev.conclave.client.CpaUpdate
import dev.conclave.client.ModelFinding
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.AccountResets
import dev.conclave.client.model.AccountsStatus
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

    /** The confirm text before a saved reset is spent; the soonest to expire goes first. */
    fun resetConfirm(a: AccountDto, now: Long): String {
        val credit = a.resets?.credits?.filter { it.expiresAt == null || it.expiresAt > now }?.minByOrNull { it.expiresAt ?: Long.MAX_VALUE }
        val expiry = credit?.expiresAt?.let { " It expires ${Limits.resetWords(it, now)}." }.orEmpty()
        return "Use one saved reset on ${a.label.ifBlank { a.id }} now? Its limits start again.$expiry"
    }

    /** CLIProxyAPI's line: "CLIProxyAPI 8.1.23, v8.1.25 ready" or its state. */
    fun cpa(c: CliproxyInfo?): String? {
        c ?: return null
        val ready = c.updater?.candidate?.let { ", ${it.tag} ready" }.orEmpty()
        return "CLIProxyAPI ${c.version ?: c.state}$ready"
    }

    /** The updater in words: "Stable, verifying v8.1.25" or "Updates off". */
    fun updater(u: CpaUpdate?): String {
        u ?: return "Updates are not available for this CLIProxyAPI."
        val channel = if (u.channel == "stable") "Stable" else "Updates off"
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

    /** Where a gateway key goes for each CLI, and the lines to paste (web gateway.tsx snippet). */
    fun gatewaySnippet(cli: String, hub: String, key: String): Pair<String, String> {
        val h = hub.trimEnd('/')
        return when (cli) {
            "claude" -> "In your shell profile, on the machine that runs Claude Code." to "export ANTHROPIC_BASE_URL=\"$h/gw/anthropic\"\nexport ANTHROPIC_AUTH_TOKEN=\"$key\""
            "codex" -> "In ~/.codex/config.toml, and CONCLAVE_KEY in your shell profile." to "model_provider = \"conclave\"\n\n[model_providers.conclave]\nname = \"Conclave\"\nbase_url = \"$h/gw/openai/v1\"\nenv_key = \"CONCLAVE_KEY\"\n\n# shell profile\n# export CONCLAVE_KEY=\"$key\""
            else -> "In opencode.json, in the project or in ~/.config/opencode." to "{\n  \"provider\": {\n    \"conclave\": {\n      \"npm\": \"@ai-sdk/openai-compatible\",\n      \"options\": { \"baseURL\": \"$h/gw/openai/v1\", \"apiKey\": \"$key\" }\n    }\n  }\n}"
        }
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
