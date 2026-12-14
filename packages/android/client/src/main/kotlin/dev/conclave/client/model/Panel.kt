package dev.conclave.client.model

import kotlinx.serialization.Serializable

// The session panel and its Files tab (packages/core/src/types.ts ShellInfo,
// core/session/files.ts SessionFile).

/** GET /api/sessions/:id/shells: a background shell the hub holds. */
@Serializable
data class ShellInfo(
    val id: String = "",
    val command: String = "",
    val description: String? = null,
    val toolUseId: String? = null,
    /** running, completed, failed or killed */
    val status: String = "running",
    val startedAt: Long = 0,
)

/** GET /api/sessions/:id/files: one file of the conversation. */
@Serializable
data class SessionFile(
    val key: String = "",
    /** generated, screenshot or uploaded */
    val group: String = "generated",
    val name: String = "",
    val mediaType: String = "",
    val size: Long? = null,
    val at: Long = 0,
    val messageId: String = "",
    val index: Int = 0,
    val part: Int? = null,
    val page: Int? = null,
    val toolUseId: String? = null,
    val image: Int? = null,
    val call: String? = null,
    val url: String? = null,
)
