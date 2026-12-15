package dev.conclave.client.logic

import dev.conclave.client.model.AccountUsage
import dev.conclave.client.model.DeviceUpdate
import dev.conclave.client.model.ModelGroup
import dev.conclave.client.model.Person
import dev.conclave.client.model.PersonSpend
import dev.conclave.client.model.ProviderGrant
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * Settings, People and Your account, and the Devices page's lines, in the
 * web's words (web features/settings/people.tsx, lib/people.ts,
 * lib/updates.ts deviceUpdateView, core client/people.ts).
 */
object PeopleWords {
    const val MIN_PASSWORD = 12
    const val DISPLAY_NAME_MAX = 60

    private val NAME_RE = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$")
    private val DISPLAY_NAME_RE = Regex("^[\\p{L}\\p{M}\\p{N} .,'’‘\"“”()&!?@+:;/#_~-]+$")
    private val LETTER_OR_DIGIT = Regex("[\\p{L}\\p{N}]")

    /** Why [name] cannot be a sign-in name, or null when it can (empty: nothing typed yet). */
    fun nameProblem(name: String): String? {
        val n = name.trim()
        if (n.isEmpty() || NAME_RE.matches(n)) return null
        if (n.any { it.isWhitespace() }) return "One word, with no spaces."
        if (n.length > 40) return "At most 40 characters."
        return "Use letters, digits, dots, dashes or underscores, starting with a letter or digit."
    }

    /** A display name as it is kept: trimmed, each run of spaces one space. */
    fun tidyDisplayName(v: String): String = v.trim().replace(Regex("\\s+"), " ")

    /** Why this cannot be a display name, or null when it can; empty is no display name. */
    fun displayNameProblem(v: String): String? {
        val n = tidyDisplayName(v)
        if (n.isEmpty()) return null
        if (n.codePointCount(0, n.length) > DISPLAY_NAME_MAX) return "A display name has at most $DISPLAY_NAME_MAX characters."
        if (!DISPLAY_NAME_RE.matches(n) || !LETTER_OR_DIGIT.containsMatchIn(n)) return "Use letters, digits, spaces and common punctuation in a display name."
        return null
    }

    /** Long enough for the hub (counted in characters, as the web's [...password]). */
    fun passwordOk(pw: String): Boolean = pw.codePointCount(0, pw.length) >= MIN_PASSWORD

    /** What People calls a person: their display name, else their sign-in name. */
    fun called(p: Person): String = p.displayName?.let { tidyDisplayName(it) }?.ifEmpty { null } ?: p.name

    fun initial(name: String): String = name.trim().firstOrNull()?.uppercase() ?: "?"

    /** "12K", "1.5K", "3.4M": the web's compact(). */
    fun compact(n: Long): String {
        val a = abs(n)
        for ((size, word) in listOf(1e9 to "B", 1e6 to "M", 1e3 to "K")) {
            if (a < size) continue
            val v = n / size
            val s = if (size == 1e3 && a >= 1e4) v.roundToLong().toString() else trim(String.format(Locale.US, "%.1f", v))
            if (word != "B" && abs(s.toDouble()) >= 1000) return compact((if (n < 0) -1 else 1) * (size * 1000).toLong())
            return s + word
        }
        return n.toString()
    }

    private fun trim(s: String) = if (s.contains('.')) s.trimEnd('0').trimEnd('.') else s

    /** The web's usd(n, { precise: true }). */
    fun usd(v: Double): String = when {
        v == 0.0 -> "$0"
        abs(v) < 0.01 -> "<$0.01"
        else -> "$" + String.format(Locale.US, "%.2f", v)
    }

    /** "This week 12K tokens, $0.40 · this month 80K tokens, $2.10" */
    fun usageLine(u: AccountUsage): String =
        "This week ${compact(u.week.tokens)} tokens, ${usd(u.week.costUsd)} · this month ${compact(u.month.tokens)} tokens, ${usd(u.month.costUsd)}"

    /** "12K tokens, $0.40": one period of Your account, Usage. */
    fun periodLine(tokens: Long, cost: Double): String = "${compact(tokens)} tokens, ${usd(cost)}"

    /** "Anthropic $1.20 of $5.00" */
    fun spendLine(s: PersonSpend): String = "${s.name} ${usd(s.spentUsd)}" + (s.monthlyUsd?.let { " of ${usd(it)}" } ?: "")

    private fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

    /** The line under a person in People: sign-in name, email, password, devices and apps. */
    fun personLine(p: Person, shortDate: (Long) -> String): String = listOfNotNull(
        "Signs in as ${p.name}",
        p.email?.ifBlank { null },
        if (p.isOwner) null else if (p.passwordSet) "Password set" else p.inviteExpiresAt?.let { "Invite open until ${shortDate(it)}" } ?: "No password yet",
        "${plural(p.devices, "device")}, ${plural(p.apps, "app")}",
    ).joinToString(" · ")

    /** A member's spend on the hub's keys this month. */
    fun spendWords(p: Person): String = if (p.spend.isEmpty()) "No access to the hub's keys" else p.spend.joinToString(", ") { spendLine(it) } + " this month"

    /** "Has 2 own plans" */
    fun ownPlansWords(n: Int): String = "Has $n own ${if (n == 1) "plan" else "plans"}"

