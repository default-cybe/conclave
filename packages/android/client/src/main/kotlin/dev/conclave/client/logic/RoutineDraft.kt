package dev.conclave.client.logic

import dev.conclave.client.model.Routine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/** The routine editor's fields as typed (web features/routines/RoutineEditor.tsx). */
data class RoutineDraft(
    val name: String = "",
    val prompt: String = "",
    val mode: String = "agent",
    val sessionPolicy: String = "new",
    val scheduleText: String = "every weekday at 7:30",
    val timezone: String? = null,
    val enabled: Boolean = true,
    val agent: String = "assistant",
    val model: String? = null,
    val device: String? = null,
    val cwd: String = "",
    val notify: String = "on_error",
    val onApproval: String = "deny",
    val allow: String = "",
    val deny: String = "",
    val precheck: String = "",
    val timeoutText: String = "",
    val costText: String = "",
    val template: String? = null,
) {
    companion object {
        /** 20 and 0.5, not 20.0 */
        private fun num(v: Double) = if (v % 1 == 0.0) v.toLong().toString() else v.toString()

        /** A limit as typed: blank is no limit (null), anything else must be a number above 0 and at most [max]. */
        private fun limit(text: String, max: Double): Result<Double?> {
            if (text.isBlank()) return Result.success(null)
            val v = text.trim().toDoubleOrNull()?.takeIf { it > 0 && it <= max } ?: return Result.failure(IllegalArgumentException(text))
            return Result.success(v)
        }

        fun of(r: Routine) = RoutineDraft(
            name = r.name, prompt = r.prompt, mode = r.mode.wire, sessionPolicy = r.sessionPolicy,
            scheduleText = Schedules.scheduleText(r.schedule), timezone = r.timezone, enabled = r.enabled,
            agent = r.agent, model = r.model, device = r.device, cwd = r.cwd.orEmpty(), notify = r.notify,
            onApproval = r.onApproval ?: "deny", allow = r.allow.joinToString("\n"), deny = r.deny.joinToString("\n"),
            precheck = r.precheck.orEmpty(), timeoutText = r.timeoutMin?.let(::num).orEmpty(),
            costText = r.maxCostUsd?.let(::num).orEmpty(),
            template = r.template,
        )
    }

    /** Why the time or cost limit cannot be saved, or null. */
    fun limitError(): String? = when {
        limit(timeoutText, 1440.0).isFailure -> "Fix the time limit to save."
        limit(costText, 1000.0).isFailure -> "Fix the cost limit to save."
        else -> null
    }

    /**
     * The body for POST or PATCH: cleared limits go as null and a cleared precheck,
     * model, device, folder or zone as "", so the hub drops them (core
     * scheduler/routines.ts). Call it only when [limitError] is null.
     */
    fun body(expr: String): JsonObject = buildJsonObject {
        fun rules(t: String) = JsonArray(t.lines().map { it.trim() }.filter { it.isNotEmpty() }.distinct().map { JsonPrimitive(it) })
        put("name", JsonPrimitive(name.trim()))
        put("schedule", JsonPrimitive(expr))
        put("prompt", JsonPrimitive(prompt))
        put("agent", JsonPrimitive(agent))
        put("mode", JsonPrimitive(mode))
        put("enabled", JsonPrimitive(enabled))
        put("sessionPolicy", JsonPrimitive(sessionPolicy))
        put("notify", JsonPrimitive(notify))
        put("onApproval", JsonPrimitive(onApproval))
        put("allow", rules(allow))
        put("deny", rules(deny))
        put("precheck", JsonPrimitive(precheck.trim()))
        put("model", JsonPrimitive(model.orEmpty()))
        put("device", JsonPrimitive(device.orEmpty()))
        put("cwd", JsonPrimitive(cwd.trim()))
        put("timezone", JsonPrimitive(timezone.orEmpty()))
        put("timeoutMin", limit(timeoutText, 1440.0).getOrNull()?.let { JsonPrimitive(it) } ?: JsonNull)
        put("maxCostUsd", limit(costText, 1000.0).getOrNull()?.let { JsonPrimitive(it) } ?: JsonNull)
        template?.let { put("template", JsonPrimitive(it)) }
    }
}
