package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import dev.conclave.client.HookEventInfo
import dev.conclave.client.HookGroup
import dev.conclave.client.HookHandler
import dev.conclave.client.HookRun
import dev.conclave.client.HooksOverview
import dev.conclave.client.model.McpStatus
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Extensions page logic, part 2 (#512): the web's extensions/hooks/model.ts and
 * extensions/mcp/parts.ts, so the Android MCP and Hooks tabs read and save the
 * same way.
 */
object McpWords {
    val SERVER_NAME = Regex("^[A-Za-z0-9_-]{1,64}$")

    /** What the server runs: its URL, or command and args. */
    fun target(cfg: JsonObject?): String {
        if (cfg == null) return ""
        cfg.str("url")?.let { return it }
        return (listOfNotNull(cfg.str("command")) + cfg.strings("args")).filter { it.isNotEmpty() }.joinToString(" ")
    }

    fun transportOf(st: McpStatus, cfg: JsonObject?): String = st.transport
        ?: cfg?.let { if (it.str("url") != null) (if (it.str("type") == "sse") "sse" else "http") else "stdio" }
        ?: st.source

    /** One sentence that says what to do about a failed server (web parts.ts advice). */
    fun advice(error: String?, cfg: JsonObject?): String {
        val e = error.orEmpty()
        val missing = Regex("Executable not found in \\\$PATH: \"([^\"]+)\"|ENOENT|command not found: (\\S+)|(\\S+): not found").find(e)
        if (missing != null) {
            val g = missing.groupValues
            val exe = listOf(g.getOrNull(1), g.getOrNull(2), g.getOrNull(3)).firstOrNull { !it.isNullOrEmpty() } ?: cfg?.str("command") ?: "the command"
            if (exe == "npx" || exe == "node") return "Install Node.js on the hub (it brings $exe), or put the full path to $exe in the command."
            if (exe == "uvx" || exe == "uv") return "Install uv on the hub (it brings uvx), or put the full path to uvx in the command."
            return "Install $exe on the hub, or put its full path in the command."
        }
        val authErr = Regex("401|403|unauthori[sz]ed|forbidden", RegexOption.IGNORE_CASE)
        if (cfg?.str("auth") == "oauth" && Regex("401|403|unauthori[sz]ed|forbidden|sign-in|connect it", RegexOption.IGNORE_CASE).containsMatchIn(e)) return "The sign-in lapsed. Press Connect and sign in again."
        if (authErr.containsMatchIn(e)) return "The server refused the credentials. Check the token in the headers or env, and the secret it points at in Settings."
        if (Regex("ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|connect", RegexOption.IGNORE_CASE).containsMatchIn(e)) return "The hub cannot reach the server. Check that it is running and that the URL works from the hub."
        if (Regex("timed? ?out|timeout", RegexOption.IGNORE_CASE).containsMatchIn(e)) return "The server took too long to answer. Restart it, or run the command on the hub to see what it prints."
        if (e.isEmpty()) return "It has not started yet, or it stopped without saying why. Press Test to start it and see the result."
        return "Fix the command or URL with Edit, then press Restart."
    }

    /** Split "uvx basic-memory mcp" into command and args, keeping quoted parts together. */
    fun splitCommand(line: String): List<String> =
        Regex("(?:[^\\s\"']+|\"[^\"]*\"|'[^']*')+").findAll(line.trim()).map { m ->
            m.value.let { v -> if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith('\'') && v.endsWith('\'')))) v.substring(1, v.length - 1) else v }
        }.toList()

    fun joinCommand(cfg: JsonObject): String =
        (listOf(cfg.str("command").orEmpty()) + cfg.strings("args").map { if (it.any(Char::isWhitespace)) "\"$it\"" else it }).filter { it.isNotEmpty() }.joinToString(" ")

    /** A JSON object to start "Try" with: required fields empty, others left out. */
    fun argsTemplate(schema: JsonObject?): String {
        val props = (schema?.get("properties") as? JsonObject).orEmpty()
        val req = (schema?.get("required") as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
        val out = buildJsonObject {
            for (k in req) {
                val p = props[k] as? JsonObject
                val def = p?.get("default")
                put(k, def ?: when (p?.str("type")) {
                    "number", "integer" -> JsonPrimitive(0)
                    "boolean" -> JsonPrimitive(false)
                    "array" -> JsonArray(emptyList())
                    "object" -> JsonObject(emptyMap())
                    else -> JsonPrimitive("")
                })
            }
        }
        return if (out.isEmpty()) "{}" else ConclaveJson.encodeToString(JsonObject.serializer(), out)
    }

    private val SECRET_REF = Regex("\\$\\{secret:([A-Za-z0-9_.-]+)\\}")

    /** The ${secret:name} names these fields use that the hub has no value for. */
    fun missingSecrets(texts: List<String>, saved: Collection<String>): List<String> =
        texts.flatMap { t -> SECRET_REF.findAll(t).map { it.groupValues[1] } }.distinct().filter { it !in saved }
}

