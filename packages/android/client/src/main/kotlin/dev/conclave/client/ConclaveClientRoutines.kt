package dev.conclave.client

import dev.conclave.client.model.AddSuggestionResult
import dev.conclave.client.model.Routine
import dev.conclave.client.model.RoutineSuggestions
import dev.conclave.client.model.RoutineTemplate
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject

// The routine editor, templates and suggestions: the same calls as
// createRoutine, updateRoutine, routineTemplates, routineSuggestions and
// addRoutineSuggestion in packages/core/src/client/index.ts.

/**
 * Create ([id] null) or update a routine from the editor's body. The body is
 * JSON so a cleared limit goes as null and a cleared precheck as "", which
 * the hub reads as "drop it" (core scheduler/routines.ts cleanExtra).
 */
suspend fun ConclaveClient.saveRoutine(id: String?, body: JsonObject): Routine =
    if (id == null) sendJson("POST", p("api", "routines"), body, Routine.serializer())
    else sendJson("PATCH", p("api", "routines", id), body, Routine.serializer())

suspend fun ConclaveClient.routineTemplates(): List<RoutineTemplate> =
    get(p("api", "routines", "templates"), ListSerializer(RoutineTemplate.serializer()))

suspend fun ConclaveClient.routineSuggestions(): RoutineSuggestions =
    get(p("api", "routines", "suggestions"), RoutineSuggestions.serializer())

/** Creates the suggested agent when it is missing, then the routine on the device the hub picks for its role. */
suspend fun ConclaveClient.addRoutineSuggestion(id: String, enabled: Boolean): AddSuggestionResult =
    sendJson("POST", p("api", "routines", "suggestions", id, "add"), buildJsonObject { put("enabled", kotlinx.serialization.json.JsonPrimitive(enabled)) }, AddSuggestionResult.serializer())
