package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import dev.conclave.client.model.MemoryConnection
import dev.conclave.client.model.MemoryConnectionPreset
import dev.conclave.client.model.MemoryConnectionStatus
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.MemoryExport
import dev.conclave.client.model.MemoryFileImport
import dev.conclave.client.model.MemoryGraph
import dev.conclave.client.model.MemoryKind
import dev.conclave.client.model.MemorySyncResult
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/** The Memory page's Notes, Connections and Share words (web features/memory/words.ts, Notes.tsx; iPad MemoryConnectionWords). */
object MemoryConnectionWords {
    fun typeName(t: String): String = mapOf("basic-memory" to "Basic Memory", "mcp" to "MCP", "http" to "HTTP", "mem0" to "mem0", "cognee" to "Cognee")[t] ?: t

    val MODES = listOf("mirror", "read", "external")

    /** The mode's label and its words. */
    fun mode(m: String): Pair<String, String> = when (m) {
        "read" -> "Read" to "Search and import only"
        "external" -> "External" to "Saves here instead of Conclave"
        else -> "Mirror" to "Saves here and in Conclave"
    }

    /** The store's address: its url, mcpServers entry, command, or the type's default. */
    fun whereOf(c: MemoryConnection): String {
        val s = { k: String -> c.options[k].str()?.ifEmpty { null } }
        s("url")?.let { return it }
        s("server")?.let { return "mcpServers.$it" }
        s("command")?.let { cmd -> return (listOf(cmd) + ((c.options["args"] as? JsonArray)?.mapNotNull { it.str() } ?: emptyList())).joinToString(" ") }
        if (c.type == "basic-memory") return "uvx basic-memory mcp"
        if (c.type == "mcp" && s("preset") != "custom") return "npx @modelcontextprotocol/server-memory"
        if (c.type == "mem0") return "api.mem0.ai"
        return ""
    }

    enum class Tone { OK, FAULT, WARN, DIM }

    data class State(val word: String, val tone: Tone, val detail: String?)

    /** "ok", "failed" with the hub's message, "resting until 14:05", "off", "not checked yet". */
    fun state(s: MemoryConnectionStatus, now: Long, zone: ZoneId = ZoneId.systemDefault()): State {
        val state = if (s.state == "backoff" && (s.retryAt ?: Long.MAX_VALUE) <= now) "error" else s.state
        return when (state) {
            "ok" -> State("ok", Tone.OK, null)
            "disabled" -> State("off", Tone.DIM, null)
            "backoff" -> {
                val at = s.retryAt?.let { " until " + DateTimeFormatter.ofPattern("HH:mm").format(Instant.ofEpochMilli(it).atZone(zone)) }.orEmpty()
                State("resting$at", Tone.WARN, s.lastError ?: "Failed ${s.failures} times in a row. Live search skips it for now.")
            }
            "error" -> State("failed", Tone.FAULT, s.lastError)
            else -> State("not checked yet", Tone.DIM, null)
        }
    }

    fun sync(r: MemorySyncResult): String {
        val parts = mutableListOf("${r.added} added", "${r.updated} updated", "${r.removed} removed", "${r.unchanged} unchanged")
        if (r.skipped > 0) parts += "${r.skipped} skipped"
        return parts.joinToString(", ")
    }

    /** "search, save, import" from the capabilities, or "Nothing yet". */
    fun capabilities(c: JsonObject): String {
        val can = listOf("search" to "search", "write" to "save", "pull" to "import")
            .filter { (c[it.first] as? JsonPrimitive)?.booleanOrNull == true }.map { it.second }
        return if (can.isEmpty()) "Nothing yet" else can.joinToString(", ")
    }

    private val TOOL_TAGS = mapOf("claude-code" to "Claude Code", "codex" to "Codex", "gemini" to "Gemini CLI", "opencode" to "OpenCode")

