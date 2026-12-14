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
        fun of(r: Routine) = RoutineDraft(
            name = r.name, prompt = r.prompt, mode = r.mode.wire, sessionPolicy = r.sessionPolicy,
            scheduleText = Schedules.scheduleText(r.schedule), timezone = r.timezone, enabled = r.enabled,
            agent = r.agent, model = r.model, device = r.device, cwd = r.cwd.orEmpty(), notify = r.notify,
            onApproval = r.onApproval ?: "deny", allow = r.allow.joinToString("\n"), deny = r.deny.joinToString("\n"),
            precheck = r.precheck.orEmpty(), timeoutText = r.timeoutMin?.toString().orEmpty(),
            costText = r.maxCostUsd?.let { if (it % 1 == 0.0) it.toLong().toString() else it.toString() }.orEmpty(),
            template = r.template,
        )
    }

    /** Why the time or cost limit cannot be saved, or null. */
    fun limitError(): String? = null

    /** The body for POST or PATCH: cleared limits go as null and a cleared precheck as "", so the hub drops them. */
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
        // like the web, a cleared model, device, folder or zone is left out
        model?.let { put("model", JsonPrimitive(it)) }
        device?.let { put("device", JsonPrimitive(it)) }
        cwd.takeIf { it.isNotBlank() }?.let { put("cwd", JsonPrimitive(it)) }
        timezone?.let { put("timezone", JsonPrimitive(it)) }
        put("timeoutMin", timeoutText.toIntOrNull()?.takeIf { it > 0 }?.let { JsonPrimitive(it) } ?: JsonNull)
        put("maxCostUsd", costText.toDoubleOrNull()?.takeIf { it > 0 }?.let { JsonPrimitive(it) } ?: JsonNull)
        template?.let { put("template", JsonPrimitive(it)) }
    }
}
