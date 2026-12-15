package dev.conclave.client.logic

import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolUseBlock
import dev.conclave.client.model.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** One line of a unified diff, classified for coloring; [oldNo] and [newNo] once [Diffs.number] read the hunk headers. */
data class DiffLine(val kind: Kind, val text: String, val oldNo: Int? = null, val newNo: Int? = null) {
    enum class Kind { ADD, DEL, HUNK, META, CONTEXT }

    /** The number the diff shows: the old file's for a removed line, else the new file's (web Code.tsx lineNo). */
    val number: Int? get() = if (kind == Kind.DEL) oldNo else newNo
}

object Diffs {

    private val HUNK = Regex("""^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?""")
    private val HUNK_TAIL = Regex("""^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(.*)""")
    // file headers the web drops too (lib/text.ts parseDiff), so they never get a line number
    private val HEADER = Regex("""^(diff |index |new file|deleted file|similarity|rename |old mode|new mode|Index:|=+$)""")

    /** What a hunk row shows: the text after "@@ -a,b +c,d @@" (a function name, often nothing), as the web; "@@ edit 1 @@" stays. */
    fun hunkLabel(text: String): String = HUNK_TAIL.find(text)?.groupValues?.get(1)?.trim() ?: text

    /**
     * Each line with its place in the old and new file, from the hunk
     * headers ("@@ -12,3 +14,4 @@"). Lines before any header, and those
     * after a header with no numbers ("@@ edit 1 @@", one edit of a
     * MultiEdit), count from 1, as the web's diff of an edit's own strings.
     */
    fun number(lines: List<DiffLine>): List<DiffLine> {
        var old = 1
        var new = 1
        return lines.map { l ->
            when (l.kind) {
                DiffLine.Kind.HUNK -> {
                    val m = HUNK.find(l.text)
                    // a header too big for an Int counts from 1, as one with no numbers
                    old = m?.groupValues?.get(1)?.toIntOrNull() ?: 1
                    new = m?.groupValues?.get(3)?.toIntOrNull() ?: 1
                    l
                }
                DiffLine.Kind.META -> l
                DiffLine.Kind.CONTEXT -> l.copy(oldNo = old++, newNo = new++)
                DiffLine.Kind.DEL -> l.copy(oldNo = old++)
                DiffLine.Kind.ADD -> l.copy(newNo = new++)
            }
        }
    }

    fun parse(diff: String): List<DiffLine> {
        // lines the current hunk still holds, from its @@ counts (web parseDiff)
        var oldLeft = 0L
        var newLeft = 0L
        return diff.lines().let { lines ->
            // Drop one trailing empty line from a final newline.
            if (lines.isNotEmpty() && lines.last().isEmpty()) lines.dropLast(1) else lines
        }.map { line ->
            // inside a hunk, an added "++x" reads "+++x" and a removed "--x" reads "---x": lines, not file headers
            val body = (newLeft > 0 && line.startsWith("+++")) || (oldLeft > 0 && line.startsWith("---"))
            val kind = when {
                body -> if (line.startsWith("+")) DiffLine.Kind.ADD else DiffLine.Kind.DEL
                line.startsWith("+++") || line.startsWith("---") -> DiffLine.Kind.META
                HEADER.containsMatchIn(line) -> DiffLine.Kind.META
                line.startsWith("@@") -> DiffLine.Kind.HUNK
                line.startsWith("+") -> DiffLine.Kind.ADD
                line.startsWith("-") -> DiffLine.Kind.DEL
                else -> DiffLine.Kind.CONTEXT
            }
            when (kind) {
                DiffLine.Kind.HUNK -> HUNK.find(line).let { m ->
                    oldLeft = if (m == null) 0 else m.groupValues[2].ifEmpty { "1" }.toLongOrNull() ?: 0
                    newLeft = if (m == null) 0 else m.groupValues[4].ifEmpty { "1" }.toLongOrNull() ?: 0
                }
                DiffLine.Kind.ADD -> newLeft--
                DiffLine.Kind.DEL -> oldLeft--
                DiffLine.Kind.CONTEXT -> { oldLeft--; newLeft-- }
                DiffLine.Kind.META -> {}
            }
            DiffLine(kind, line)
        }
    }

