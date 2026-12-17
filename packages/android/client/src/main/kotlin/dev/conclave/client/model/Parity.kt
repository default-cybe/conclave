package dev.conclave.client.model

import kotlinx.serialization.Serializable

// Shapes for ConclaveClientParity.kt: the same as ConnectedAppDto, MemoryReviewItem and Contact in packages/core/src/client.

/** An app that reaches this account through /mcp with its own sign in (GET /api/oauth/apps). */
@Serializable
data class ConnectedApp(
    val id: String,
    val name: String = "",
    /** Where it sends you back, such as claude.ai. */
    val host: String = "",
    val identity: String? = null,
    /** "dcr" or "cimd". */
    val kind: String = "dcr",
    val scopes: List<ConnectedAppScope> = emptyList(),
    val createdAt: Long = 0,
    val lastUsedAt: Long? = null,
)

/** One thing a connected app may do: "memory:read", "memory:write" or "chats:read". */
@Serializable
data class ConnectedAppScope(val id: String, val label: String = "")

/** A memory learned from one past chat only, waiting for Accept or Reject (GET /api/memory/review). */
@Serializable
data class MemoryReviewItem(
    val memory: MemoryEntry,
    /** The quote it came from. */
    val evidence: String? = null,
    /** "user_said", "tool_verified" or "user_accepted". */
    val basis: String? = null,
    val source: String? = null,
    val device: String? = null,
    val observedAt: Long? = null,
    val seenCount: Int = 1,
    /** Title of the chat it came from, when that chat is in Conclave. */
    val sessionTitle: String? = null,
)

/** POST /api/memory/review: how many were accepted and rejected. */
@Serializable
data class MemoryReviewResult(val accepted: Int = 0, val rejected: Int = 0)

/** Someone to add to a shared chat (GET /api/contacts): a public card, no sign-in name or email. */
@Serializable
data class Contact(
    /** "account:<id>" or "friend:<id>". */
    val party: String,
    val name: String = "",
    val avatarVersion: Long? = null,
)
