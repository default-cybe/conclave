package dev.conclave.client.logic

import dev.conclave.client.model.Checkpoint
import dev.conclave.client.model.ContentBlock
import dev.conclave.client.model.DocumentBlock
import dev.conclave.client.model.ImageBlock
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.Message
import dev.conclave.client.model.Role
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionFile
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.ShellInfo
import dev.conclave.client.model.TextBlock
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolUseBlock
import dev.conclave.client.model.WorkflowRun
import dev.conclave.client.model.WorkflowRunStatus
import dev.conclave.client.model.string
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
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

/** A task of the session that ended, for the Background tasks card. */
data class FinishedTask(val key: String, val title: String, val word: String, val failed: Boolean, val at: Long)

/** Where a URL-only file's bytes come from (SessionDetails.urlSource). */
sealed class UrlSource {
    class Inline(val bytes: ByteArray) : UrlSource()
    /** On the hub: read with its token. */
    data class Hub(val url: String) : UrlSource()
    /** Anywhere else: read without the hub's token. */
    data class Web(val url: String) : UrlSource()
}

/**
 * Decoded thumbnails of one session panel, at most [max], the least used
 * out first. Only a value that loaded is kept: a failure or a cancel (the
 * thumbnail scrolled away) loads again next time.
 */
class ThumbCache<V : Any>(private val max: Int = 60) {
    private val map = object : LinkedHashMap<String, V>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>?) = size > max
    }

    @Synchronized fun peek(key: String): V? = map[key]

    suspend fun get(key: String, load: suspend () -> V): V {
        peek(key)?.let { return it }
        val v = load()
        synchronized(this) { map[key] = v }
        return v
    }

    @Synchronized fun size(): Int = map.size
}

/** One load at a time: a new one cancels the one before, so an older answer never lands after a newer one. */
class LatestJob {
    private var job: Job? = null

    @Synchronized fun launch(scope: CoroutineScope, block: suspend CoroutineScope.() -> Unit): Job {
        job?.cancel()
        return scope.launch(block = block).also { job = it }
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

    /** "+12 −3" for the Changes card, "Device offline", "2 files" without a diff, "Not loaded" when the hub did not answer, or "None". */
    fun changesValue(files: List<DiffFile>, extra: Int, offline: Boolean, failed: Boolean = false): String = when {
        offline -> "Device offline"
        files.isNotEmpty() -> "+${files.sumOf { it.added }} \u2212${files.sumOf { it.removed }}"
        extra > 0 -> if (extra == 1) "1 file" else "$extra files"
        failed -> "Not loaded"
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

    /** A running task's word: "paused", "queued", "waiting for the limit", else "running" (web RunningRow). */
    fun taskWord(t: RunningTask): String = when (t) {
        is RunningTask.Flow -> WorkflowWords.runWord(t.run.status)
        is RunningTask.Agent -> when (t.child?.status) {
            SessionStatus.PAUSED -> "paused"
            SessionStatus.WAITING_RESET -> "waiting for the limit"
            else -> "running"
        }
    }

    /**
     * What ran and ended, newest first (web TasksCard finished): the
     * session's workflow runs that are over, its subagents with a result
     * that no longer work, and its shells that ended.
     */
    fun finished(
        session: Session,
        messages: List<Message>,
        results: Map<String, ToolResultBlock>,
        runs: List<WorkflowRun>,
        sessions: List<Session>,
        shells: List<BackgroundShell>,
    ): List<FinishedTask> {
        val out = ArrayList<FinishedTask>()
        for (r in runs) {
            if (r.sessionId != session.id || r.parentRunId != null || WorkflowWords.isLive(r.status)) continue
            out += FinishedTask("w:${r.id}", "Workflow ${r.name}", WorkflowWords.runWord(r.status), r.status == WorkflowRunStatus.FAILED, r.finishedAt ?: r.createdAt)
        }
        for (m in messages) {
            if (m.role != Role.ASSISTANT) continue
            for (use in m.content.filterIsInstance<ToolUseBlock>()) {
                if (!Work.isTask(use)) continue
                val result = results[use.id] ?: continue
                val child = Tasks.child(use, result, session.id, sessions)
                if (Tasks.running(use, result, child, session)) continue
                val failed = result.isError || (result.meta?.background == true && child?.status == SessionStatus.ERROR)
                val agent = Tasks.agentOf(use, result, child)
                out += FinishedTask("t:${use.id}", "Subagent ${agent?.let { "$it: " } ?: ""}${Tasks.description(use)}", if (failed) "failed" else "done", failed, m.createdAt)
            }
        }
        for (sh in shells) if (sh.state != "running") out += FinishedTask("b:${sh.id}", "Shell ${sh.description ?: sh.command}", sh.word, sh.state == "failed", sh.startedAt)
        return out.sortedByDescending { it.at }
    }

    /**
     * Where a file with only a URL is (core session/files.ts safeUrl): a
     * data: URL is its bytes; a hub path ("/api/...") or an /api/ address on
     * the hub's own origin is read with the hub's token; any other http(s)
     * address is read without it, so the token never leaves the hub.
     */
    fun urlSource(url: String, hub: String): UrlSource? {
        if (url.startsWith("data:", ignoreCase = true)) {
            val comma = url.indexOf(',').takeIf { it > 0 } ?: return null
            val head = url.substring(5, comma)
            val body = url.substring(comma + 1)
            val bytes = if (head.endsWith(";base64", ignoreCase = true)) runCatching { Base64.getDecoder().decode(body) }.getOrNull() ?: return null
            else java.net.URLDecoder.decode(body, Charsets.UTF_8).toByteArray()
            return UrlSource.Inline(bytes)
        }
        if (!url.startsWith("/api/") && !url.startsWith("http://", true) && !url.startsWith("https://", true)) return null
        val base = hub.toHttpUrlOrNull() ?: return null
        val u = base.resolve(url) ?: return null
        val sameOrigin = u.scheme == base.scheme && u.host == base.host && u.port == base.port
        return if (sameOrigin && u.encodedPath.startsWith("/api/")) UrlSource.Hub(u.toString()) else UrlSource.Web(u.toString())
    }

    // -----------------------------------------------------------------------
    // Files tab
    // -----------------------------------------------------------------------

    /** The Files tab's groups, in order, with their words. */
    val GROUPS = listOf("generated" to "Generated", "screenshot" to "Screenshots", "uploaded" to "Uploaded")

    /** Pictures and videos go in the grid; the rest are rows. An SVG is a row: the grid's thumbnails cannot draw one, a tap opens its preview. */
    fun isMedia(f: SessionFile): Boolean =
        (f.mediaType.startsWith("image/") && !f.mediaType.startsWith("image/svg")) || f.mediaType.startsWith("video/")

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
