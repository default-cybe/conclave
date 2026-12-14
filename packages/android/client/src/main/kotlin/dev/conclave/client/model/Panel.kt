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

/** GET /api/browser/sessions/:id: whether the session has a tab open, and whether the owner holds it. */
@Serializable
data class BrowserLiveState(
    val open: Boolean = false,
    /** The owner took over: the session's browser tools wait until Give back. */
    val held: Boolean = false,
    val url: String? = null,
    val profile: String? = null,
)

/** One frame of the tab: a JPEG (base64) in the page's own pixel space. */
@Serializable
data class BrowserFrame(
    val seq: Int = 0,
    val url: String = "",
    val width: Double = 0.0,
    val height: Double = 0.0,
    val data: String = "",
)
