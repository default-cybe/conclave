package dev.conclave.client

import dev.conclave.client.logic.AgentEdit
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.ChatParticipant
import dev.conclave.client.model.ConnectedApp
import dev.conclave.client.model.Contact
import dev.conclave.client.model.MemoryReviewItem
import dev.conclave.client.model.MemoryReviewResult
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

// What the web and iPad apps had and Android lacked: the agent editor's save, the
// memory review queue, the people of a shared chat and connected apps. The same
// calls as packages/core/src/client/index.ts.

/** GET /api/agents as the hub sent it, so a save keeps the fields [AgentDef] does not know. */
suspend fun ConclaveClient.agentsJson(): List<JsonObject> = get(p("api", "agents"), ListSerializer(JsonObject.serializer()))

/** PUT /api/agents/:name with [AgentEdit.body]: [raw] is the agent it started from (the one copied, for a copy). */
suspend fun ConclaveClient.saveAgentDef(def: AgentDef, scope: String, raw: JsonObject? = null): AgentDef =
    sendJson("PUT", p("api", "agents", def.name), AgentEdit.body(def, scope, raw), AgentDef.serializer())

/**
 * The editor's Save: reads the hub's agents now, refuses a new one ([isNew]) whose name is taken there
 * (unless it is the read-only [replaces]), then PUTs over [from], the agent it was made from.
 */
suspend fun ConclaveClient.saveAgentFrom(def: AgentDef, from: String, isNew: Boolean, replaces: String? = null): AgentDef {
    val fresh = agentsJson()
    if (isNew) AgentEdit.freshNameError(def.name, fresh, replaces)?.let { throw IllegalArgumentException(it) }
    return saveAgentDef(def, AgentEdit.scope(def), fresh.firstOrNull { (it["name"] as? JsonPrimitive)?.content == from })
}

/** Memories learned from one past chat only; agents do not see them until accepted. */
suspend fun ConclaveClient.memoryReview(): List<MemoryReviewItem> = get(p("api", "memory", "review"), ListSerializer(MemoryReviewItem.serializer()))

/** Accept puts them in memory, Reject deletes them. */
suspend fun ConclaveClient.answerMemoryReview(accept: List<String>, reject: List<String>): MemoryReviewResult = sendJson(
    "POST", p("api", "memory", "review"),
    buildJsonObject {
        putJsonArray("accept") { accept.forEach { add(it) } }
        putJsonArray("reject") { reject.forEach { add(it) } }
    },
    MemoryReviewResult.serializer(),
)

/** People this account can add to a chat. */
suspend fun ConclaveClient.contacts(): List<Contact> = get(p("api", "contacts"), ListSerializer(Contact.serializer()))

/** Invite [party] ("account:<id>"); [access] viewer or participant, [history] joined or all. */
suspend fun ConclaveClient.inviteChatParticipant(chatId: String, party: String, access: String, history: String): ChatParticipant = sendJson(
    "POST", p("api", "sessions", chatId, "participants"),
    buildJsonObject { put("party", party); put("access", access); put("history", history) },
    ChatParticipant.serializer(),
)

/** Change one person's access or history; a null field stays as it is. */
suspend fun ConclaveClient.updateChatParticipant(chatId: String, accountId: String, access: String? = null, history: String? = null): ChatParticipant = sendJson(
    "PATCH", p("api", "sessions", chatId, "participants", accountId),
    buildJsonObject { access?.let { put("access", it) }; history?.let { put("history", it) } },
    ChatParticipant.serializer(),
)

/** Remove someone, or cancel their invite. */
suspend fun ConclaveClient.removeChatParticipant(chatId: String, accountId: String) = sendUnit("DELETE", p("api", "sessions", chatId, "participants", accountId))

/** Leave a chat someone else owns. */
suspend fun ConclaveClient.leaveChat(chatId: String) = sendUnit("POST", p("api", "sessions", chatId, "leave"))

/** Apps that reach this account's memory through /mcp (claude.ai, ChatGPT). */
suspend fun ConclaveClient.connectedApps(): List<ConnectedApp> = get(p("api", "oauth", "apps"), ListSerializer(ConnectedApp.serializer()))

/** End an app's access: its tokens and its registration go. */
suspend fun ConclaveClient.revokeConnectedApp(id: String) = sendUnit("DELETE", p("api", "oauth", "apps", id))
