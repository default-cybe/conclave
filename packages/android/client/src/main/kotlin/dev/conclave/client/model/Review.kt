package dev.conclave.client.model

import kotlinx.serialization.Serializable

/**
 * One Security finding as the hub lists it for review (GET /api/review/findings):
 * [id] is the finding notice's message id, [createdAt] epoch ms. Only the
 * account's own Security sessions, never incognito ones. [note] and [fix] are
 * the reviewer's, saved on the hub with [revision] (PATCH answers 409 when it is stale).
 */
@Serializable
data class ReviewRow(
    val id: String,
    val sessionId: String = "",
    val sessionTitle: String = "",
    val device: String = "",
    val cwd: String = "",
    val createdAt: Long = 0,
    val title: String = "",
    /** confirmed, partial or refuted; anything else reads partial. */
    val state: String = "partial",
    val location: String = "",
    val summary: String = "",
    val note: String = "",
    val fix: String = "",
    val revision: Long = 0,
    /** Closed: fixed or dismissed; null while open, and from an older hub. Not the hunt's verdict, which is [state]. */
    val status: String? = null,
    val statusReason: String? = null,
    /** What the hunt recorded: the route that reaches it, its CWE, and high, medium or low. */
    val entry: String? = null,
    val cwe: String? = null,
    val severity: String? = null,
)

/** One page, latest first; [next] is the opaque cursor of the page after it, null on the last. */
@Serializable
data class ReviewPage(val items: List<ReviewRow> = emptyList(), val next: String? = null)

/** PATCH /api/review/findings/:id body. Each text at most 4000 characters. [status]: open, fixed or dismissed (which needs [statusReason]); null leaves it. */
@Serializable
data class ReviewNotePatch(val note: String, val fix: String, val revision: Long, val status: String? = null, val statusReason: String? = null)
