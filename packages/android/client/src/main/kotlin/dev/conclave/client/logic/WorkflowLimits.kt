package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.GithubIssue
import dev.conclave.client.model.KeepWinnerResult
import dev.conclave.client.model.RaceArm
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

    /** Settings reads the routes and Hub load again on this event (web useRoutes: routes.updated). */
    fun rereadsRoutes(e: EngineEvent): Boolean = e is EngineEvent.ConfigUpdated || e is EngineEvent.RoutesUpdated

    /** Settings' line while the hub's settings are not in: loading, or why they could not be read. */
    fun loadNote(error: String?): String = if (error == null) "Loading." else "Could not read the hub's settings. $error"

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

    /** The winner's line: "Check passed, Opus 5.5, 3 files changed, score 9, wf/race-a". */
    fun winnerLine(a: RaceArm, branch: String?): String = listOfNotNull(
        "Check passed",
        a.model?.let { ModelRefs.displayName(it) },
        a.files?.let { files(it) },
        a.score?.let { "score ${num(it)}" },
        branch,
    ).filter { it.isNotEmpty() }.joinToString(", ")

    /** Another racer: "made no change", "check passed, score 7" or "check failed". */
    fun armWord(a: RaceArm): String = when {
        !a.ran -> "made no change"
        a.passed -> "check passed" + (a.score?.let { ", score ${num(it)}" } ?: "")
        else -> "check failed"
    }

    private fun num(d: Double): String = if (d == Math.floor(d) && !d.isInfinite()) d.toLong().toString() else d.toString()

    /** Keep winner's confirm, [how] "apply" or "pr"; [open] the other racers' branches still kept. */
    fun keepTitle(how: String, arm: String, folder: String): String =
        if (how == "pr") "Open a pull request with $arm's change?" else "Apply $arm's change to ${folder.ifEmpty { "the run folder" }}?"

    fun keepBody(how: String, repoBranch: String?, open: Int): String =
        (if (how == "pr") "Its branch is merged into ${repoBranch ?: "the session branch"}, pushed, and a pull request opens. Nothing merges on GitHub." else "Its branch is merged into the checked out branch. A conflict aborts and changes nothing.") +
            if (open > 0) " After that, the other ${if (open == 1) "branch is" else "$open branches are"} deleted." else ""

    /** What Keep winner says after: the title and the line under it. */
    fun kept(r: KeepWinnerResult, arm: String?): Pair<String, String> =
        (r.pr?.let { "Opened pull request #${it.number}" } ?: "Applied ${arm ?: "the winner"}") to
            if (r.discarded > 0) "Deleted the other ${if (r.discarded == 1) "branch" else "${r.discarded} branches"}." else ""

    /** A kept branch's confirm for merge, cherry-pick or discard: title, body and the button. */
    fun branchConfirm(action: String, branch: String): Triple<String, String, String> = when (action) {
        "discard" -> Triple("Delete branch $branch?", "Its commits stay in the reflog for a while; the run view keeps the record.", "Delete")
        "merge" -> Triple("Merge $branch into the current branch?", APPLY_BODY, "Merge")
        else -> Triple("Cherry-pick the commits of $branch?", APPLY_BODY, "Cherry-pick")
    }
    private const val APPLY_BODY = "This changes the working tree of the run folder on its device. A conflict aborts and changes nothing."

    /** A branch row's second line: "Fix the bug, 2 files changed, 0123456789". */
    fun branchLine(label: String, files: Int?, commit: String?): String =
        label + (files?.let { ", ${files(it)}" } ?: "") + (commit?.let { ", ${it.take(10)}" } ?: "")

    /** After a branch action: the ok line, or the title of the failure. */
    fun branchDone(action: String, branch: String, ok: Boolean): String = when {
        !ok -> "${when (action) { "merge" -> "Merge"; "cherry-pick" -> "Cherry-pick"; else -> "Discard" }} did not apply"
        action == "discard" -> "Deleted $branch"
        else -> "Applied $branch"
    }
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
