package dev.conclave.client.logic

import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.LimitWindow
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Limit windows for the Usage page and the chat's limits: the same rules as
 * core accounts/windows.ts (windowKind, windowApplies, windowPace,
 * tightestWindow) and web lib/accounts.ts (rowWindows, sessionPlan's simple
 * case, accountStateWord, resetWords).
 */
object Limits {
    /** Numbers older than this read "last known" (web Meter.tsx STALE_MS). */
    const val STALE_MS = 15 * 60_000L
    private const val HOUR = 3_600_000L
    private const val DAY = 24 * HOUR
    /** Only the gateway's ids name a plan by a prefix, and only its calls go to plans (web PLAN_GATEWAY). */
    private const val PLAN_GATEWAY = "cliproxy"

    private val MODEL_SCOPES = listOf("opus", "sonnet", "fable", "haiku", "gemini")
    private val SCOPE_MODELS = mapOf("3p" to Regex("claude|gpt"))
    private val RATE = Regex("""^(requests|tokens|input-tokens|output-tokens)$|/\s*(min|minute)\b|per[- ]minute""", RegexOption.IGNORE_CASE)
    private val HIDDEN = Regex("oauth apps|cowork|code review|credits", RegexOption.IGNORE_CASE)

    /** "7d opus" to "opus"; "5h" to null. */
    fun windowScope(name: String): String? =
        Regex("""^\s*\d+[hdm]\s+(.+)$""", RegexOption.IGNORE_CASE).find(name)?.groupValues?.get(1)?.trim()?.lowercase()

    /** What a window is, from its name, when the hub did not say. */
    fun windowKind(name: String): String? {
        val n = name.trim().lowercase()
        if (n == "budget") return "budget"
        if (n == "extra usage" || n == "extra") return "extra"
        if (RATE.containsMatchIn(n)) return "rate"
        val m = Regex("""^(\d+)([hdm])\b""").find(n)
        if (m != null) {
            val num = m.groupValues[1].toLong()
            val ms = num * when (m.groupValues[2]) { "h" -> HOUR; "d" -> DAY; else -> 60_000L }
            return when {
                ms <= 6 * HOUR -> "session"
                ms <= 8 * DAY -> "weekly"
                else -> "monthly"
            }
        }
        if (n.contains("week")) return "weekly"
        if (n.contains("month")) return "monthly"
        return null
    }

    fun kindOf(w: LimitWindow): String? = w.kind ?: windowKind(w.name)

    private fun creditPool(w: LimitWindow): Boolean = w.kind == null && w.limit != null && w.name.contains("credits", ignoreCase = true)

    /** Whether a window limits calls to this model. Without a model, only windows for every model do. */
    fun windowApplies(w: LimitWindow, model: String?): Boolean {
        if (w.kind == "extra" || creditPool(w)) return false
        val scope = windowScope(w.name) ?: return true
        SCOPE_MODELS[scope]?.let { re -> return model != null && re.containsMatchIn(model.lowercase()) }
        if (scope !in MODEL_SCOPES) return false
        return model != null && model.lowercase().contains(scope)
    }

    /** [elapsed] places the pace tick (0..1); [fullAt] is the linear run-out estimate, when it means something. */
    data class Pace(val elapsed: Double? = null, val fullAt: Long? = null)

    /** The vendor of a provider-level limit state (web UsagePage looseVendor): the readers' ids, else CLIProxyAPI's credential names. */
    fun looseVendor(provider: String): String = when (provider.lowercase()) {
        "claude-max", "claude-code", "claude", "anthropic" -> "anthropic"
        "codex", "openai" -> "openai"
        "google", "antigravity", "gemini-cli", "gemini", "vertex" -> "gemini"
        "kimi", "kimi-ai" -> "moonshot"
        else -> provider.lowercase()
    }

    /** A state no account owns (the hub's own CLI login, logs) shows only when no plan card covers its vendor. */
    fun shownLimits(limits: List<LimitState>, accounts: List<AccountDto>): List<LimitState> {
        val ids = accounts.map { it.id }.toSet()
        val covered = accounts.filter { it.kind == "subscription" }.map { it.vendor }.toSet()
        return limits.filter { l -> (l.account != null && l.account in ids) || looseVendor(l.provider) !in covered }
    }

