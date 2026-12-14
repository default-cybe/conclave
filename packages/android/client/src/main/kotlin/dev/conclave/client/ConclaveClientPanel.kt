package dev.conclave.client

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

/** One block of a message, whole (a trimmed one too). */
suspend fun ConclaveClient.messageBlock(id: String, messageId: String, index: Int): ContentBlock =
    get(p("api", "sessions", id, "messages", messageId, "blocks", index.toString()), ContentBlock.serializer())
