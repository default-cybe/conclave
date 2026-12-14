package dev.conclave.client

import dev.conclave.client.logic.SessionDetails
import dev.conclave.client.logic.UrlSource
import dev.conclave.client.model.ContentBlock
import dev.conclave.client.model.SessionFile
import dev.conclave.client.model.ShellInfo
import kotlinx.serialization.builtins.ListSerializer

// The session panel and its Files tab: the same calls as shells,
// sessionFiles and messageBlock in packages/core/src/client/index.ts.

/** The background shells the hub holds for the session (ContextPanel.tsx TasksCard). */
suspend fun ConclaveClient.sessionShells(id: String): List<ShellInfo> =
    get(p("api", "sessions", id, "shells"), ListSerializer(ShellInfo.serializer()))

/** Every file of the conversation, newest first (FilesTab.tsx). */
suspend fun ConclaveClient.sessionFiles(id: String): List<SessionFile> =
    get(p("api", "sessions", id, "files"), ListSerializer(SessionFile.serializer()))

/**
 * A file the hub lists by URL only (an attachment or a tool picture with a
 * link): a data: URL decoded here, a hub /api/ address read with the token,
 * any other http(s) address read without it (SessionDetails.urlSource).
 */
suspend fun ConclaveClient.urlBytes(url: String): ByteArray = when (val s = SessionDetails.urlSource(url, baseUrl)) {
    is UrlSource.Inline -> s.bytes
    is UrlSource.Hub -> getBytesAt(s.url, auth = true)
    is UrlSource.Web -> getBytesAt(s.url, auth = false)
    null -> throw IllegalArgumentException("This file's address cannot be opened here.")
}

/** One block of a message, whole (a trimmed one too). */
suspend fun ConclaveClient.messageBlock(id: String, messageId: String, index: Int): ContentBlock =
    get(p("api", "sessions", id, "messages", messageId, "blocks", index.toString()), ContentBlock.serializer())
