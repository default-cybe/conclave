package dev.conclave.client.model

import kotlinx.serialization.Serializable

/** GET /api/goals (core assistant/types.ts Goal). Every field has a default so a hub that adds one never fails the page. */
@Serializable
data class Goal(
    val id: String,
    val title: String = "",
    val area: String = "other",
    val nextStep: String? = null,
    /** Local date, YYYY-MM-DD. */
    val targetDate: String? = null,
    /** active or done */
    val status: String = "active",
    val parentId: String? = null,
    /** Two or three sentences: what done looks like and why it matters. */
    val description: String = "",
    /** On the list's top-level goals only (GoalSummary). */
    val subgoals: List<Goal> = emptyList(),
    val lastEntry: GoalEntry? = null,
    val entryCount: Int = 0,
    val openTasks: Int = 0,
) {
    val done: Boolean get() = status == "done"
}

/** One progress note on a goal (or a subgoal: goalId says which). */
@Serializable
data class GoalEntry(
    val id: String,
    val goalId: String = "",
    /** Local date, YYYY-MM-DD. */
    val date: String = "",
    val text: String = "",
    /** owner, assistant or routine */
    val source: String = "owner",
)

/** GET /api/goals/:id: the goal, its parent or subgoals, every entry newest first, and linked tasks. */
@Serializable
data class GoalDetail(
    val goal: Goal,
    val parent: Goal? = null,
    val subgoals: List<Goal> = emptyList(),
    val entries: List<GoalEntry> = emptyList(),
    val tasks: List<Task> = emptyList(),
)
