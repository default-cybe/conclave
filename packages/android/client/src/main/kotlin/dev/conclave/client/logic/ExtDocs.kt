package dev.conclave.client.logic

import dev.conclave.client.HookGroup
import dev.conclave.client.HookRecipe
import dev.conclave.client.RecipeHandler
import dev.conclave.client.RecipeInstall
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The web's lib/format words the Extensions tabs use: "3 tools", "1.2s", "5m". */
object ExtFormat {
    fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

    /** "820ms", "1.2s", "14s", "2m 5s" (web format.ts duration). */
    fun duration(ms: Long): String = when {
        ms < 1000 -> "${ms}ms"
        ms < 60_000 -> if (ms < 10_000) String.format(Locale.US, "%.1fs", ms / 1000.0) else "${Math.round(ms / 1000.0)}s"
        else -> "${ms / 60_000}m ${Math.round((ms % 60_000) / 1000.0)}s"
    }

    /** "now", "5m", "3h", "Tue", "12 Dec" (web format.ts relTime). */
    fun relTime(ts: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val d = now - ts
        return when {
            d < 45_000 -> "now"
            d < 3_600_000 -> "${Math.round(d / 60_000.0)}m"
            d < 86_400_000 -> "${Math.round(d / 3_600_000.0)}h"
            d < 6 * 86_400_000L -> Instant.ofEpochMilli(ts).atZone(zone).format(DateTimeFormatter.ofPattern("EEE", Locale.ENGLISH))
            else -> Instant.ofEpochMilli(ts).atZone(zone).format(DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH))
        }
    }

    /** "just now" or "5m ago". */
    fun ago(ts: Long, now: Long) = relTime(ts, now).let { if (it == "now") "just now" else "$it ago" }

    fun num(n: Int): String = NumberFormat.getIntegerInstance(Locale.US).format(n)

    fun tokenWords(tokens: Int?): String? = tokens?.takeIf { it > 0 }?.let { "adds about ${num(it)} tokens per session" }
}

/** What each hook event is for and what a hook there can do (core extensions/hook-events.ts). */
object HookDocs {
    data class Field(val field: String, val does: String)
    data class Doc(val phase: String, val `when`: String, val stdin: List<String>, val exit2: String, val plainStdout: String? = null, val stdout: List<Field> = emptyList())

    val STDIN_COMMON = listOf("session_id", "cwd", "hook_event_name", "permission_mode", "conclave")
    const val OTHER_EXIT = "A failure: the action goes on, and the run log shows the first line of stderr. With \"onFailure\": \"block\" the action is blocked instead."
    val PHASES = listOf("before" to "Before", "after" to "After", "other" to "Other")
    private val TOOL_IN = listOf("tool_name", "tool_input", "tool_use_id")