    /**
     * Diff to show for an Edit/Write/MultiEdit call: the hub's unified diff when
     * the result carries one, else a simple one built from the tool input.
     */
    fun forTool(use: ToolUseBlock, result: ToolResultBlock?): List<DiffLine>? {
        result?.meta?.diff?.takeIf { it.isNotBlank() }?.let { return parse(it) }
        val input = use.input
        return when (use.name) {
            "Edit" -> {
                val old = input.string("old_string") ?: return null
                val new = input.string("new_string") ?: return null
                simple(old, new)
            }
            "MultiEdit" -> {
                val edits = input["edits"] as? JsonArray ?: return null
                edits.mapNotNull { it as? JsonObject }.flatMapIndexed { i, e ->
                    val head = listOf(DiffLine(DiffLine.Kind.HUNK, "@@ edit ${i + 1} @@"))
                    head + simple(e.string("old_string") ?: "", e.string("new_string") ?: "")
                }
            }
            "Write" -> {
                val content = input.string("content") ?: return null
                content.lines().map { DiffLine(DiffLine.Kind.ADD, "+$it") }
            }
            else -> null
        }
    }

    private fun simple(old: String, new: String): List<DiffLine> =
        old.lines().filter { old.isNotEmpty() }.map { DiffLine(DiffLine.Kind.DEL, "-$it") } +
            new.lines().filter { new.isNotEmpty() }.map { DiffLine(DiffLine.Kind.ADD, "+$it") }

    fun isEditTool(name: String): Boolean = name == "Edit" || name == "Write" || name == "MultiEdit" || name == "NotebookEdit"
}

object ToolSummary {

    /**
     * A file tool's verb and its file as the session shows it: ("Read",
     * "src/auth/redirect.ts"), relative to [cwd] when the file is inside it
     * (Paths.pathIn). Null for other tools.
     */
    fun file(name: String, input: JsonObject, cwd: String? = null): Pair<String, String>? {
        val verb = when (name) {
            "Read" -> "Read"
            "Write" -> "Write"
            "Edit", "MultiEdit", "NotebookEdit" -> "Edit"
            else -> return null
        }
        val path = input.string(if (name == "NotebookEdit") "notebook_path" else "file_path")?.trim()?.lineSequence()?.firstOrNull()?.ifEmpty { null } ?: return null
        return verb to Paths.pathIn(path, cwd)
    }

    /** One readable line for a tool call card. With [cwd], a file reads relative to the session's folder. */
    fun of(name: String, input: JsonObject, cwd: String? = null): String {
        fun s(key: String) = input.string(key)?.trim()?.lineSequence()?.firstOrNull()
        file(name, input, cwd)?.let { (verb, path) -> return "$verb $path" }
        val detail = when (name) {
            "Bash" -> s("command")?.let { "Run: $it" }
            "Glob" -> s("pattern")?.let { "Find $it" }
            "Grep" -> s("pattern")?.let { "Search \"$it\"" }
            "WebFetch" -> s("url")?.let { "Fetch $it" }
            "WebSearch" -> s("query")?.let { "Web search \"$it\"" }
            "Task" -> s("description")?.let { "Subagent: $it" }
            "Delegate" -> (s("description") ?: s("prompt"))?.let { "${if (s("to") == "assistant") "Assistant" else "Code"}: $it" }
            "TodoWrite" -> "Update todo list"
            "AskUserQuestion" -> "Ask a question"
            "Skill" -> s("skill")?.let { "Use skill $it" }
            else -> null
        }
        if (detail != null) return detail
        val firstString = input.entries.firstOrNull { (_, v) -> v is JsonPrimitive && v.isString }
            ?.let { (it.value as JsonPrimitive).content.lineSequence().firstOrNull() }
        return if (firstString.isNullOrBlank()) name else "$name: $firstString"
    }
}