object HookWords {
    val EVENT_ORDER = listOf("SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "PostToolUseFailure", "Notification", "SubagentStart", "SubagentStop", "PreCompact", "Stop", "SessionEnd")

    private val RESULT_WORD = mapOf(
        "allow" to "allowed", "deny" to "denied", "ask" to "asked you", "block" to "blocked", "rewrite" to "changed input",
        "replace" to "replaced output", "context" to "added context", "stop" to "stopped the turn", "noop" to "no change",
        "error" to "error", "timeout" to "timed out", "async" to "ran in background", "skipped" to "skipped",
    )

    fun resultWord(result: String) = RESULT_WORD[result] ?: result

    /** Errors and timeouts are faults; a block is the hook doing its job. */
    fun resultTone(result: String): StateTone = when (result) {
        "error", "timeout" -> StateTone.FAULT
        "block", "deny", "ask", "stop", "rewrite", "replace" -> StateTone.NEUTRAL
        else -> StateTone.DIM
    }

    fun handlerText(h: HookHandler): String = when (h.type) {
        "mcp_tool" -> "mcp ${h.server ?: "?"} ${h.tool ?: "?"}"
        "prompt" -> h.prompt.orEmpty()
        else -> h.command.orEmpty()
    }

    /** The label the hub writes in a run for this handler. */
    private fun runLabel(h: HookHandler): String = when (h.type) {
        "prompt" -> h.prompt.orEmpty().take(200)
        "mcp_tool" -> "mcp ${h.server ?: "?"} ${h.tool ?: "?"}"
        else -> if (!h.args.isNullOrEmpty()) (listOf(h.command.orEmpty()) + h.args).joinToString(" ") else h.command.orEmpty()
    }

    fun recipeOf(h: HookHandler): String? = h.recipe ?: Regex("/hooks/recipes/([a-z0-9-]+)\\.sh\\b").find(h.command.orEmpty())?.groupValues?.get(1)

    fun runsFor(last: List<HookRun>, h: HookHandler): List<HookRun> {
        val label = runLabel(h)
        return last.filter { it.label == label && (h.plugin == null || it.plugin == null || it.plugin == h.plugin) }
    }

    fun defaultTimeoutWords(event: String) = if (event == "SessionEnd") "default timeout, 1.5s" else "default timeout, 600s"

    fun networkWithoutTimeout(h: HookHandler): Boolean {
        if (h.type != "command" || h.timeout != null || h.async == true) return false
        return Regex("\\b(curl|wget|ssh|scp|rsync|nc|http)\\b|https?://").containsMatchIn(h.command.orEmpty())
    }

    fun matcherWords(matcherValue: String?) = if (matcherValue.isNullOrEmpty()) "Matchers are ignored here." else "Matcher compares: $matcherValue."

    fun anyWords(event: String, matcherValue: String?): String {
        if (matcherValue.isNullOrEmpty()) return "Always"
        if (Regex("ToolUse|PermissionRequest").containsMatchIn(event)) return "Every tool"
        return when (event) {
            "SessionStart" -> "Every source"
            "Notification" -> "Every notification"
            "SubagentStart", "SubagentStop" -> "Every agent"
            "PreCompact" -> "Manual and auto"
            else -> "Every reason"
        }
    }

    fun groupFile(g: HookGroup): String? {
        if (g.source != "project" && g.source != "claude-project") return null
        return Regex("(\\.(?:claude|conclave)/settings(?:\\.local)?\\.json)$").find(g.path.orEmpty())?.groupValues?.get(1)
            ?: if (g.source == "project") ".conclave/settings.json" else ".claude/settings.json"
    }

    /** "config.json", "~/.claude/settings.json", ".conclave/settings.json". */
    fun fileWords(path: String): String {
        if (path.endsWith("/config.json")) return "config.json"
        val m = Regex("(\\.(?:claude|conclave)/settings(?:\\.local)?\\.json)$").find(path) ?: return path
        return if (Regex("^/(?:home|Users)/[^/]+/\\.claude/settings\\.json$|^/root/\\.claude/settings\\.json$").matches(path)) "~/${m.groupValues[1]}" else m.groupValues[1]
    }

    /** Groups saveHooks writes for a scope (user or project). Project writes .conclave/settings.json only. */
    fun inScope(g: HookGroup, scope: String): Boolean =
        if (scope == "user") g.source == "config" else g.source == "project" && g.path?.endsWith("settings.local.json") != true

    fun canEdit(g: HookGroup) = g.editable && (inScope(g, "user") || inScope(g, "project"))

    /** The handler as stored: without what the hub adds (plugin, pluginRoot, tokensPerSession). */
    fun strip(h: HookHandler): JsonObject = buildJsonObject {
        put("type", h.type)
        if (h.type == "command") h.command?.let { put("command", it) }
        if (h.type == "prompt") h.prompt?.let { put("prompt", it) }
        if (h.type == "mcp_tool") {
            h.server?.takeIf { it.isNotEmpty() }?.let { put("server", it) }
            h.tool?.takeIf { it.isNotEmpty() }?.let { put("tool", it) }
            h.input?.let { put("input", it) }
            if (h.allowWrite == true) put("allowWrite", true)
        }
        if (!h.args.isNullOrEmpty()) put("args", JsonArray(h.args.map { JsonPrimitive(it) }))
        h.model?.takeIf { it.isNotEmpty() }?.let { put("model", it) }
        h.timeout?.let { put("timeout", if (it % 1.0 == 0.0) JsonPrimitive(it.toLong()) else JsonPrimitive(it)) }
        h.ifRule?.takeIf { it.isNotEmpty() }?.let { put("if", it) }
        if (h.async == true) put("async", true)
        h.shell?.takeIf { it.isNotEmpty() }?.let { put("shell", it) }
        h.recipe?.takeIf { it.isNotEmpty() }?.let { put("recipe", it) }
        h.onFailure?.takeIf { it.isNotEmpty() }?.let { put("onFailure", it) }
        if (h.once == true) put("once", true)
        h.statusMessage?.takeIf { it.isNotEmpty() }?.let { put("statusMessage", it) }
        if (h.suppressOutput == true) put("suppressOutput", true)
        h.additionalContextLimit?.takeIf { it > 0 }?.let { put("additionalContextLimit", it) }
    }

    /** One scope as a HooksConfig, in the hub's order: event to [{ matcher?, hooks }]. */
    fun scopeConfig(ov: HooksOverview, scope: String): Map<String, List<JsonObject>> {
        val out = LinkedHashMap<String, List<JsonObject>>()
        for (ev in ov.events) {
            val list = ev.groups.filter { inScope(it, scope) }
            if (list.isEmpty()) continue
            out[ev.event] = list.map { g -> group(g.matcher, g.hooks.map(::strip)) }
        }
        return out
    }

    /** Where a handler sits inside a scope. */
    data class HandlerRef(val scope: String, val event: String, val group: Int, val handler: Int)

    fun scopeIndex(ev: HookEventInfo, g: HookGroup, scope: String) = ev.groups.filter { inScope(it, scope) }.indexOf(g)

    fun refOf(ov: HooksOverview, g: HookGroup, handler: Int): HandlerRef? {
        val ev = ov.events.firstOrNull { e -> e.groups.any { it === g } } ?: ov.events.firstOrNull { g in it.groups } ?: return null
        val scope = if (inScope(g, "user")) "user" else "project"
        return HandlerRef(scope, ev.event, scopeIndex(ev, g, scope), handler)
    }

    private fun group(matcher: String?, hooks: List<JsonObject>) = buildJsonObject {
        if (!matcher.isNullOrEmpty()) put("matcher", matcher)
        put("hooks", JsonArray(hooks))
    }

    private fun matcherOf(g: JsonObject) = (g["matcher"] as? JsonPrimitive)?.contentOrNull.orEmpty()
    private fun hooksOf(g: JsonObject) = (g["hooks"] as? JsonArray)?.map { it.jsonObject }.orEmpty()

    /** Take out the handler at [at]; an emptied group, then an emptied event, goes too. */
    fun removeHandler(cfg: Map<String, List<JsonObject>>, at: HandlerRef): Map<String, List<JsonObject>> {
        val next = LinkedHashMap(cfg)
        val list = next[at.event]?.toMutableList() ?: return next
        val g = list.getOrNull(at.group) ?: return next
        val hooks = hooksOf(g).toMutableList().also { if (at.handler in it.indices) it.removeAt(at.handler) }
        if (hooks.isEmpty()) list.removeAt(at.group) else list[at.group] = group(matcherOf(g), hooks)
        if (list.isEmpty()) next.remove(at.event) else next[at.event] = list
        return next
    }

    /** Put a handler at event + matcher: in place when editing the same spot, else into a group with that matcher or a new one. */
    fun placeHandler(cfg: Map<String, List<JsonObject>>, event: String, matcher: String, handler: HookHandler, from: HandlerRef? = null): Map<String, List<JsonObject>> {
        val m = matcher.trim()
        val h = strip(handler)
        var next = LinkedHashMap(cfg)
        if (from != null) {
            val g = next[from.event]?.getOrNull(from.group)
            if (g != null && from.event == event && matcherOf(g) == m) {
                val list = next[from.event]!!.toMutableList()
                list[from.group] = group(m, hooksOf(g).toMutableList().also { if (from.handler in it.indices) it[from.handler] = h })
                next[from.event] = list
                return next
            }
            if (g != null) next = LinkedHashMap(removeHandler(next, from))
        }
        val list = next[event]?.toMutableList() ?: mutableListOf()
        val i = list.indexOfFirst { matcherOf(it) == m }
        if (i >= 0) list[i] = group(m, hooksOf(list[i]) + h) else list.add(group(m, listOf(h)))
        next[event] = list
        return next
    }

    /**
     * The handler the form saves. An MCP tool handler keeps its server, tool and input (the form edits only
     * its timeout); a command keeps its args unless the text turned it into a prompt.
     */
    fun edited(h: HookHandler, type: String, text: String, timeout: Double?, async: Boolean): HookHandler = when (type) {
        "mcp_tool" -> h.copy(timeout = timeout)
        "prompt" -> h.copy(type = "prompt", prompt = text.trim(), command = null, args = null, timeout = timeout, async = null)
        else -> h.copy(type = "command", command = text.trim(), prompt = null, args = if (h.type == "command") h.args else null, timeout = timeout, async = if (async) true else null)
    }

    /** The test runner's `only`: run just this group (web TestRunner). */
    fun onlyOf(g: HookGroup): JsonObject = buildJsonObject {
        put("source", g.source)
        g.plugin?.let { put("plugin", it) }
        put("index", g.index)
        g.path?.let { put("path", it) }
    }

    /** What a save wrote: [error] is the sentence to show, [wrote] says the list on screen is stale. */
    data class Saved(val error: String?, val wrote: Boolean)

    /**
     * Saves an added or edited handler. A move to another scope adds it there first, then takes it out of
     * the old one; when only the first write lands, the error says it now runs in both.
     */
    suspend fun saveHandler(
        ov: HooksOverview, from: HandlerRef?, scope: String, event: String, matcher: String, handler: HookHandler,
        save: suspend (String, Map<String, List<JsonObject>>) -> String?,
    ): Saved {
        if (from == null || from.scope == scope) {
            val err = save(scope, placeHandler(scopeConfig(ov, scope), event, matcher, handler, from))
            return Saved(err, err == null)
        }
        save(scope, placeHandler(scopeConfig(ov, scope), event, matcher, handler))?.let { return Saved(it, false) }
        val err = save(from.scope, removeHandler(scopeConfig(ov, from.scope), from)) ?: return Saved(null, true)
        return Saved("It was added to ${scopeFile(scope)}, but the copy in ${scopeFile(from.scope)} could not be removed, so it runs in both. Remove that one. $err", true)
    }

    fun scopeFile(scope: String) = if (scope == "user") "config.json" else ".conclave/settings.json"

    /** Imported hooks go after the scope's own. */
    fun mergeHooks(base: Map<String, List<JsonObject>>, add: JsonObject): Map<String, List<JsonObject>> {
        val next = LinkedHashMap(base)
        for ((ev, v) in add) next[ev] = next[ev].orEmpty() + ((v as? JsonArray)?.map { it.jsonObject }.orEmpty())
        return next
    }

    fun countHandlers(cfg: JsonObject): Int = cfg.values.sumOf { list -> (list as? JsonArray)?.sumOf { g -> hooksOf(g.jsonObject).size } ?: 0 }

    fun toJson(cfg: Map<String, List<JsonObject>>): JsonObject = JsonObject(cfg.mapValues { JsonArray(it.value) })

    /** Show ${CLAUDE_PLUGIN_ROOT} instead of the plugin folder. */
    fun withPluginRoot(text: String, root: String?) = if (root.isNullOrEmpty()) text else text.replace(root, "\${CLAUDE_PLUGIN_ROOT}")

    /** Sample hook input per event, prefilled in the test runner (web model.ts SAMPLES). */
    val SAMPLES: Map<String, String> = mapOf(
        "SessionStart" to """{"source":"startup"}""",
        "UserPromptSubmit" to """{"prompt":"deploy it"}""",
        "PreToolUse" to """{"tool_name":"Bash","tool_input":{"command":"git push origin main"}}""",
        "PermissionRequest" to """{"tool_name":"Bash","tool_input":{"command":"pct destroy 104"}}""",
        "PostToolUse" to """{"tool_name":"Edit","tool_input":{"file_path":"src/server/auth.ts","old_string":"jwt.verify(token, key)","new_string":"await jwtVerify(token, key)"},"tool_response":{"success":true}}""",
        "PostToolUseFailure" to """{"tool_name":"Bash","tool_input":{"command":"bun test"},"error":"Exit code 1: 3 tests failed"}""",
        "Notification" to """{"notification_type":"permission_prompt","message":"Conclave needs your permission to use Bash"}""",
        "SubagentStart" to """{"agent_type":"explore"}""",
        "SubagentStop" to """{"agent_type":"explore","stop_hook_active":false}""",
        "PreCompact" to """{"trigger":"auto","custom_instructions":""}""",
        "Stop" to """{"stop_hook_active":false,"last_assistant_message":"Done."}""",
        "SessionEnd" to """{"reason":"clear"}""",
    )

    /** The sample field a matcher is compared with by default. */
    fun matcherField(event: String): String? = when {
        Regex("ToolUse|PermissionRequest").containsMatchIn(event) -> "tool_name"
        event == "SessionStart" -> "source"
        event == "SessionEnd" -> "reason"
        event == "PreCompact" -> "trigger"
        event == "SubagentStart" || event == "SubagentStop" -> "agent_type"
        event == "Notification" -> "notification_type"
        else -> null
    }
}

private fun JsonObject.str(k: String): String? = (this[k] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.strings(k: String): List<String> = (this[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.orEmpty()