    /** Where an imported note came from ("Basic Memory", "Goals", "Claude Code memory files"), and the tags left to show. */
    fun origin(tags: List<String>, connections: List<MemoryConnection>): Pair<String?, List<String>> {
        tags.firstOrNull { it.startsWith("source:") }?.let { source ->
            val id = source.removePrefix("source:")
            val rest = tags.filter { it != "imported" && !it.startsWith("source:") && !(id == "@goals" && it == "goal") }
            if (id == "@goals") return "Goals" to rest
            return (connections.firstOrNull { it.id == id }?.name ?: id) to rest
        }
        tags.firstOrNull { it in TOOL_TAGS }?.let { tool -> return "${TOOL_TAGS[tool]} memory files" to tags.filter { it != tool } }
        return null to tags
    }

    /** Profile notes first (always given to agents), most important then most used; the rest keep their order. */
    fun ordered(notes: List<MemoryEntry>): List<MemoryEntry> {
        val profile = notes.filter { it.kind == MemoryKind.PROFILE }.sortedWith(compareByDescending<MemoryEntry> { it.importance }.thenByDescending { it.useCount })
        return profile + notes.filter { it.kind != MemoryKind.PROFILE }
    }
}

/** The Add a connection form (web ConnectionForm.tsx and words.ts FIELD; iPad MemoryConnectionForm). */
object MemoryConnectionForm {
    enum class Kind { TEXT, SECRET, HEADERS, ENV, JSON }

    data class Field(val key: String, val optional: Boolean)

    data class Info(val label: String, val help: String, val kind: Kind, val placeholder: String)

    private val INFO = mapOf(
        "project" to Info("Project", "A Basic Memory project. Empty uses its default project.", Kind.TEXT, "main"),
        "folder" to Info("Folder", "Folder in the project for notes Conclave writes.", Kind.TEXT, "conclave"),
        "server" to Info("MCP server", "The name of a server in MCP servers. Agents keep its tools too.", Kind.TEXT, "basic-memory"),
        "url" to Info("URL", "Where the store listens. A Tailscale name works.", Kind.TEXT, "http://notes-box:8000/mcp"),
        "headers" to Info("Headers", "One per line, Name: value. Authorization and X-API-Key values move to the secrets store.", Kind.HEADERS, "Authorization: Bearer \u2026"),
        "env" to Info("Environment", "One per line, NAME=value. Set MEMORY_FILE_PATH, or the graph lands in the npx cache and is lost on update.", Kind.ENV, "MEMORY_FILE_PATH=/srv/memory-graph.jsonl"),
        "entity" to Info("Entity", "The entity new facts are added to as observations.", Kind.TEXT, "user"),
        "searchTool" to Info("Search tool", "The tool that takes a query and returns notes.", Kind.TEXT, "search"),
        "searchArgs" to Info("Search arguments", "JSON. Placeholders: {{query}} and {{limit}}.", Kind.JSON, ""),
        "writeTool" to Info("Write tool", "Leave empty for a store you only read. Then the mode must be Read.", Kind.TEXT, "add_memory"),
        "writeArgs" to Info("Write arguments", "JSON. Placeholders: {{title}}, {{content}}, {{text}}, {{kind}}, {{tags}}.", Kind.JSON, ""),
        "resultPath" to Info("Result path", "Where the rows are in the tool result. Empty finds them on its own.", Kind.TEXT, "results"),
        "apiKey" to Info("API key", "Moved to the secrets store when you save. It is never shown again.", Kind.SECRET, "m0-\u2026"),
        "userId" to Info("User id", "Every note is filed under this user.", Kind.TEXT, "conclave"),
        "dataset" to Info("Dataset", "The Cognee dataset notes go into.", Kind.TEXT, "conclave"),
        "searchType" to Info("Search type", "CHUNKS returns stored text without an LLM call. GRAPH_COMPLETION costs an LLM call per turn.", Kind.TEXT, "CHUNKS"),
        "listPath" to Info("List path", "A GET route that lists every note. Needed to import.", Kind.TEXT, "/all"),
    )

