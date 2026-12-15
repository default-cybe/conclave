package dev.conclave.client

import dev.conclave.client.model.Goal
import dev.conclave.client.model.GoalDetail
import dev.conclave.client.model.GoalEntry
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Goals (docs/design/ROUND-LIFE-ASSISTANT.md), the routes core client/index.ts calls.

/** [status]: active, done or all. Top-level goals carry their subgoals. */
suspend fun ConclaveClient.goals(status: String? = null): List<Goal> =
    get(p("api", "goals"), ListSerializer(Goal.serializer()), mapOf("status" to status))

suspend fun ConclaveClient.goal(id: String): GoalDetail = get(p("api", "goals", id), GoalDetail.serializer())

/** title, area, description, nextStep, targetDate. */
suspend fun ConclaveClient.createGoal(body: JsonObject): Goal = sendJson("POST", p("api", "goals"), body, Goal.serializer())

/** Only the fields in [body]; a JSON null clears nextStep or targetDate. */
suspend fun ConclaveClient.updateGoal(id: String, body: JsonObject): Goal = sendJson("PATCH", p("api", "goals", id), body, Goal.serializer())

suspend fun ConclaveClient.deleteGoal(id: String) = sendUnit("DELETE", p("api", "goals", id))

suspend fun ConclaveClient.addGoalEntry(id: String, text: String): GoalEntry =
    sendJson("POST", p("api", "goals", id, "entries"), buildJsonObject { put("text", text) }, GoalEntry.serializer())

suspend fun ConclaveClient.deleteGoalEntry(id: String, entryId: String) = sendUnit("DELETE", p("api", "goals", id, "entries", entryId))
