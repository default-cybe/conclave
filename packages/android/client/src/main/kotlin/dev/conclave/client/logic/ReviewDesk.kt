package dev.conclave.client.logic

import dev.conclave.client.model.Message
import dev.conclave.client.model.ReviewRow

/**
 * The Security review desk's data, pure (web features/review/model.ts): the
 * session's own finding notices as read-only rows, an imported report file as
 * rows, the status breakdown, filters and the Markdown draft. Nothing here
 * calls the hub, the model or the network.
 */
object ReviewDesk {
    enum class Source { SESSION, IMPORT }

    data class Item(
        val key: String,
        val title: String,
        /** The state as a word ("confirmed", "needs review"). */
        val state: String,
        val tone: StateTone,
        /** The group the row is listed under, also the filter value. */
        val group: String,
        val detail: String,
        val location: String? = null,
        val severity: String? = null,
        /** A session finding: its notice, for Show in chat and the full card. */
        val messageId: String? = null,
        val finding: Finding? = null,
    )

    data class Slice(val label: String, val count: Long, val tone: StateTone)

    /** The reviewer's words on one row; [revision] is the hub's, null while kept only on this phone. */
    data class Note(val note: String = "", val fix: String = "", val revision: Long? = null) {
        val isEmpty: Boolean get() = note.isBlank() && fix.isBlank()
    }

    /** An imported file: its name, rows and report. */
    data class Imported(val name: String, val report: ReviewReport, val items: List<Item>)

    const val ALL = "all"
    val SESSION_GROUPS = listOf("confirmed", "partial", "refuted")
    val IMPORT_GROUPS = listOf("needs review", "passed", "not scored")

    /** The longest note or fix the hub keeps. */
    const val NOTE_MAX = 4000

    private val FINDING_TONE = mapOf("confirmed" to StateTone.OK, "partial" to StateTone.WARN, "refuted" to StateTone.FAULT)
    private val IMPORT_WORD = mapOf(
        "review" to ("needs review" to StateTone.WARN),
        "passed" to ("passed" to StateTone.OK),
        "unscored" to ("not scored" to StateTone.DIM),
    )
    private val GROUP_TONE = FINDING_TONE + mapOf("needs review" to StateTone.WARN, "passed" to StateTone.OK, "not scored" to StateTone.DIM)

    fun toneOf(group: String): StateTone = GROUP_TONE[group] ?: StateTone.NEUTRAL

    /** "confirmed", "refuted", or "partial" for anything else (the card's rule). */
    fun stateOf(raw: String): String = if (raw == "confirmed" || raw == "refuted") raw else "partial"

    /** The desk key of a session finding: the same for its notice and its hub row, so notes meet. */
    fun keyOf(messageId: String) = "f:$messageId"

    /** The finding notices in this transcript, newest last, as the card reads them. */
    fun findingItems(messages: List<Message>): List<Item> = messages.mapNotNull { m ->
        val f = Findings.of(m) ?: return@mapNotNull null
        val state = f.shownState
        Item(keyOf(m.id), f.title.ifEmpty { "Untitled finding" }, state, FINDING_TONE.getValue(state), state, f.summary, f.where.ifEmpty { null }, messageId = m.id, finding = f)
    }

    /** A hub row as a desk row: no evidence card, the transcript has that. */
    fun rowItem(r: ReviewRow): Item {
        val state = stateOf(r.state)
        return Item(keyOf(r.id), r.title.ifEmpty { "Untitled finding" }, state, FINDING_TONE.getValue(state), state, r.summary, r.location.ifEmpty { null }, messageId = r.id)
    }

    /**
     * The transcript's findings, after the hub's rows for this session whose
     * notice is not loaded here (an older page), oldest first.
     */
    fun sessionItems(messages: List<Message>, rows: List<ReviewRow>): List<Item> {
        val own = findingItems(messages)
        val seen = own.mapTo(HashSet()) { it.messageId }
        return rows.filter { it.id !in seen }.sortedBy { it.createdAt }.map(::rowItem) + own
    }

    /** An imported report's rows. Keys carry the import number, so notes never move to a later file. */
    fun importItems(report: ReviewReport, importId: Int): List<Item> = report.items.mapIndexed { i, r ->
        val (word, tone) = IMPORT_WORD[r.state] ?: IMPORT_WORD.getValue("review")
        Item("i$importId:$i", r.title.ifEmpty { "Untitled result" }, word, tone, word, r.detail, r.location, r.severity)
    }

    /** Counts per group in order. Groups with none stay, so the words do not move. */
    fun breakdown(items: List<Item>, source: Source, report: ReviewReport? = null): List<Slice> {
        val t = report?.totals
        // the file's own totals count every result, the shown rows only the kept ones
        if (source == Source.IMPORT && t != null) {
            return listOf(Slice("failed", t.failed, StateTone.FAULT), Slice("passed", t.passed, StateTone.OK), Slice("not scored", t.unscored, StateTone.DIM))
        }
        val groups = if (source == Source.SESSION) SESSION_GROUPS else IMPORT_GROUPS
        return groups.map { g -> Slice(g, items.count { it.group == g }.toLong(), toneOf(g)) }
    }