    /** core windowPace, with the same guards. */
    fun windowPace(w: LimitWindow, now: Long): Pace {
        val ms = w.windowMs?.takeIf { it != 0L } ?: return Pace()
        val resets = w.resetsAt?.takeIf { it != 0L } ?: return Pace()
        val start = resets - ms
        val elapsed = ((now - start).toDouble() / ms).coerceIn(0.0, 1.0)
        val used = w.usedPercent ?: 0.0
        val kind = kindOf(w)
        if (elapsed < 0.1 || used < 20 || used >= 100 || kind == "rate" || kind == "budget" || kind == "extra") return Pace(elapsed)
        val fullAt = start + (now - start).toDouble() * 100 / used
        // an even pace drifts a few seconds either way: a run-out within 2% of the window before the reset says nothing new
        return if (fullAt < resets - ms * 0.02) Pace(elapsed, fullAt.toLong()) else Pace(elapsed)
    }

    /** The fullest window that limits this model, from the windows a row shows. */
    fun tightestWindow(windows: List<LimitWindow>, model: String?): LimitWindow? {
        var best: LimitWindow? = null
        for (w in windows) {
            val used = w.usedPercent ?: continue
            if (windowApplies(w, model) && (best == null || used > (best.usedPercent ?: 0.0))) best = w
        }
        return best
    }

    /** web rowWindows: a raw balance, else no rate, extra or informational windows. */
    fun rowWindows(windows: List<LimitWindow>): List<LimitWindow> = windows.filter { w ->
        balance(w) || (kindOf(w) != "rate" && kindOf(w) != "extra" && !HIDDEN.containsMatchIn(w.name))
    }

    /** A balance with no quota or percent ("12 balance"). */
    fun balance(w: LimitWindow): Boolean = w.kind == "extra" && w.remaining != null && w.limit == null && w.usedPercent == null

    /** Usage page rows: every window in hub order, but a rate window only from 50% (spec A.2). */
    fun cardWindows(windows: List<LimitWindow>): List<LimitWindow> =
        windows.filter { w -> !(kindOf(w) == "rate" || Home.isRateWindow(w)) || (w.usedPercent ?: 0.0) >= 50 }

    /** Old numbers (over 15 minutes) or a failed read: shown dim as "last known". */
    fun stale(observedAt: Long, source: String?, now: Long): Boolean = (observedAt > 0 && now - observedAt > STALE_MS) || source == "error"

    // ------------------------------------------------------------ order

    /** Limits in AccountsStatus route order (vendors, then accounts, de-duplicated); states with no account go last, as the hub gave them. */
    fun inRouteOrder(limits: List<LimitState>, status: AccountsStatus?): List<LimitState> {
        if (status == null) return limits
        val ids = (status.routes.flatMap { it.order } + status.accounts.map { it.id }).distinct()
        return limits.sortedBy { l -> ids.indexOf(l.account ?: "").let { if (it < 0) Int.MAX_VALUE else it } }
    }

    // ------------------------------------------------------------ words

    private val HM = DateTimeFormatter.ofPattern("HH:mm", Locale.US)
    private val DAY_HM = DateTimeFormatter.ofPattern("EEE HH:mm", Locale.US)
    private val DATE = DateTimeFormatter.ofPattern("d MMM", Locale.US)

    /** "14:10" today, "Tue 10:00" within the next 7 days, "22 Nov" after that (web resetWords). */
    fun resetWords(ts: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val d = Instant.ofEpochMilli(ts).atZone(zone)
        if (d.toLocalDate() == Instant.ofEpochMilli(now).atZone(zone).toLocalDate()) return HM.format(d)
        if (ts > now && ts - now < 7 * DAY) return DAY_HM.format(d)
        return DATE.format(d)
    }

    /** Line 2 of a limit row: "resets 15:40 (in 1h 22m)", "resets Tue 10:00", or "starts with your next message". */
    fun resetLine(w: LimitWindow, now: Long, full: Boolean, zone: ZoneId = ZoneId.systemDefault()): String {
        val at = w.resetsAt
        if (at == null || at <= now) return if (at != null || (w.usedPercent ?: 0.0) == 0.0) "starts with your next message" else ""
        val short = (w.windowMs ?: (at - now)) < DAY
        val words = resetWords(at, now, zone) + if (short) " (in ${Format.durationShort(at - now)})" else ""
        return if (full) "Full. Resets $words." else "resets $words"
    }

    /** Line 3, only when the forecast qualifies: "at this pace, full around 14:55 (est.)". */
    fun forecastLine(w: LimitWindow, now: Long, zone: ZoneId = ZoneId.systemDefault()): String? =
        windowPace(w, now).fullAt?.let { "at this pace, full around ${resetWords(it, now, zone)} (est.)" }

    enum class Tone { SIGNAL, FAULT, WARN, DIM }

