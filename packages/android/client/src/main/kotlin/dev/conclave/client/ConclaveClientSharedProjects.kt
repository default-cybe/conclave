package dev.conclave.client

import dev.conclave.client.model.CreateSharedProjectInput
import dev.conclave.client.model.SharedItemVersionDto
import dev.conclave.client.model.SharedMemoryCandidate
import dev.conclave.client.model.SharedNoteInput
import dev.conclave.client.model.SharedProjectCodeDto
import dev.conclave.client.model.SharedProjectDto
import dev.conclave.client.model.SharedWriteResult
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Shared projects: the same calls as sharedProjects ... markSharedProjectRead in packages/core/src/client/index.ts.

private fun base(vararg rest: String) = listOf("api", "shared-projects") + rest
private val one = SharedProjectDto.serializer()
private val write = SharedWriteResult.serializer()
private fun ids(key: String, list: List<String>) = buildJsonObject { put(key, JsonArray(list.map { JsonPrimitive(it) })) }

suspend fun ConclaveClient.sharedProjects(): List<SharedProjectDto> = get(base(), ListSerializer(one))

/** One project with its items. */
suspend fun ConclaveClient.sharedProject(id: String): SharedProjectDto = get(base(id), one)

suspend fun ConclaveClient.createSharedProject(input: CreateSharedProjectInput): SharedProjectDto =
    send("POST", base(), CreateSharedProjectInput.serializer(), input, one)

/**
 * PATCH: only the fields given change. [clearRepo] and [clearLocal] send
 * null, which unlinks it.
 */
suspend fun ConclaveClient.updateSharedProject(
    id: String,
    repo: String? = null,
    clearRepo: Boolean = false,
    localProjectId: String? = null,
    clearLocal: Boolean = false,
    shareNewSessions: Boolean? = null,
): SharedProjectDto = sendJson(
    "PATCH",
    base(id),
    buildJsonObject {
        if (clearRepo) put("repo", JsonNull) else repo?.let { put("repo", it) }
        if (clearLocal) put("localProjectId", JsonNull) else localProjectId?.let { put("localProjectId", it) }
        shareNewSessions?.let { put("shareNewSessions", it) }
    },
    one,
)

/** Leave (a member) or end (the owner); with [forget], drop the read only copy from this hub. */
suspend fun ConclaveClient.leaveSharedProject(id: String, forget: Boolean = false) {
    call<Unit>("DELETE", base(id), if (forget) mapOf("forget" to 1) else emptyMap(), null, null)
}

suspend fun ConclaveClient.acceptSharedProject(id: String): SharedProjectDto = sendJson("POST", base(id, "accept"), null, one)

suspend fun ConclaveClient.declineSharedProject(id: String): SharedProjectDto = sendJson("POST", base(id, "decline"), null, one)

suspend fun ConclaveClient.inviteToSharedProject(id: String, friends: List<String>): SharedProjectDto = sendJson("POST", base(id, "members"), ids("friends", friends), one)

suspend fun ConclaveClient.removeSharedMember(id: String, fingerprint: String): SharedProjectDto = sendJson("DELETE", base(id, "members", fingerprint), null, one)

suspend fun ConclaveClient.addSharedNote(id: String, input: SharedNoteInput): SharedWriteResult = send("POST", base(id, "notes"), SharedNoteInput.serializer(), input, write)

suspend fun ConclaveClient.editSharedItem(id: String, itemId: String, input: SharedNoteInput): SharedWriteResult =
    send("PATCH", base(id, "items", itemId), SharedNoteInput.serializer(), input, write)

suspend fun ConclaveClient.deleteSharedItem(id: String, itemId: String): SharedWriteResult = sendJson("DELETE", base(id, "items", itemId), null, write)

/** The last 50 versions of an item, newest first. */
suspend fun ConclaveClient.sharedItemHistory(id: String, itemId: String): List<SharedItemVersionDto> =
    get(base(id, "items", itemId, "history"), ListSerializer(SharedItemVersionDto.serializer()))

/** This hub's memories that could go to the project, the shared ones marked. */
suspend fun ConclaveClient.sharedMemoryCandidates(id: String): List<SharedMemoryCandidate> =
    get(base(id, "memory-candidates"), ListSerializer(SharedMemoryCandidate.serializer()))

suspend fun ConclaveClient.shareProjectMemories(id: String, memoryIds: List<String>): List<SharedWriteResult> =
    sendJson("POST", base(id, "memories"), ids("memoryIds", memoryIds), ListSerializer(write))

suspend fun ConclaveClient.shareProjectChats(id: String, sessionIds: List<String>): List<SharedWriteResult> =
    sendJson("POST", base(id, "chats"), ids("sessionIds", sessionIds), ListSerializer(write))

suspend fun ConclaveClient.sharedProjectCode(id: String): SharedProjectCodeDto = get(base(id, "code"), SharedProjectCodeDto.serializer())

suspend fun ConclaveClient.syncSharedProject(id: String): SharedProjectDto = sendJson("POST", base(id, "sync"), null, one)

suspend fun ConclaveClient.markSharedProjectRead(id: String): SharedProjectDto = sendJson("POST", base(id, "read"), null, one)