    /** "2 confirmed, 1 partial, no refuted": the bar's words, for screen readers too. */
    fun breakdownWords(slices: List<Slice>): String = slices.joinToString(", ") { "${if (it.count == 0L) "no" else it.count.toString()} ${it.label}" }

    /** The rows a filter shows: one group (or all) and words found in the title, detail, place or severity. */
    fun filterItems(items: List<Item>, group: String, query: String): List<Item> {
        val q = query.trim().lowercase()
        return items.filter { i ->
            (group == ALL || i.group == group) && (q.isEmpty() || listOf(i.title, i.detail, i.location, i.severity).any { it?.lowercase()?.contains(q) == true })
        }
    }

    // ------------------------------------------------------------ draft export

    /** A fence longer than any backtick run inside, so the text cannot close it. */
    fun fenced(text: String): String {
        val run = Regex("`+").findAll(text).maxOfOrNull { it.value.length } ?: 0
        val f = "`".repeat(maxOf(3, run + 1))
        return "${f}text\n$text\n$f"
    }

    private val SPACE = Regex("[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")

    /** One line of untrusted text: no line breaks, so it cannot start a heading or a list. */
    fun line(s: String?): String = (s ?: "").replace(SPACE, " ").trim()

    private fun block(i: Item, n: Note?): String {
        val out = mutableListOf("### ${line(i.title)}", "", "- State: ${i.state}")
        i.location?.takeIf { it.isNotEmpty() }?.let { out += "- Where: ${line(it)}" }
        i.severity?.takeIf { it.isNotEmpty() }?.let { out += "- Severity: ${line(it)}" }
        if (i.detail.isNotEmpty()) out += listOf("", fenced(i.detail))
        i.finding?.oracle?.evidence?.takeIf { it.isNotEmpty() }?.let { out += listOf("", "Evidence, as recorded in the session:", "", fenced(it)) }
        n?.note?.trim()?.takeIf { it.isNotEmpty() }?.let { out += listOf("", "Notes:", "", fenced(it)) }
        n?.fix?.trim()?.takeIf { it.isNotEmpty() }?.let { out += listOf("", "Remediation:", "", fenced(it)) }
        return out.joinToString("\n")
    }

    /** The Markdown draft: the session's findings, then the imported file, each with its notes. Nothing is sent anywhere. */
    fun draftMarkdown(project: String, findings: List<Item>, imported: Imported?, notes: Map<String, Note>): String {
        val out = mutableListOf("# Review draft${if (project.isNotEmpty()) ": ${line(project)}" else ""}", "", "Draft from the Conclave review desk. Not submitted. Check every line before you share it.", "")
        out += listOf("## Findings from this session (${findings.size})", "")
        if (findings.isEmpty()) out += listOf("None.", "")
        for (i in findings) out += listOf(block(i, notes[i.key]), "")
        if (imported != null) {
            val r = imported.report
            out += listOf("## Imported ${r.format} report: ${line(imported.name)}", "", "A local file, read on this device. Not checked by Conclave.", "")
            r.totals?.let { out += listOf("Totals in the file: ${it.passed} passed, ${it.failed} failed, ${it.unscored} not scored.", "") }
            if (r.omitted > 0) out += listOf("${r.omitted} more results in the file are not listed.", "")
            for (i in imported.items) out += listOf(block(i, notes[i.key]), "")
        }
        return out.joinToString("\n").trimEnd() + "\n"
    }

    /** The draft's file name (web Download draft). */
    fun draftFileName(project: String): String = "review-draft-${project.ifEmpty { "session" }.replace(Regex("[^\\w.-]+"), "-")}.md"

    // ------------------------------------------------------------ the Review / Chat switch (web ReviewSwitch.tsx)

    /** The chat must show: a request waits on you, a message waits in the queue, or the session waits on an answer. */
    fun needsChat(asks: Int, queued: Int, waitingOnYou: Boolean): Boolean = asks > 0 || queued > 0 || waitingOnYou

    /** What the switch shows: [REVIEW], [CHAT], or [SPLIT] side by side; split needs a wide screen, else the desk. */
    const val REVIEW = "review"
    const val CHAT = "chat"
    const val SPLIT = "split"

    fun shownView(view: String, roomy: Boolean): String = if (view == SPLIT && !roomy) REVIEW else view

    /**
     * The desk gives way to the chat (web ReviewSwitch): when the chat starts
     * to need you, or you sent a message once the transcript had loaded.
     * Opening a session that already waits keeps the desk, with its line.
     */
    fun switchToChat(shown: String, wasNeeds: Boolean, needs: Boolean, wasLoaded: Boolean, wasSent: String?, sent: String?): Boolean =
        shown == REVIEW && ((needs && !wasNeeds) || (wasLoaded && sent != wasSent))

    /** The line over the desk while the chat needs you. */
    fun needsChatWords(asks: Int, queued: Int): String = when {
        asks > 0 -> "A request waits on you in the chat."
        queued > 0 -> "Your queued message is in the chat."
        else -> "The session waits on you in the chat."
    }
}