    val DOCS: Map<String, Doc> = mapOf(
        "SessionStart" to Doc(
            "before", "When a session starts or resumes, and again after /clear or a compaction.", listOf("source (startup, resume, clear, compact)", "model"),
            "Nothing extra: the session starts anyway.", "Added to the model context (12,000 chars across all SessionStart hooks).",
            listOf(Field("additionalContext", "Text added to the model context."), Field("systemMessage", "Shown to you in the session.")),
        ),
        "UserPromptSubmit" to Doc(
            "before", "Before your message reaches the model.", listOf("prompt"), "Blocks the message; stderr is shown to you as the reason.",
            "Added to the model context (2,000 chars per hook).",
            listOf(
                Field("decision", "\"block\" stops the message."), Field("reason", "Why it was blocked, shown to you."),
                Field("additionalContext", "Text added to the model context."), Field("systemMessage", "Shown to you in the session."),
            ),
        ),
        "PreToolUse" to Doc(
            "before", "Before a tool runs, before the permission check.", TOOL_IN, "Blocks the call; stderr goes to the model as the reason.", null,
            listOf(
                Field("decision", "\"block\" or \"deny\" blocks, \"allow\" skips the approval prompt, \"ask\" forces one."),
                Field("reason", "Why, sent to the model when blocked."),
                Field("hookSpecificOutput.permissionDecision", "\"allow\", \"deny\" or \"ask\", as decision. A deny rule still wins over allow."),
                Field("hookSpecificOutput.permissionDecisionReason", "Why, sent to the model when denied."),
                Field("hookSpecificOutput.updatedInput", "Replaces the tool input. The call can only get stricter, never skip a rule."),
                Field("additionalContext", "Text sent to the model with the tool result."),
            ),
        ),
        "PermissionRequest" to Doc(
            "before", "When Conclave is about to ask you to approve a tool call.", TOOL_IN, "Denies the call for you.", null,
            listOf(
                Field("hookSpecificOutput.decision.behavior", "\"allow\" approves for you, \"deny\" refuses. In an untrusted folder only deny counts."),
                Field("hookSpecificOutput.decision.message", "Why it was denied, sent to the model."),
                Field("hookSpecificOutput.decision.updatedInput", "Replaces the tool input when it allows."),
                Field("hookSpecificOutput.permissionDecision", "\"allow\" or \"deny\", same as behavior."),
            ),
        ),
        "SubagentStart" to Doc(
            "before", "When a subagent starts, before its first message.", listOf("agent_id", "agent_type"), "Nothing extra: the subagent starts anyway.", null,
            listOf(Field("additionalContext", "Text added to the subagent's first message (12,000 chars across all hooks).")),
        ),
        "PreCompact" to Doc(
            "before", "Before old messages are summarized, by /compact or automatically.", listOf("trigger (manual, auto)", "custom_instructions"),
            "Skips this compaction.", null, listOf(Field("decision", "\"block\" skips this compaction.")),
        ),
        "PostToolUse" to Doc(
            "after", "After a tool succeeds, before the model sees the result.", TOOL_IN + listOf("tool_response", "duration_ms", "conclave.output_text"),
            "stderr is added to the result as feedback for the model.", null,
            listOf(
                Field("decision", "\"block\" adds the reason to the result as feedback."), Field("reason", "The feedback the model sees."),
                Field("additionalContext", "Text added to the result for the model."),
                Field("hookSpecificOutput.updatedToolOutput", "Replaces the result the model sees (updatedMCPToolOutput too)."),
                Field("continue", "false ends the turn after this tool."), Field("stopReason", "Why the turn ended."),
            ),
        ),
        "PostToolUseFailure" to Doc(
            "after", "After a tool fails, before the model sees the error.", TOOL_IN + listOf("tool_response", "error", "duration_ms"),
            "stderr is added to the error as feedback for the model.", null,
            listOf(
                Field("decision", "\"block\" adds the reason to the error as feedback."), Field("reason", "The feedback the model sees."),
                Field("additionalContext", "Text added to the error for the model."),
                Field("hookSpecificOutput.updatedToolOutput", "Replaces the error text the model sees."),
                Field("continue", "false ends the turn after this tool."), Field("stopReason", "Why the turn ended."),
            ),
        ),
        "Stop" to Doc(
            "after", "When the agent is about to finish its turn.", listOf("stop_hook_active", "last_assistant_message"),
            "The agent keeps going with stderr as feedback, at most 3 times a turn.", null,
            listOf(Field("decision", "\"block\" keeps the agent going, at most 3 times a turn."), Field("reason", "Needed with block: the feedback the agent gets.")),
        ),
        "SubagentStop" to Doc(
            "after", "When a subagent is about to finish.", listOf("agent_id", "agent_type", "stop_hook_active", "last_assistant_message"),
            "The subagent keeps going with stderr as feedback, at most 3 times.", null,
            listOf(Field("decision", "\"block\" keeps the subagent going, at most 3 times."), Field("reason", "Needed with block: the feedback the subagent gets.")),
        ),
        "SessionEnd" to Doc("after", "When a session is cleared or deleted, or the hub stops.", listOf("reason (clear, other)"), "Nothing: the session ends anyway."),
        "Notification" to Doc(
            "other", "When Conclave notifies you: an approval waits, a session is done, an error.",
            listOf("notification_type (permission_prompt, idle_prompt, ...)", "message", "title"), "Nothing: output is not read.",
        ),
    )

    fun isToolEvent(event: String) = event == "PreToolUse" || event == "PostToolUse" || event == "PostToolUseFailure" || event == "PermissionRequest"

    /** Source words on the Hooks page, where "user" alone does not say which file. */
    fun sourceWords(g: HookGroup): String {
        val word = when (g.source) {
            "plugin" -> "plugin ${g.plugin.orEmpty()}".trim()
            "config" -> "Conclave config"
            "claude-user" -> "Claude Code ~/.claude"
            "claude-project" -> "Claude Code project"
            else -> g.source
        }
        return HookWords.groupFile(g)?.let { "$word $it" } ?: word
    }
}

