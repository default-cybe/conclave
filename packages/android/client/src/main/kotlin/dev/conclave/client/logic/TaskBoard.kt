package dev.conclave.client.logic

import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.Task
import dev.conclave.client.model.TaskInput
import dev.conclave.client.model.TaskStatus
import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/*
 * Words and filters for the task board, as the web's taskWords.tsx and
 * TasksPage.tsx: the column empty lines, priority words, due words, the
 * project-or-label filter, the Filter field and the board's sort.
 */
object TaskBoard {
    private const val DAY = 86_400_000L

    /** What an empty column says (web COLUMNS). */
    fun empty(s: TaskStatus): String = when (s) {
        TaskStatus.INBOX -> "Ideas and requests land here."
        TaskStatus.TODO -> "Nothing planned."
        TaskStatus.DOING -> "Nothing in progress."
        TaskStatus.REVIEW -> "Nothing waiting for review."
        TaskStatus.DONE -> "Nothing finished yet."
    }

    /** 0 none, 1 low, 2 high, 3 urgent. */
    val PRIORITY = listOf(0 to "None", 1 to "Low", 2 to "High", 3 to "Urgent")

    /** Only the top two priorities get a word in lists. */
    fun priorityWord(p: Int): String? = when (p) {
        3 -> "urgent"
        2 -> "high"
        else -> null
    }

    data class Due(val text: String, val tone: StateTone)

    /** "due 18:00", "due tomorrow", "due Mon", "due 23 Oct", "overdue 2d", with a tone. */
    fun dueWords(due: Long?, done: Boolean, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): Due? {
        if (due == null || due == 0L) return null
        val today = dayStart(now, zone)
        if (done) return Due("was due ${dateWord(due, now, zone)}", StateTone.DIM)
        if (due < now) {
            val late = now - due
            return Due(if (late < DAY) "overdue" else "overdue ${late / DAY}d", StateTone.FAULT)
        }
        val tone = if (due - now < DAY) StateTone.WARN else StateTone.DIM
        if (due < today + DAY) return Due("due ${hhmm(due, zone)}", tone)
        return Due("due ${dateWord(due, now, zone)}", tone)
    }

    private fun dayStart(ts: Long, zone: ZoneId): Long =
        Instant.ofEpochMilli(ts).atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()

    private fun hhmm(ts: Long, zone: ZoneId): String {
        val t = Instant.ofEpochMilli(ts).atZone(zone)
        return "%02d:%02d".format(t.hour, t.minute)
    }

