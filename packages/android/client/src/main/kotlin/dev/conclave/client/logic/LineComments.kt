package dev.conclave.client.logic

import kotlinx.serialization.Serializable

/**
 * A comment the owner leaves on lines of a diff (web lineComments.ts). They
 * collect per session in the tray over the composer and go to the agent as
 * one message: file:line, the quoted lines and the comment. Kept on disk
 * per session with the draft (DraftStore), so a deleted session and a sign
 * out drop them.
 */
@Serializable
data class LineComment(
    val id: String,
    val path: String,
    /** The first line's number: the new file's, or the old file's when every line was removed. */
    val line: Int? = null,
    val endLine: Int? = null,
    /** Every quoted line was removed, so the numbers are the old file's. */
    val removed: Boolean? = null,
    /** The lines as the diff shows them, each with its sign ("+", "-" or " "). */
    val quote: String,
    val text: String,
    /** A workflow branch the diff came from, not the session's own folder. */
    val branch: String? = null,
    /** An element picked in the Preview: quote is the hub's text, already fenced as untrusted page data. */
    val pick: Boolean? = null,
)

/** Where picked lines are: the first and last number, and whether they are the old file's (web diffSpan). */
data class DiffSpan(val line: Int? = null, val endLine: Int? = null, val removed: Boolean = false)

object LineComments {

    private fun body(lines: List<DiffLine>) = lines.filter { it.kind == DiffLine.Kind.ADD || it.kind == DiffLine.Kind.DEL || it.kind == DiffLine.Kind.CONTEXT }

    /** The picked lines' place; hunk and meta lines are left out. */
    fun span(lines: List<DiffLine>): DiffSpan {
        val b = body(lines)
        val removed = b.isNotEmpty() && b.all { it.kind == DiffLine.Kind.DEL }
        val nums = if (removed) b.mapNotNull { it.oldNo } else b.filter { it.kind != DiffLine.Kind.DEL }.mapNotNull { it.newNo }
        val first = nums.firstOrNull()
        val last = nums.lastOrNull()
        return DiffSpan(first, last?.takeIf { it != first }, removed)
    }

    /** "line 12", "lines 12-14", "(removed)" after them; "these lines" with no numbers. The comment box says it. */
    fun spanWords(s: DiffSpan): String {
        val line = s.line ?: return "these lines"
        val at = if (s.endLine == null) "line $line" else "lines $line-${s.endLine}"
        return at + if (s.removed) " (removed)" else ""
    }

    /** A comment on these lines of a diff (hunk and meta rows are left out); null with no words. */
    fun on(path: String, lines: List<DiffLine>, text: String, id: String, branch: String? = null): LineComment? {
        val words = text.trim()
        if (words.isEmpty()) return null
        val b = body(lines)
        val s = span(b)
        val quote = b.joinToString("\n") { l ->
            val bare = if (l.kind == DiffLine.Kind.CONTEXT) l.text.removePrefix(" ") else l.text.drop(1)
            SIGN.getValue(l.kind) + bare
        }
        return LineComment(id, path, s.line, s.endLine, if (s.removed) true else null, quote, words, branch)
    }

    private val SIGN = mapOf(DiffLine.Kind.ADD to "+", DiffLine.Kind.DEL to "-", DiffLine.Kind.CONTEXT to " ")

    /** "src/a.ts:12-14", "(removed)" when the numbers are the old file's, "on branch x" for a workflow branch. */
    fun place(c: LineComment): String {
        val at = when {
            c.line == null -> ""
            c.endLine != null -> ":${c.line}-${c.endLine}"
            else -> ":${c.line}"
        }
        return c.path + at + (if (c.removed == true) " (removed)" else "") + (c.branch?.let { " on branch $it" } ?: "")
    }

    /** "on the diff", "on the Preview", or both. */
    fun whereWords(list: List<LineComment>): String = when {
        list.all { it.pick == true } -> "on the Preview"
        list.any { it.pick == true } -> "on the diff and the Preview"
        else -> "on the diff"
    }

    /** The tray's line: "3 comments on the diff". */
    fun trayWords(list: List<LineComment>): String =
        "${list.size} ${if (list.size == 1) "comment" else "comments"} ${if (list.all { it.pick == true }) "on the Preview" else "on the diff"}"

    /** The one message the agent gets: each place, the quoted lines in a diff block, then the comment. */
    fun format(list: List<LineComment>): String {
        val parts = list.map { c ->
            // a pick's quote is page data the hub fenced as untrusted; it goes as it came
            if (c.pick == true) return@map "${c.text}\n${c.quote}"
            var fence = "```"
            while (c.quote.contains(fence)) fence += "`"
            "${place(c)}\n${fence}diff\n${c.quote}\n$fence\n${c.text}"
        }
        val head = if (list.size == 1) "A comment" else "${list.size} comments"
        return "$head ${whereWords(list)}:\n\n${parts.joinToString("\n\n")}"
    }

    /** A new comment id, as the web makes them. */
    fun newId(now: Long = System.currentTimeMillis()): String =
        "c" + now.toString(36) + (1..4).map { "abcdefghijklmnopqrstuvwxyz0123456789".random() }.joinToString("")
}
