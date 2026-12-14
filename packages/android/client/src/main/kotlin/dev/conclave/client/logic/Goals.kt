package dev.conclave.client.logic

import dev.conclave.client.model.Goal
import dev.conclave.client.model.GoalDetail
import dev.conclave.client.model.GoalEntry
import dev.conclave.client.model.Session
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The Goals page's words (iPad GoalWords, web features/goals). */
object GoalWords {
    /** The life areas, in order, with their names. */
    val AREAS = listOf(
        "study" to "Study",
        "career" to "Career",
        "health" to "Health",
        "money" to "Money",
        "homelab" to "Homelab and projects",
        "relationships" to "Relationships",
        "interests" to "Interests",
        "other" to "Something else",
    )

    fun area(a: String): String = AREAS.firstOrNull { it.first == a }?.second ?: a.replaceFirstChar { it.uppercase() }

    private val DUE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

    /** "Due 1 Mar 2027", from YYYY-MM-DD; null for none or a bad date. */
    fun due(ymd: String?): String? {
        if (ymd == null || ymd.length != 10) return null
        val d = runCatching { LocalDate.parse(ymd) }.getOrNull() ?: return null
        return "Due " + d.format(DUE)
    }

    /** The list row's second line: next step, then due, subgoals and open tasks. */
    fun line(g: Goal): String = listOfNotNull(
        g.nextStep?.ifBlank { null },
        due(g.targetDate),
        g.subgoals.size.takeIf { it > 0 }?.let { "$it ${if (it == 1) "subgoal" else "subgoals"}" },
        g.openTasks.takeIf { it > 0 }?.let { "$it open ${if (it == 1) "task" else "tasks"}" },
    ).joinToString(". ")

    /** Goals by area, in the area order, each area's goals by title. */
    fun byArea(goals: List<Goal>): List<Pair<String, List<Goal>>> = AREAS.mapNotNull { (a, _) ->
        goals.filter { it.area == a }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title }).takeIf { it.isNotEmpty() }?.let { a to it }
    }

    /** An entry's quiet line: "2026-12-14. You." or "… The assistant, on Run a 10k." */
    fun entry(e: GoalEntry, d: GoalDetail): String {
        val who = when (e.source) {
            "owner" -> "You"
            "assistant" -> "The assistant"
            else -> "A routine"
        }
        val sub = if (e.goalId != d.goal.id) d.subgoals.firstOrNull { it.id == e.goalId }?.let { ", on ${it.title}" }.orEmpty() else ""
        return "${e.date}. $who$sub."
    }

    /** The status Mark done or Reopen (Complete or Reopen on a subgoal) sends. */
    fun toggled(g: Goal): String = if (g.done) "active" else "done"

    /** A subgoal row's action (web GoalDetail Subgoals). */
    fun subgoalAction(g: Goal): String = if (g.done) "Reopen" else "Complete"

    /** The note box after Add saved [sent]: empty, unless more was typed while it saved. */
    fun afterAdd(current: String, sent: String): String = if (current.trim() == sent) "" else current

    /**
     * A change and its reload (web goalActions): the error line clears before
     * [op], so a reload that fails after a change that worked still shows.
     */
    suspend fun change(line: (String?) -> Unit, failed: (Exception) -> String, op: suspend () -> Unit) {
        line(null)
        try {
            op()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            line(failed(e))
        }
    }
}

/**
 * Side by side (web features/chat/split.ts, iPad Split): which sessions,
 * left to right. The list is the account's (PATCH /api/me splitView), so it
 * follows the person between devices.
 */
object Split {
    /** core client/people.ts SPLIT_MAX */
    const val MAX = 4

    /** Columns from this window width on, the width that shows the side panel too (AppRoot). */
    const val COLUMNS_DP = 840

    /** Columns or rows, by the window's width: the side panel's 300dp does not count against it. */
    fun columns(windowWidthDp: Int): Boolean = windowWidthDp >= COLUMNS_DP

    /** [id] at the right; already there, it moves right. A fifth drops the leftmost. */
    fun add(ids: List<String>, id: String): List<String> = (ids.filter { it != id } + id).takeLast(MAX)

    fun remove(ids: List<String>, id: String): List<String> = ids.filter { it != id }

    /** The saved ids that are still sessions here; a deleted one or a chat leaves the view. */
    fun shown(ids: List<String>?, sessions: List<Session>): List<String> {
        val here = sessions.filter { !it.isChat }.map { it.id }.toSet()
        return ids.orEmpty().filter { it in here }.take(MAX)
    }

    /** Add session: the recent sessions not on screen yet. */
    fun picks(sessions: List<Session>, ids: List<String>, limit: Int = 30): List<Session> = sessions
        .filter { !it.archived && !it.isIncognito && !it.isChat && it.id !in ids }
        .sortedByDescending { it.updatedAt }
        .take(limit)
}

/**
 * What each Side by side column holds (the app's ViewModelStore per column):
 * one per session on screen, cleared when its column goes, so a removed
 * column stops taking events and marking replies seen.
 */
class ColumnStores<S>(private val make: () -> S, private val clear: (S) -> Unit) {
    private val byId = LinkedHashMap<String, S>()

    fun of(id: String): S = byId.getOrPut(id, make)

    /** Only [ids] stay; the rest are cleared. */
    fun keep(ids: Collection<String>) {
        byId.keys.filter { it !in ids }.forEach { byId.remove(it)?.let(clear) }
    }

    fun clearAll() = keep(emptyList())
}

/**
 * Side by side saves (PATCH /api/me splitView), one at a time in pick order.
 * A refusal puts back what the hub last took, and only for the newest pick of
 * the pairing still signed in, so a late failure never undoes a newer pick or
 * lands on another account.
 */
class SplitSaves {
    private val lock = Mutex()
    private var pairing: String? = null
    private var latest = 0
    private var pending = 0
    private var saved: List<String> = emptyList()

    /** A pick shows on screen; [before] is what showed until now. Returns the pick's number. */
    @Synchronized
    fun begin(pairing: String, before: List<String>): Int {
        if (pairing != this.pairing || pending == 0) {
            this.pairing = pairing
            saved = before
        }
        pending++
        return ++latest
    }

    /** Runs [send] after the picks before it. */
    suspend fun <T> inTurn(send: suspend () -> T): T = lock.withLock { send() }

    /** The pick [n] of [pairing] ended. A refusal returns the list to show again, or null to leave the screen as it is. */
    @Synchronized
    fun end(n: Int, pairing: String, ids: List<String>, ok: Boolean, pairingNow: String?): List<String>? {
        pending--
        if (pairing != this.pairing) return null
        if (ok) {
            saved = ids
            return null
        }
        return saved.takeIf { n == latest && pairingNow == pairing }
    }
}