    private fun dateWord(ts: Long, now: Long, zone: ZoneId): String {
        val today = dayStart(now, zone)
        if (ts >= today + DAY && ts < today + 2 * DAY) return "tomorrow"
        if (ts >= today - DAY && ts < today) return "yesterday"
        val d = Instant.ofEpochMilli(ts).atZone(zone)
        if (kotlin.math.abs(ts - today) < 6 * DAY) return d.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.UK)
        return "${d.dayOfMonth} ${d.month.getDisplayName(TextStyle.SHORT, Locale.UK)}"
    }

    /** Projects and labels as one list of words to filter by, most used first. */
    fun areas(tasks: List<Task>): List<Pair<String, Int>> {
        val n = LinkedHashMap<String, Int>()
        for (t in tasks) for (a in (listOfNotNull(t.project) + t.labels).toSet()) n[a] = (n[a] ?: 0) + 1
        return n.entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).map { it.key to it.value }
    }

    fun inArea(t: Task, area: String): Boolean = area == "all" || t.project == area || area in t.labels

    /** The Filter field: the query's letters in order in the title, labels, project or agent (web fuzzy >= 0). */
    fun matches(t: Task, q: String): Boolean {
        val query = q.lowercase().trim()
        if (query.isEmpty()) return true
        val target = "${t.title} ${t.labels.joinToString(" ")} ${t.project ?: ""} ${t.agent ?: ""}".lowercase()
        if (target.contains(query)) return true
        var i = 0
        for (ch in query) {
            if (ch == ' ') continue
            val found = target.indexOf(ch, i)
            if (found < 0) return false
            i = found + 1
        }
        return true
    }

    /** Done by recency; the rest by priority, then the nearest due, then recency. */
    fun sorted(list: List<Task>, status: TaskStatus): List<Task> =
        if (status == TaskStatus.DONE) {
            list.sortedByDescending { it.updatedAt }
        } else {
            list.sortedWith(compareByDescending<Task> { it.priority }.thenBy { it.due ?: Long.MAX_VALUE }.thenByDescending { it.updatedAt })
        }

    /** The header line: "2 in progress, 1 to review, 3 due within a day". */
    fun summary(tasks: List<Task>, now: Long = System.currentTimeMillis()): String? {
        if (tasks.isEmpty()) return null
        val doing = tasks.count { it.status == TaskStatus.DOING }
        val review = tasks.count { it.status == TaskStatus.REVIEW }
        val soon = tasks.count { it.status != TaskStatus.DONE && it.due != null && it.due != 0L && it.due - now < DAY }
        return listOfNotNull("$doing in progress", "$review to review".takeIf { review > 0 }, "$soon due within a day".takeIf { soon > 0 }).joinToString(", ")
    }

    /** Project or labels without repeating the project. */
    fun tagWords(t: Task, max: Int = 2): List<String> = (listOfNotNull(t.project) + t.labels.filter { it != t.project }).take(max)

    /** A row's meta line before its due words: priority, tags, agent. */
    fun meta(t: Task): List<String> {
        val tags = tagWords(t)
        val prio = if (t.status == TaskStatus.DONE) null else priorityWord(t.priority)
        return listOfNotNull(prio) + tags + listOfNotNull(t.agent?.takeIf { it.isNotBlank() && it !in tags })
    }

    /** "homelab, uni" in the Labels field back to a list. */
    fun labels(text: String): List<String> = text.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    /** The sheet's typed text not saved yet as a PATCH, or null when nothing changed. A cleared project goes as "": the hub keeps a missing field. */
    fun edits(t: Task, title: String, description: String, labels: String, project: String): TaskInput? {
        val newTitle = title.trim().takeIf { it.isNotEmpty() && it != t.title }
        val newDesc = description.takeIf { it != t.description }
        val ls = this.labels(labels).takeIf { it != t.labels }
        val p = project.trim().takeIf { it != t.project.orEmpty() }
        if (newTitle == null && newDesc == null && ls == null && p == null) return null
        return TaskInput(title = newTitle, description = newDesc, labels = ls, project = p)
    }

    /** [t] with [patch] applied, shown before the hub answers. */
    fun apply(t: Task, patch: TaskInput, now: Long = System.currentTimeMillis()): Task = t.copy(
        title = patch.title ?: t.title,
        description = patch.description ?: t.description,
        status = patch.status ?: t.status,
        priority = patch.priority ?: t.priority,
        agent = patch.agent ?: t.agent,
        // "" and 0 clear them, as on the hub
        project = if (patch.project != null) patch.project.ifEmpty { null } else t.project,
        due = if (patch.due != null) patch.due.takeIf { it > 0 } else t.due,
        labels = patch.labels ?: t.labels,
        updatedAt = now,
    )

    /** The most important linked session first: waiting on you, then running, then the rest by recency. */
    fun liveSession(list: List<Session>): Session? {
        fun rank(s: Session) = when (s.status) {
            SessionStatus.WAITING_APPROVAL, SessionStatus.WAITING_INPUT -> 0
            SessionStatus.RUNNING -> 1
            SessionStatus.WAITING_RESET -> 2
            SessionStatus.ERROR -> 3
            else -> 4
        }
        return list.sortedWith(compareBy<Session> { rank(it) }.thenByDescending { it.updatedAt }).firstOrNull()
    }

    /** A linked session's state word, or null to show its time (web sessionState). */
    fun sessionState(s: Session, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): Pair<String, StateTone>? = when (s.status) {
        SessionStatus.RUNNING -> "running ${Format.durationShort(now - s.createdAt)}" to StateTone.SIGNAL
        SessionStatus.WAITING_APPROVAL -> "approve" to StateTone.WARN
        SessionStatus.WAITING_INPUT -> "answer" to StateTone.WARN
        SessionStatus.WAITING_RESET -> "resumes ${s.resumeAt?.let { hhmm(it, zone) } ?: "soon"}" to StateTone.DIM
        SessionStatus.ERROR -> "failed" to StateTone.FAULT
        else -> null
    }

    /** The first message of "Review with a model". */
    fun reviewPrompt(t: Task): String =
        "Review the work done for the task \"${t.title}\".${if (t.description.isNotEmpty()) "\n\n${t.description}" else ""}\n\nRead the diff, run the tests, and list bugs first."
}