/** Hook recipe words (web extensions/hooks/recipe-words.ts). */
object RecipeWords {
    data class Goal(val value: String, val label: String, val cats: List<String>, val gloss: String)

    val GOALS = listOf(
        Goal("all", "All", emptyList(), ""),
        Goal("safety", "Safety", listOf("safety", "homelab"), "Stop work from being thrown away: git, Proxmox, MCP writes."),
        Goal("security", "Security", listOf("security"), "Keep secrets out of tool calls and catch injected instructions."),
        Goal("token-savers", "Token savers", listOf("token-savers"), "Shrink what the model reads: test output, MCP JSON, subagent prompts."),
        Goal("memory", "Memory", listOf("memory"), "Keep what matters across compaction and sessions, in Conclave and other CLIs."),
        Goal("verification", "Verification", listOf("verification"), "Make the agent show evidence before it says done."),
        Goal("minimal-code", "Minimal code", listOf("minimal-code"), "Push back on new dependencies and oversized diffs."),
        Goal("other", "Other", listOf("quality", "ctf", "self-improvement"), "Formatting, CTF notes and traces for recursive-improve."),
    )

    val CATEGORY_WORD = mapOf(
        "safety" to "safety", "security" to "security", "homelab" to "homelab", "token-savers" to "token saver", "memory" to "memory",
        "verification" to "verification", "minimal-code" to "minimal code", "quality" to "quality", "ctf" to "ctf", "self-improvement" to "self-improvement",
    )

    /** The starter set; equal to RECIPE_STARTER in core. */
    val STARTER = listOf("git-work-saver", "secrets-firewall", "proxmox-guard", "mcp-write-gate", "injection-tripwire", "test-output-trim", "new-dependency-gate", "stop-verify")

    fun inGoal(category: String, goal: String) = goal == "all" || GOALS.firstOrNull { it.value == goal }?.cats?.contains(category) == true

    /** Recommended first, then in goal order. */
    fun sorted(list: List<HookRecipe>, goal: String): List<HookRecipe> =
        list.filter { inGoal(it.category, goal) }.sortedWith(
            compareByDescending<HookRecipe> { it.recommended }.thenBy { r -> GOALS.indexOfFirst { r.category in it.cats } },
        )

    private val CLI_WORD = mapOf("claude-code" to "Claude Code", "codex" to "Codex", "gemini" to "Gemini CLI", "conclave" to "Conclave")
    fun cliWord(c: String) = CLI_WORD[c] ?: c

    /** "this hub", "project ~/code/conclave", "Claude Code on arch-desktop". */
    fun installWords(i: RecipeInstall, deviceName: (String) -> String = { it }): String = when (i.scope) {
        "user" -> "this hub"
        "project" -> "project ${i.cwd.orEmpty().replace(Regex("^/(home/[^/]+|root)"), "~")}"
        else -> "${cliWord(i.scope)} on ${deviceName(i.device ?: "local")}"
    }

    /** "PreToolUse Bash"; a long MCP regex is shortened. */
    fun handlerWords(h: RecipeHandler): String {
        val m = h.matcher?.let { if (it.length > 40) it.take(37) + "…" else it }
        return listOfNotNull(h.event, m?.ifEmpty { null }).joinToString(" ")
    }

    fun eventsWords(handlers: List<RecipeHandler>): String {
        val events = handlers.map { it.event }.distinct()
        return if (events.size == 1 && handlers.size == 1) handlerWords(handlers[0]) else events.joinToString(" and ")
    }

    /** Shell-quote a tunable value the way the recipe config shows it. */
    fun shq(v: String) = "'" + v.replace("'", "'\\''") + "'"

    /** A tunable value the hub accepts. */
    fun goodEnv(v: String) = Regex("^[\\w ./:,@%+=-]*$").matches(v)

    /** The CLIs a recipe can go to besides Conclave. */
    fun cliTargets(targets: List<String>) = targets.filter { it != "conclave" }

    /** The install body (web RecipeSheet add): [where] is user, project or cli; cli sends target { cli, device }. */
    fun installRequest(where: String, cwd: String?, env: Map<String, String>, cli: String?, device: String?, force: Boolean): JsonObject = buildJsonObject {
        put("scope", if (where == "project") "project" else "user")
        if (where == "project" && cwd != null) put("cwd", cwd)
        put("env", JsonObject(env.mapValues { JsonPrimitive(it.value) }))
        if (where == "cli" && cli != null && device != null) put("target", buildJsonObject { put("cli", cli); put("device", device) })
        if (force) put("force", true)
    }
}