    /** Example URLs per store type, for an empty URL field. */
    private val URL_HINT = mapOf("basic-memory" to "http://notes-box:8000/mcp", "mcp" to "http://memory.lan:8000/mcp", "mem0" to "http://mem0:8888", "cognee" to "http://cognee:8000", "http" to "http://notes.lan:8080")

    private val SECRETISH = Regex("key|token|secret|password", RegexOption.IGNORE_CASE)

    fun info(key: String, type: String = ""): Info {
        INFO[key]?.let { i -> return if (key == "url" && URL_HINT[type] != null) i.copy(placeholder = URL_HINT.getValue(type)) else i }
        return Info(key, "", if (SECRETISH.containsMatchIn(key)) Kind.SECRET else Kind.TEXT, "")
    }

    fun fields(p: MemoryConnectionPreset): List<Field> = p.fields.map { if (it.endsWith("?")) Field(it.dropLast(1), true) else Field(it, false) }

    private val pretty = Json { prettyPrint = true; prettyPrintIndent = "  " }

    /** The template's value of a field as editable text: lines for headers and env, pretty JSON for json. */
    fun text(key: String, v: JsonElement?): String {
        if (v == null || v is JsonNull) return ""
        return when (val k = info(key).kind) {
            Kind.HEADERS, Kind.ENV -> {
                val sep = if (k == Kind.HEADERS) ": " else "="
                (v as? JsonObject).orEmpty().entries.sortedBy { it.key }.joinToString("\n") { it.key + sep + (it.value.str() ?: "") }
            }
            Kind.JSON -> pretty.encodeToString(JsonElement.serializer(), v)
            else -> v.str() ?: (v as? JsonPrimitive)?.doubleOrNull?.toLong()?.toString() ?: ""
        }
    }

    private val ENV_NAME = Regex("^[A-Za-z_][A-Za-z0-9_]*$")
    private val ACRONYM = Regex("^[A-Z]{2,}\\b")

    /** The input POST /api/memory/connections and /test take, and an error per field that cannot be read. */
    fun build(p: MemoryConnectionPreset, name: String, mode: String, search: Boolean, timeout: String, values: Map<String, String>): Pair<JsonObject, Map<String, String>> {
        val errors = mutableMapOf<String, String>()
        val options = (p.template["options"] as? JsonObject).orEmpty().toMutableMap()
        for (f in fields(p)) {
            val raw = values[f.key].orEmpty()
            val text = raw.trim()
            when (val kind = info(f.key).kind) {
                Kind.HEADERS, Kind.ENV -> {
                    val headers = kind == Kind.HEADERS
                    val rec = linkedMapOf<String, JsonElement>()
                    for ((i, line) in raw.split("\n").withIndex()) {
                        val l = line.trim()
                        if (l.isEmpty()) continue
                        val parts = l.split(if (headers) ":" else "=", limit = 2).map { it.trim() }
                        val nameOk = parts.size == 2 && parts[0].isNotEmpty() && (if (headers) ' ' !in parts[0] else ENV_NAME.matches(parts[0]))
                        if (!nameOk) {
                            errors[f.key] = "Line ${i + 1} should look like ${if (headers) "Name: value" else "NAME=value"}."
                            break
                        }
                        if (parts[1].isNotEmpty()) rec[parts[0]] = JsonPrimitive(parts[1])
                    }
                    if (rec.isEmpty()) options.remove(f.key) else options[f.key] = JsonObject(rec)
                }
                Kind.JSON -> if (text.isEmpty()) {
                    options.remove(f.key)
                } else {
                    val v = runCatching { ConclaveJson.parseToJsonElement(text) }.getOrNull()
                    if (v != null) options[f.key] = v else errors[f.key] = "This is not valid JSON. Check the quotes and commas."
                }
                Kind.TEXT, Kind.SECRET -> when {
                    text.isNotEmpty() -> options[f.key] = JsonPrimitive(text)
                    f.optional -> options.remove(f.key)
                    else -> {
                        options[f.key] = JsonPrimitive("")
                        val label = info(f.key).label
                        errors[f.key] = "Fill in the ${if (ACRONYM.containsMatchIn(label)) label else label.lowercase()}."
                    }
                }
            }
        }
        val input = linkedMapOf<String, JsonElement>("type" to JsonPrimitive(p.type), "mode" to JsonPrimitive(mode), "search" to JsonPrimitive(search), "options" to JsonObject(options))
        name.trim().takeIf { it.isNotEmpty() }?.let { input["name"] = JsonPrimitive(it) }
        val t = timeout.trim()
        if (t.isNotEmpty()) {
            val ms = t.toIntOrNull()
            if (ms != null && ms in 200..60_000) input["timeoutMs"] = JsonPrimitive(ms) else errors["timeoutMs"] = "Use a number of milliseconds between 200 and 60000."
        }
        return JsonObject(input) to errors
    }