    data class StateWord(val word: String, val tone: Tone, val signedOut: Boolean = false)

    /** core accounts/windows.ts isSignIn: the error says the sign-in ended. */
    private val SIGN_IN = Regex("sign.?in|signed out|log.?in|expired|unauthori[sz]ed|\\b401\\b|refresh token|invalid_grant|re-?auth|auth_unavailable", RegexOption.IGNORE_CASE)

    /** One word per account (web accountStateWord): Next call, Ready, Limited until 15:40, Cooldown 4m, Paused, Signed out, Not working. */
    fun stateWord(a: AccountDto, next: Boolean, now: Long, zone: ZoneId = ZoneId.systemDefault()): StateWord {
        val until = a.until
        if (a.gone || (a.state == "error" && SIGN_IN.containsMatchIn(a.detail.orEmpty()))) return StateWord("Signed out", Tone.FAULT, signedOut = true)
        if (a.state == "error") return StateWord("Not working", Tone.FAULT)
        if (a.state == "paused" || !a.enabled) return StateWord("Paused", Tone.DIM)
        if ((a.state == "limited" || a.state == "budget") && until != null && until > now) return StateWord("Limited until ${resetWords(until, now, zone)}", Tone.WARN)
        if (a.state == "budget") return StateWord("Budget spent", Tone.FAULT)
        val cool = a.cooldowns.filter { it.until > now }.minByOrNull { it.until }
        if (a.state == "cooldown" || cool != null) return StateWord("Cooldown ${Format.durationShort((cool?.until ?: until ?: now) - now)}", Tone.WARN)
        if (next) return StateWord("Next call", Tone.SIGNAL)
        return StateWord("Ready", Tone.DIM)
    }

    /** Percent used, rounded, or null when unknown. */
    fun usedOf(w: LimitWindow): Int? = Home.percent(w, blocked = false)

    // ------------------------------------------------------------ which plan a chat runs on

    /** Usable now: on, signed in, not limited or resting. */
    fun ready(a: AccountDto): Boolean = a.enabled && !a.gone && (a.state == "ready" || a.state == "unknown")

    private fun bare(wire: String): String = wire.substringAfterLast('/')

    /** The model family (vendor) behind a model ref, from the key that serves its provider or the plans' model lists. */
    fun vendorOf(model: String, s: AccountsStatus): String? {
        val provider = model.substringBefore('/', "")
        if (provider.isEmpty()) return null
        s.accounts.firstOrNull { it.kind == "api" && it.provider == provider }?.let { return it.vendor }
        val id = bare(model)
        // shortcut: exact id match, not web's modelBase (dated or -thinking ids miss); upgrade when a model goes unplaced
        return s.accounts.asSequence().flatMap { it.models.asSequence() }.firstOrNull { it.vendor != null && bare(it.id).equals(id, ignoreCase = true) }?.vendor
    }

    /** A vendor's accounts in its route order: the order's ids first, then the rest, plans before keys. */
    fun routeOrdered(vendor: String, s: AccountsStatus): List<AccountDto> {
        // shortcut: the vendor's default order, not a per-model route (match); upgrade when per-model orders are common
        val routes = s.routes.filter { it.vendor == vendor }
        val order = (routes.firstOrNull { it.match == null } ?: routes.firstOrNull())?.order.orEmpty()
        fun rank(a: AccountDto) = order.indexOf(a.id).let { if (it >= 0) it else order.size + if (a.kind == "api") 1 else 0 }
        return s.accounts.filter { it.vendor == vendor }.sortedBy(::rank)
    }

    /**
     * The account a model ref runs on (web sessionPlan, simple case): the API
     * key for its provider, else the plan its gateway prefix names, else the
     * first ready plan in the vendor's order.
     */
    fun accountFor(model: String, s: AccountsStatus): AccountDto? {
        val slash = model.indexOf('/')
        if (slash < 0) return null
        val provider = model.substring(0, slash)
        val wire = model.substring(slash + 1)
        s.accounts.firstOrNull { it.kind == "api" && it.provider == provider }?.let { return it }
        if (provider != PLAN_GATEWAY) return null
        val prefix = wire.substringBeforeLast('/', "")
        if (prefix.isNotEmpty()) s.accounts.firstOrNull { it.kind == "subscription" && it.prefix == prefix }?.let { return it }
        val vendor = vendorOf(model, s) ?: return null
        val plans = routeOrdered(vendor, s).filter { it.kind == "subscription" }
        return plans.firstOrNull { ready(it) } ?: plans.firstOrNull()
    }

