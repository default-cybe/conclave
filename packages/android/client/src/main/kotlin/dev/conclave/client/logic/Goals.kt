package dev.conclave.client.logic

import dev.conclave.client.model.Goal
import dev.conclave.client.model.GoalDetail
import dev.conclave.client.model.GoalEntry
import dev.conclave.client.model.Session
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
}

/**
 * Side by side (web features/chat/split.ts, iPad Split): which sessions,
 * left to right. The list is the account's (PATCH /api/me splitView), so it
 * follows the person between devices.
 */
object Split {
    /** core client/people.ts SPLIT_MAX */
    const val MAX = 4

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
