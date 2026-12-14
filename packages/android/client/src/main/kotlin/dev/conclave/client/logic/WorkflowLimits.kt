package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import dev.conclave.client.model.GithubIssue
import dev.conclave.client.model.RaceResult
import dev.conclave.client.model.RouteDto
import dev.conclave.client.model.RunWait
import dev.conclave.client.model.WorktreeState
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** One runaway guard of Settings, Workflows and subagents (web settings/workflows.tsx ROWS; core WORKFLOW_LIMITS). [default] null: blank is no cap. */
data class LimitRow(val key: String, val label: String, val help: String, val default: Int?, val max: Int)

/**
 * Workflow limits (#419) with the web's words: the run view's wait strip and
 * its own controls (RunLimits.tsx), Settings > Workflows and subagents
 * (settings/workflows.tsx), a race's winner (Race.tsx) and kept branches
 * (Worktrees.tsx).
 */
object WorkflowLimits {
    val ROWS = listOf(
        LimitRow("concurrency", "At once in one run", "Live agents one workflow run keeps going. Blank: no cap, the routes decide. Applies to running runs at once.", null, 1000),
        LimitRow("perProvider", "Most requests per plan or key", "Model requests in flight on one plan or key. A route never learns past this times its ready plans.", 8, 256),
        LimitRow("hubMax", "Most live agents on this hub", "Workflow agents alive at the same time on the whole hub, waiting or working. Applies at once.", 128, 1024),
        LimitRow("maxAgents", "Most agents one run can start", "When a run reaches it, its next agent call fails.", 1000, 10_000),
    )
    val ULTRA = LimitRow("autoApproveTokens", "Start Ultra runs without asking under", "In Ultra, a run estimated under this many tokens starts at once; a bigger one asks first.", 2_000_000, 100_000_000)

    /** Model families overflow may use, in the default order. */
    val FAMILIES = listOf("anthropic" to "Claude", "openai" to "GPT", "gemini" to "Gemini", "zai" to "GLM", "deepseek" to "DeepSeek", "moonshot" to "Kimi", "qwen" to "Qwen", "minimax" to "MiniMax")

    /** "6 waiting on Claude plans, backing off 40 s", one line per route. */
    fun waitStrip(waits: List<RunWait>?): List<String> {
        val by = LinkedHashMap<String, Triple<String, Int, Long>>()
        for (w in waits.orEmpty()) {
            val g = by[w.route] ?: Triple(w.label, 0, 0L)
            by[w.route] = Triple(g.first, g.second + 1, maxOf(g.third, w.pauseMs ?: 0))
        }
        return by.values.map { (label, n, pause) -> "$n waiting on $label" + if (pause > 0) ", backing off ${(pause + 999) / 1000} s" else "" }
    }

    /** The number typed when it is whole and from 1 to the row's max; null for blank on a cap with no default; [INVALID] otherwise. */
    fun limitValue(row: LimitRow, raw: String): Int? {
        val t = raw.trim()
        if (t.isEmpty() && row.default == null) return null
        if (!t.all { it.isDigit() } || t.isEmpty()) return INVALID
        val n = t.toLongOrNull() ?: return INVALID
        return if (n in 1..row.max.toLong()) n.toInt() else INVALID
    }
    const val INVALID = -1

    /** A run's "At once": blank (no cap) or 1 to 1000. */
    fun runConcurrency(raw: String): Int? = limitValue(ROWS[0], raw)

    /** "backing off 40 s", "cooling until 14:20", or the state word. */
    fun routeState(r: RouteDto, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String = when (r.state) {
        "backing_off" -> "backing off ${maxOf(1L, ((r.until ?: now) - now + 999) / 1000)} s"
        "cooling" -> r.until?.let { "cooling until ${DateTimeFormatter.ofPattern("HH:mm").withZone(zone).format(Instant.ofEpochMilli(it))}" } ?: "cooling"
        else -> r.state
    }

    /** Families in the owner's order, then the rest in the default order. */
    fun familyOrder(order: List<String>?): List<Pair<String, String>> {
        val first = order.orEmpty().mapNotNull { id -> FAMILIES.firstOrNull { it.first == id } }.distinct()
        return first + FAMILIES.filter { it !in first }
    }

    fun moveFamily(ids: List<String>, from: Int, to: Int): List<String> {
        val next = ids.toMutableList()
        next.add(to, next.removeAt(from))
        return next
    }

    /** The race block of a run's result, when the run was a race. */
    fun raceOf(result: JsonElement?): RaceResult? {
        val r = (result as? JsonObject)?.get("race") as? JsonObject ?: return null
        if (r["arms"] !is kotlinx.serialization.json.JsonArray) return null
        return runCatching { ConclaveJson.decodeFromJsonElement(RaceResult.serializer(), r) }.getOrNull()
    }

    fun stateWord(s: WorktreeState): String = when (s) {
        WorktreeState.LIVE -> "in use"
        WorktreeState.KEPT -> "kept"
        WorktreeState.REMOVED -> "removed"
        WorktreeState.MERGED -> "merged"
        WorktreeState.DISCARDED -> "discarded"
    }

    fun files(n: Int): String = if (n == 1) "1 file changed" else "$n files changed"
}

/** An issue a search names (web lib/github.ts parseIssueRef): a link, owner/name#12, or #12 / 12 of [repo]. */
data class IssueRef(val repo: String, val issue: Int)

/** An issue to start a repo session from (web RepoPicker IssuePick); [title] is unset when it came from a pasted link. */
data class IssuePick(val repo: String, val number: Int, val title: String? = null)

object IssueRefs {
    /** An issue row's second line: "bug, ui · 3 comments". */
    fun detail(i: GithubIssue): String = listOf(
        i.labels.joinToString(", "),
        if (i.comments > 0) "${i.comments} comment${if (i.comments == 1) "" else "s"}" else "",
    ).filter { it.isNotEmpty() }.joinToString(" · ")

    private val LINK = Regex("""^(?:https?://)?(?:www\.)?github\.com/([\w.-]+)/([\w.-]+)/issues/(\d+)(?:[/?#].*)?$""", RegexOption.IGNORE_CASE)
    private val SHORT = Regex("""^([\w.-]+)/([\w.-]+)#(\d+)$""")
    private val NUMBER = Regex("""^#?(\d+)$""")

    fun parse(text: String, repo: String? = null): IssueRef? {
        val t = text.trim()
        (LINK.find(t) ?: SHORT.find(t))?.let { m -> return m.groupValues[3].toIntOrNull()?.let { IssueRef("${m.groupValues[1]}/${m.groupValues[2]}", it) } }
        val n = NUMBER.find(t)?.groupValues?.get(1)?.toIntOrNull() ?: return null
        return if (repo != null && n > 0) IssueRef(repo, n) else null
    }

    /** GitHub repository names ignore case. */
    fun sameRepo(a: String?, b: String?): Boolean = a != null && b != null && a.equals(b, ignoreCase = true)
}