    /** A custom MCP store with no write tool can only be read. */
    fun readOnly(input: JsonObject): Boolean {
        val o = (input["options"] as? JsonObject).orEmpty()
        return input["type"].str() == "mcp" && o["preset"].str() == "custom" && o["writeTool"].str().orEmpty().isBlank()
    }

    /** The template's starting values: name, mode, search, timeout and each field's text. */
    fun start(p: MemoryConnectionPreset): Start {
        val t = p.template
        val opts = (t["options"] as? JsonObject).orEmpty()
        return Start(
            name = t["name"].str() ?: MemoryConnectionWords.typeName(p.type),
            mode = t["mode"].str() ?: "mirror",
            search = (t["search"] as? JsonPrimitive)?.booleanOrNull ?: true,
            timeout = ((t["timeoutMs"] as? JsonPrimitive)?.doubleOrNull ?: 2500.0).toLong().toString(),
            values = fields(p).associate { it.key to text(it.key, opts[it.key]) },
        )
    }

    data class Start(val name: String, val mode: String, val search: Boolean, val timeout: String, val values: Map<String, String>)

    private fun JsonObject?.orEmpty(): Map<String, JsonElement> = this ?: emptyMap()
}

/** Memory > Import & export words (web ImportExport.tsx; iPad MemoryFileWords). */
object MemoryFileWords {
    val SOURCES = mapOf("claude-code" to "Claude Code", "codex" to "Codex", "gemini" to "Gemini CLI", "opencode" to "OpenCode", "file" to "File")
    private val KINDS = mapOf("profile" to "Profile", "fact" to "Fact", "procedure" to "Procedure", "inspiration" to "Inspiration")

    private val HOME = Regex("^/(home|Users)/[^/]+(?=/|$)")
    private val ROOT = Regex("^/root(?=/|$)")

    /** ~/x for /home/kai/x, /Users/kai/x and /root/x. */
    fun tilde(p: String): String = HOME.find(p)?.let { "~" + p.substring(it.range.last + 1) } ?: ROOT.find(p)?.let { "~" + p.substring(it.range.last + 1) } ?: p

    private fun n(k: Int, one: String, many: String) = "$k ${if (k == 1) one else many}"

    /** The right-hand words of a file line; second true when it brings something. */
    fun status(f: MemoryFileImport.File): Pair<String, Boolean> {
        val some = f.added > 0 || f.updated > 0
        return when (f.status) {
            "preview" -> if (some) listOfNotNull(if (f.added > 0) "${f.added} new" else null, if (f.updated > 0) n(f.updated, "change", "changes") else null).joinToString(", ") to true else "nothing new" to false
            "imported" -> if (some) listOfNotNull(if (f.added > 0) "${f.added} imported" else null, if (f.updated > 0) "${f.updated} updated" else null).joinToString(", ") to true else "nothing new" to false
            "unchanged" -> "unchanged since the last import" to false
            "missing" -> "not found" to false
            "empty" -> "empty" to false
            "error" -> "failed" to false
            else -> f.status to false
        }
    }

    /** "Claude Code, your user file". */
    fun origin(f: MemoryFileImport.File): String = "${SOURCES[f.source] ?: f.source}, ${if (f.scope == "global") "your user file" else "project file"}"