    /** The hub's providers with a key or a signed in plan, for the access checkboxes: the hub refuses the others. */
    fun hubKeyProviders(groups: List<ModelGroup>): List<Pair<String, String>> =
        groups.filter { it.enabled && it.configured && it.type != "acp" }.map { it.provider to it.name.ifBlank { it.provider } }

    /** One provider's access row as typed: on, and a budget in dollars (empty: no cap). */
    data class Access(val on: Boolean, val budget: String)

    /** The grants PATCH takes, or the error words for a budget that is not a number. */
    fun grantsOf(v: Map<String, Access>): Result<Map<String, ProviderGrant>> {
        val out = linkedMapOf<String, ProviderGrant>()
        for ((id, g) in v) {
            if (!g.on) continue
            val t = g.budget.trim().removePrefix("$")
            if (t.isEmpty()) {
                out[id] = ProviderGrant(null)
                continue
            }
            val n = t.toDoubleOrNull()
            if (n == null || !n.isFinite() || n < 0) return Result.failure(IllegalArgumentException("A budget is a number of dollars, 0 or more."))
            out[id] = ProviderGrant(n)
        }
        return Result.success(out)
    }

    /** A person's grants as the access rows start: a grant on a key the hub no longer offers is left out. */
    fun accessOf(p: Person, offered: List<String>): Map<String, Access> =
        p.providers.filterKeys { offered.isEmpty() || it in offered }
            .mapValues { (_, g) -> Access(true, g.monthlyUsd?.let { trim(String.format(Locale.US, "%.2f", it)) } ?: "") }

    /** A disk cap typed in GB: null for empty, or the error words. */
    fun diskCap(typed: String): Result<Double?> {
        val t = typed.trim()
        if (t.isEmpty()) return Result.success(null)
        val n = t.toDoubleOrNull()
        if (n == null || n < 1 || n > 1000) return Result.failure(IllegalArgumentException("A disk cap is 1 to 1000 GB."))
        return Result.success(n)
    }

    /** 1.5 for 1.5 GB, 5 for 5 GB. */
    fun gb(bytes: Long): String = trim(String.format(Locale.US, "%.1f", bytes / (1024.0 * 1024 * 1024)))

    // ------------------------------------------------------------------ Pictures

    /** The hub's cap on a profile picture (server routes-people.ts AVATAR_MAX). */
    const val AVATAR_MAX = 512 * 1024

    /** At most this many pixels are decoded for a picture, whatever its shape. */
    const val AVATAR_MAX_PIXELS = 1024L * 1024

    /** A picked picture's bytes, read no further than one byte past the cap: a bigger file fails here, before anything is sent. */
    fun readAvatar(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (out.size() <= AVATAR_MAX) {
            val n = input.read(buf, 0, minOf(buf.size, AVATAR_MAX + 1 - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        require(out.size() <= AVATAR_MAX) { "A picture is 512 KB at most." }
        return out.toByteArray()
    }

    /**
     * BitmapFactory's inSampleSize for a picture shown [target] pixels wide:
     * the largest power of two that keeps both sides at [target] or more, and
     * more while it would still decode over [AVATAR_MAX_PIXELS] (a small file
     * can hold a huge picture).
     */
    fun sampleSize(width: Int, height: Int, target: Int): Int {
        if (width <= 0 || height <= 0) return 1
        val t = target.coerceAtLeast(1)
        var s = 1
        while ((width / (s * 2) >= t && height / (s * 2) >= t) || (width.toLong() / s) * (height / s) > AVATAR_MAX_PIXELS) s *= 2
        return s
    }

    // ------------------------------------------------------------------ Devices

    /** The sessions that hold a device now: running, or waiting on an answer or an approval (web DevicesPage running). */
    fun runningOn(sessions: List<Session>, device: String): List<Session> = sessions.filter {
        it.device == device && !it.archived && it.status in RUNNING
    }

    private val RUNNING = setOf(SessionStatus.RUNNING, SessionStatus.WAITING_INPUT, SessionStatus.WAITING_APPROVAL)

    /** The daemon's line on Devices and whether Update shows (web lib/updates.ts deviceUpdateView). */
    data class UpdateView(val words: String?, val tone: StateTone, val action: Boolean)

    fun deviceUpdateView(u: DeviceUpdate?, online: Boolean): UpdateView {
        if (u == null) return UpdateView(null, StateTone.DIM, false)
        if (u.state == "sent" || u.state == "updating") return UpdateView(u.message ?: "Updating to ${u.target}.", StateTone.DIM, false)
        if (u.state == "failed") return UpdateView(u.message ?: "The update failed.", StateTone.FAULT, u.behind && u.mode == "self" && online)
        if (!u.behind) return if (u.state == "done") UpdateView(u.message ?: "Updated to ${u.current}.", StateTone.OK, false) else UpdateView(null, StateTone.DIM, false)
        if (u.mode == "app") return UpdateView("Older than the hub (${u.target}). The desktop app updates it with itself.", StateTone.DIM, false)
        if (u.mode == "manual") return UpdateView("Older than the hub (${u.target}). ${u.why ?: "Update it by hand."}", StateTone.WARN, false)
        return UpdateView(if (online) "Older than the hub. Update to ${u.target}." else "Older than the hub. Update it when it is online.", StateTone.WARN, online)
    }

    /** Roots after Save: the list, plus a folder typed but not added yet. */
    fun rootsToSave(list: List<String>, pending: String): List<String> {
        val p = pending.trim()
        return if (p.isNotEmpty() && p !in list) list + p else list
    }
}
