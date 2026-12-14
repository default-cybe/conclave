package dev.conclave.client.logic

import dev.conclave.client.model.Checkpoint
import dev.conclave.client.model.ContentBlock
import dev.conclave.client.model.DocumentBlock
import dev.conclave.client.model.ImageBlock
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.Message
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionFile
import dev.conclave.client.model.ShellInfo
import dev.conclave.client.model.TextBlock
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolUseBlock
import dev.conclave.client.model.string
import java.util.Base64
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/*
 * The session panel (web features/chat/ContextPanel.tsx, panel.ts, FilesTab.tsx;
 * iPad SessionDetails.swift): its cards by the session's kind, the files of a
 * diff with their counts, checkpoint labels, the memory it used, its
 * background shells, and the Files tab's groups and bytes.
 */

/** The cards of the Details tab. */
enum class PanelCard { CONTEXT, ENVIRONMENT, PLAN, CHANGES, TASKS, MEMORY }

/** One file of a session's diff, with its added and removed counts (web parseDiff). */
data class DiffFile(val path: String, val added: Int = 0, val removed: Int = 0, val lines: List<DiffLine> = emptyList())

/** A shell Bash run_in_background started. [state]: running, completed, failed, killed or gone (a restart ended it). */
data class BackgroundShell(val id: String, val command: String, val description: String?, val startedAt: Long, val state: String, val toolUseId: String) {
    /** "running", "done", "failed", "stopped", "ended". */
    val word: String get() = when (state) {
        "running" -> "running"
        "killed" -> "stopped"
        "failed" -> "failed"
        "gone" -> "ended"
        else -> "done"
    }
}

object SessionDetails {

    /** Code has every card; the assistant works on the hub with no folder of yours; a chat has its Context and the memory it used. */
    fun cards(s: Session): List<PanelCard> = when {
        s.isChat -> listOf(PanelCard.CONTEXT, PanelCard.MEMORY)
        s.agent == "assistant" -> listOf(PanelCard.CONTEXT, PanelCard.PLAN, PanelCard.TASKS, PanelCard.MEMORY)
        else -> PanelCard.entries
    }

    /** The end of a path, where the project is (web shortPath(cwd, 2)). */
    fun shortPath(cwd: String): String {
        val parts = cwd.split('/').filter { it.isNotEmpty() }
        if (parts.size <= 2) return cwd.ifEmpty { "~" }
        return ".../" + parts.takeLast(2).joinToString("/")
    }

    /** The files of a unified diff with their counts. A "--- " or "+++ " line inside a hunk is a line. */
    fun diffFiles(diff: String): List<DiffFile> {
        data class F(var path: String, var added: Int = 0, var removed: Int = 0, val lines: MutableList<DiffLine> = mutableListOf())
        val files = mutableListOf<F>()
        var inHunk = false
        val meta = listOf("index ", "new file", "deleted file", "similarity", "rename ", "old mode", "new mode")
        for (raw in diff.replace("\r", "").split('\n')) {
            if (raw.startsWith("diff --git")) {
                files += F(raw.substringAfter(" b/", "file"))
                inHunk = false
                continue
            }
            if (!inHunk && raw.startsWith("+++ ")) {
                val p = raw.drop(4).removePrefix("b/").trim()
                if (files.isEmpty()) files += F(p) else if (p != "/dev/null") files.last().path = p
                continue
            }
            if (!inHunk && raw.startsWith("--- ")) {
                if (files.isEmpty()) files += F(raw.drop(4).removePrefix("a/"))
                continue
            }
            if (!inHunk && meta.any { raw.startsWith(it) }) continue
            if (files.isEmpty()) {
                if (raw.isEmpty()) continue
                files += F("file")
            }
            if (raw.startsWith("@@")) inHunk = true
            if (raw.isEmpty() && !inHunk) continue
            val f = files.last()
            val kind = when {
                raw.startsWith("@@") -> DiffLine.Kind.HUNK
                raw.startsWith("+") -> DiffLine.Kind.ADD
                raw.startsWith("-") -> DiffLine.Kind.DEL
                else -> DiffLine.Kind.CONTEXT
            }
            if (kind == DiffLine.Kind.ADD) f.added++
            if (kind == DiffLine.Kind.DEL) f.removed++
            f.lines += DiffLine(kind, raw)
        }
        return files.map { DiffFile(it.path, it.added, it.removed, it.lines) }
    }

    /** "+12 −3" for the Changes card, "Device offline", "2 files" without a diff, or "None". */
    fun changesValue(files: List<DiffFile>, extra: Int, offline: Boolean): String = when {
        offline -> "Device offline"
        files.isNotEmpty() -> "+${files.sumOf { it.added }} \u2212${files.sumOf { it.removed }}"
        extra > 0 -> if (extra == 1) "1 file" else "$extra files"
        else -> "None"
    }

    private val EDITS = setOf("Edit", "Write", "MultiEdit", "NotebookEdit")

    /** "Before editing auth.ts" from the first edit after the checkpoint, "Before git commit" for a command, else "Checkpoint 9f3c2a7". */
    fun checkpointLabel(c: Checkpoint, messages: List<Message>): String {
        for (m in messages) {
            if (m.seq < c.seq) continue
            for (b in m.content) {
                if (b !is ToolUseBlock) continue
                if (b.name in EDITS) {
                    val p = b.input.string("file_path") ?: b.input.string("path") ?: ""
                    if (p.isNotEmpty()) return "Before editing ${p.substringAfterLast('/')}"
                }
                if (b.name == "Bash") return "Before ${(b.input.string("command") ?: "a command").split(' ').take(2).joinToString(" ")}"
            }
        }
        return "Checkpoint ${c.commit.take(7)}"
    }

