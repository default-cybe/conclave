package dev.conclave.client

import dev.conclave.client.model.ChatFolder
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

// Chat folders (hub routes-folders.ts, core client/index.ts chatFolders...),
// the Next look's. The owner only, on a hub with ui.next; 404 for everyone else.

private val folderList = ListSerializer(ChatFolder.serializer())

suspend fun ConclaveClient.chatFolders(): List<ChatFolder> = get(p("api", "chat-folders"), folderList)

suspend fun ConclaveClient.createChatFolder(name: String, color: String? = null): ChatFolder = sendJson(
    "POST", p("api", "chat-folders"),
    buildJsonObject {
        put("name", name)
        if (color != null) put("color", color)
    },
    ChatFolder.serializer(),
)

/** Rename or recolour; a null field is left as it is. */
suspend fun ConclaveClient.patchChatFolder(id: String, name: String? = null, color: String? = null): ChatFolder = sendJson(
    "PATCH", p("api", "chat-folders", id),
    buildJsonObject {
        if (name != null) put("name", name)
        if (color != null) put("color", color)
    },
    ChatFolder.serializer(),
)

/** Deletes the folder only: its chats stay. */
suspend fun ConclaveClient.deleteChatFolder(id: String) = sendUnit("DELETE", p("api", "chat-folders", id))

/** The folders in this order; returns the fresh list. */
suspend fun ConclaveClient.orderChatFolders(ids: List<String>): List<ChatFolder> = sendJson(
    "PUT", p("api", "chat-folders", "order"),
    buildJsonObject { putJsonArray("ids") { ids.forEach { add(JsonPrimitive(it)) } } },
    folderList,
)

/** Put a chat in a folder, or take it out with a null [folderId]; returns the fresh list. */
suspend fun ConclaveClient.fileChat(sessionId: String, folderId: String?): List<ChatFolder> = sendJson(
    "PUT", p("api", "chat-folders", "items", sessionId),
    buildJsonObject { put("folderId", folderId?.let { JsonPrimitive(it) } ?: JsonNull) },
    folderList,
)