    /** main: the chat's model. agent: a subagent, Delegate job or workflow agent of the chat. next: where calls go if those run out. */
    enum class Role { MAIN, AGENT, NEXT }

    data class FamilyAccount(val account: AccountDto, val model: String, val role: Role)

    data class Family(val vendor: String, val name: String, val accounts: List<FamilyAccount>)

    /**
     * Every model family a chat uses or will use next (#418 owner addendum):
     * [models] is the chat's model first, then its child sessions' models.
     * Each family lists the accounts those run on, then the first other
     * ready account of the family (the fallback). Families not in use do not show.
     */
    fun chatFamilies(models: List<String>, s: AccountsStatus): List<Family> {
        val by = LinkedHashMap<String, MutableList<FamilyAccount>>()
        models.filter { it.isNotBlank() }.distinct().forEachIndexed { i, m ->
            val vendor = vendorOf(m, s) ?: return@forEachIndexed
            val a = accountFor(m, s) ?: return@forEachIndexed
            val list = by.getOrPut(vendor) { mutableListOf() }
            if (list.none { it.account.id == a.id }) list += FamilyAccount(a, bare(m), if (i == 0) Role.MAIN else Role.AGENT)
        }
        return by.map { (vendor, list) ->
            val next = routeOrdered(vendor, s).firstOrNull { a -> ready(a) && list.none { it.account.id == a.id } }
            if (next != null) list += FamilyAccount(next, list.first().model, Role.NEXT)
            Family(vendor, list.first().account.vendorName.ifBlank { vendor }, list)
        }
    }

    /** An account's windows: the live limit state the hub keeps for it, else what /api/accounts read. */
    fun windowsOf(a: AccountDto, limits: List<LimitState>): List<LimitWindow> =
        limits.firstOrNull { it.account == a.id }?.windows ?: a.windows

    data class Tightest(val account: AccountDto, val window: LimitWindow, val used: Int)

    /** A family's fullest window across its accounts; null when none is known (the chip hides, no fake 0%). */
    fun familyTightest(f: Family, limits: List<LimitState>): Tightest? = f.accounts.mapNotNull { fa ->
        tightestWindow(rowWindows(windowsOf(fa.account, limits)), fa.model)?.let { w -> Tightest(fa.account, w, (w.usedPercent ?: 0.0).roundToInt().coerceIn(0, 100)) }
    }.maxByOrNull { it.used }

    /** The chip's words: "5h 42%". */
    fun chipWords(t: Tightest): String = "${t.window.name.ifBlank { "limit" }} ${t.used}%"

    /** A plan's short name, else its label (web markedName). */
    fun markedName(a: AccountDto): String = if (a.kind == "subscription") a.prefix ?: a.label else a.label

    /** "5-hour", "weekly", "week, opus" (web PlanChips windowWords). */
    fun windowWords(name: String): String = when (name.trim().lowercase()) {
        "5h" -> "5-hour"
        "7d" -> "weekly"
        else -> Home.windowLabel(name).lowercase()
    }

    /** The near-limit line: its words and the key a dismiss is kept under (per plan, window and reset). */
    data class HeadsUp(val text: String, val key: String)

    /**
     * The near-limit line above the composer (web PlanChips headsUp, spec B
     * #418): the first plan in use whose window is at [fault] or fills within
     * 30 minutes at its pace. At 100% the limit notice takes over.
     */
    fun headsUp(families: List<Family>, limits: List<LimitState>, fault: Int, now: Long, zone: ZoneId = ZoneId.systemDefault()): HeadsUp? {
        for (f in families) {
            val next = f.accounts.firstOrNull { it.role == Role.NEXT }?.account
            for (fa in f.accounts) {
                if (fa.role == Role.NEXT) continue
                val w = tightestWindow(rowWindows(windowsOf(fa.account, limits)), fa.model) ?: continue
                val resets = w.resetsAt ?: continue
                if (resets <= now) continue
                val pct = usedOf(w) ?: 0
                if (pct >= 100) continue
                val fullAt = windowPace(w, now).fullAt
                if (pct < fault && !(fullAt != null && fullAt - now <= 30 * 60_000L)) continue
                val then = if (next != null) "Then calls go to ${markedName(next)}." else "Then this chat waits."
                val text = "${markedName(fa.account)}'s ${windowWords(w.name)} limit is $pct% used, resets ${resetWords(resets, now, zone)} (in ${Format.durationShort(resets - now)}). $then"
                return HeadsUp(text, "${fa.account.id}:${w.name}:$resets")
            }
        }
        return null
    }
}