    /** "Fact, global, from ~/.claude/CLAUDE.md". */
    fun proposed(p: MemoryFileImport.Proposed): String {
        val scope = when (p.scope) { "global" -> "global"; "project" -> "this project"; else -> p.scope }
        return "${KINDS[p.kind] ?: p.kind}, $scope, from ${tilde(p.file)}"
    }

    /** The Import button: "Import 3 notes and 1 change"; null when the preview has nothing to save. */
    fun importLabel(r: MemoryFileImport): String? {
        val parts = listOfNotNull(
            r.proposed.takeIf { it.isNotEmpty() }?.let { n(it.size, "note", "notes") },
            r.proposedUpdates.takeIf { it.isNotEmpty() }?.let { n(it.size, "change", "changes") },
        )
        return if (parts.isEmpty()) null else "Import " + parts.joinToString(" and ")
    }

    fun dropped(k: Int): String? = when (k) {
        0 -> null
        1 -> "Dropped 1 line that looked like a secret."
        else -> "Dropped $k lines that looked like secrets."
    }

    /** After a real import: "Imported 3 notes and updated 1 from studio." or "Nothing new on studio." */
    fun imported(r: MemoryFileImport, device: String): String {
        val added = r.added.size
        val updated = r.updated.size
        if (added + updated == 0) return "Nothing new on $device."
        return "Imported ${n(added, "note", "notes")}${if (updated > 0) " and updated $updated" else ""} from $device."
    }

    private val AUTH = Regex("\\b(401|403)\\b|authentication|api[ -]?key")

    /** What to do about a file that failed. */
    fun hint(error: String): String {
        val e = error.lowercase()
        return when {
            AUTH.containsMatchIn(e) -> "The small model could not run. Check its provider key in Settings, Providers, or pick another small model."
            "eacces" in e || "permission denied" in e -> "Conclave cannot read this file on that device. Check its owner and permissions."
            "rate limit" in e || "429" in e -> "The small model hit a rate limit. Try again in a minute."
            "timed out" in e || "timeout" in e -> "The device or the model was too slow. Try again."
            else -> "Try again. If it keeps failing, look at the hub log."
        }
    }

    /** "12 memories in 4 files." */
    fun exportCount(e: MemoryExport): String = "${n(e.count, "memory", "memories")} in ${n(e.files.size, "file", "files")}."

    /** A hub path made safe to write under a folder: no "..", ".", or empty parts. */
    fun safeParts(path: String): List<String> = path.split('/').filter { it.isNotEmpty() && it != "." && it != ".." }
}

/** The memory map's time (web TimeScrubber.tsx, MemoryMap.tsx span/existed; iPad MemoryTimeWords). */
object MemoryTime {
    /** The first and last dates of dated items; null when fewer than two distinct dates. */
    fun span(g: MemoryGraph): Pair<Long, Long>? {
        val ts = g.nodes.mapNotNull { it.at }
        val lo = ts.minOrNull() ?: return null
        val hi = ts.maxOrNull() ?: return null
        return if (hi > lo) lo to hi else null
    }

    /** True when item [i] was written after [cut] (undated items always count as there). */
    fun isAfter(g: MemoryGraph, i: Int, cut: Long?): Boolean {
        val t = g.nodes[i].at ?: return false
        return cut != null && t > cut
    }

    /** Items there on [cut]; every item when cut is null. */
    fun existed(g: MemoryGraph, cut: Long?): Int = g.nodes.indices.count { !isAfter(g, it, cut) }

    /** A handle within 1% of the right end means everything (null). */
    fun settle(t: Long, lo: Long, hi: Long): Long? = if ((hi - t).toDouble() < (hi - lo) * 0.01) null else t

    /** "Up to Mar 4, 2026" or "Everything". */
    fun label(cut: Long?, zone: ZoneId = ZoneId.systemDefault()): String =
        if (cut == null) "Everything" else "Up to " + DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US).format(Instant.ofEpochMilli(cut).atZone(zone))
}