    /** The memories given to this session (meta.recalled or meta.memories), plus what it learned. */
    fun memoryUsed(memories: List<MemoryEntry>, messages: List<Message>, sessionId: String): List<MemoryEntry> {
        val ids = HashSet<String>()
        for (m in messages) {
            val r = m.meta?.get("recalled") ?: m.meta?.get("memories")
            (r as? JsonArray)?.forEach { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content?.let(ids::add) }
        }
        return memories.filter { it.id in ids || it.sourceSessionId == sessionId }
    }

    /** A memory's line under it: "Learned here" for one this session wrote, else "fact, used 3 times". */
    fun memoryCite(m: MemoryEntry, sessionId: String, now: Long = System.currentTimeMillis()): String =
        if (m.sourceSessionId == sessionId) "Learned here ${Format.relative(m.createdAt, now)}".trimEnd()
        else "${m.kind.wire}, ${if (m.useCount == 1L) "used once" else "used ${m.useCount} times"}"

    private val SHELL_ID = Regex("""\bid (bash_\d+)""")
    private val STATES = setOf("running", "completed", "failed", "killed")

    private fun str(e: kotlinx.serialization.json.JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    /**
     * The shells Bash run_in_background started, with the last state BashOutput
     * or KillShell said. With [hub] (what the hub holds now) the hub decides: a
     * shell it has not got is gone, one the transcript lost is listed from it.
     * Oldest first (web panel.ts backgroundShells).
     */
    fun shells(messages: List<Message>, hub: List<ShellInfo>?): List<BackgroundShell> {
        val byId = LinkedHashMap<String, BackgroundShell>()
        val calls = HashMap<String, Pair<ToolUseBlock, Long>>()
        for (m in messages) for (b in m.content) {
            if (b is ToolUseBlock) {
                calls[b.id] = b to m.createdAt
                continue
            }
            if (b !is ToolResultBlock) continue
            val (call, at) = calls[b.toolUseId] ?: continue
            val said = b.text
            val background = (call.input["run_in_background"] as? JsonPrimitive)?.booleanOrNull == true
            if (call.name == "Bash" && background && !b.isError) {
                val id = str(b.meta?.shellId) ?: SHELL_ID.find(said)?.groupValues?.get(1) ?: continue
                byId[id] = BackgroundShell(id, call.input.string("command") ?: "", call.input.string("description"), at, "running", b.toolUseId)
            } else if (call.name == "BashOutput" || call.name == "KillShell") {
                val id = str(b.meta?.shellId) ?: call.input.string("bash_id") ?: call.input.string("shell_id") ?: continue
                val sh = byId[id] ?: continue
                val st = str(b.meta?.status)
                byId[id] = when {
                    call.name == "KillShell" && !b.isError && said.startsWith("Killed") -> sh.copy(state = "killed")
                    st != null && st in STATES -> sh.copy(state = st)
                    b.isError && said.contains("No background shell") -> sh.copy(state = "gone")
                    else -> sh
                }
            }
        }
        if (hub != null) {
            // ids start again at bash_1 after a restart: match by the call that started it
            val byCall = hub.filter { it.toolUseId != null }.associateBy { it.toolUseId!! }
            for ((k, sh) in byId.entries.toList()) {
                val h = byCall[sh.toolUseId]
                byId[k] = if (h != null) sh.copy(state = h.status.takeIf { it in STATES } ?: "running") else if (sh.state == "running") sh.copy(state = "gone") else sh
            }
            val known = byId.values.map { it.toolUseId }.toSet()
            for (h in hub) {
                val t = h.toolUseId ?: continue
                if (t in known) continue
                byId["hub:$t"] = BackgroundShell(h.id, h.command, h.description, h.startedAt, h.status.takeIf { it in STATES } ?: "running", t)
            }
        }
        return byId.values.sortedBy { it.startedAt }
    }

    // -----------------------------------------------------------------------
    // Files tab
    // -----------------------------------------------------------------------

    /** The Files tab's groups, in order, with their words. */
    val GROUPS = listOf("generated" to "Generated", "screenshot" to "Screenshots", "uploaded" to "Uploaded")

    /** Pictures and videos go in the grid; the rest are rows. */
    fun isMedia(f: SessionFile): Boolean = f.mediaType.startsWith("image/") || f.mediaType.startsWith("video/")

    private val FENCE = Regex("```([\\w-]*)[^\\n]*\\n([\\s\\S]*?)```")

    /** The HTML and SVG pages in a reply's text, as core session/files.ts pagesIn. */
    fun pagesIn(text: String): List<String> {
        if (!text.contains("```")) return emptyList()
        return FENCE.findAll(text).mapNotNull { m ->
            val lang = m.groupValues[1].lowercase()
            val code = m.groupValues[2]
            val page = lang == "html" || lang == "htm" || lang == "svg" || (lang == "xml" && code.trimStart().let { it.startsWith("<svg") || (it.startsWith("<?xml") && it.contains("<svg")) })
            code.takeIf { page }
        }.toList()
    }

    /** A file's bytes from the block it is in (a picture, a document, a tool's picture or a page in a reply); null when the block holds none. */
    fun bytesOf(f: SessionFile, block: ContentBlock?): ByteArray? {
        if (f.page != null) return (block as? TextBlock)?.let { pagesIn(it.text).getOrNull(f.page) }?.toByteArray()
        val data = when (block) {
            is ImageBlock -> block.data
            is DocumentBlock -> block.data
            is ToolResultBlock -> ((block.content as? JsonArray)?.getOrNull(f.part ?: -1) as? JsonObject)?.let { p ->
                str(p["data"]) ?: str((p["source"] as? JsonObject)?.get("data"))
            }
            else -> null
        } ?: return null
        return runCatching { Base64.getDecoder().decode(data) }.getOrNull()
    }
}
