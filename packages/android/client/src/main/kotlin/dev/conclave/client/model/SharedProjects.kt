package dev.conclave.client.model

import kotlinx.serialization.Serializable

// Shared projects with friends (docs/design/FRIENDS.md, "Shared projects as built"): the same shapes as packages/core/src/client/shared-projects.ts.

/** A member of a shared project. [state]: invited, active, declined, left or removed. */
@Serializable
data class SharedMemberDto(
    val fingerprint: String = "",
    val name: String = "",
    val role: String = "member",
    val state: String = "active",
    val you: Boolean = false,
    val friendId: String? = null,
    val github: String? = null,
)

/** A chat item's share: the card, and where it is here (accepted share or own session). */
@Serializable
data class SharedItemChat(
    val shareId: String = "",
    val kind: String = "chat",
    val summary: ShareSummary = ShareSummary(),
    val receivedId: String? = null,
    val sessionId: String? = null,
)

/** A note, a memory or a chat in a shared project. Only its author edits or deletes it. */
@Serializable
data class SharedItemDto(
    val id: String,
    val kind: String = "note",
    val author: String = "",
    val authorName: String = "",
    val mine: Boolean = false,
    val version: Int = 1,
    val title: String? = null,
    val text: String = "",
    val chat: SharedItemChat? = null,
    val deleted: Boolean = false,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val receivedAt: Long = 0,
    val unread: Boolean = false,
)

@Serializable
data class SharedProjectOwner(val fingerprint: String = "", val name: String = "", val you: Boolean = false, val friendId: String? = null)

@Serializable
data class SharedProjectCounts(val notes: Int = 0, val memories: Int = 0, val chats: Int = 0)

/**
 * GET /api/shared-projects/:id (with [items]) and the list's entries
 * (without). [state]: invited, active, declined, left, removed or ended.
 */
@Serializable
data class SharedProjectDto(
    val id: String,
    val name: String = "",
    val description: String? = null,
    val repo: String? = null,
    val role: String = "member",
    val state: String = "active",
    val owner: SharedProjectOwner = SharedProjectOwner(),
    val members: List<SharedMemberDto> = emptyList(),
    val counts: SharedProjectCounts = SharedProjectCounts(),
    val unread: Int = 0,
    val line: String = "",
    val localProjectId: String? = null,
    val shareNewSessions: Boolean = false,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val readAt: Long? = null,
    val items: List<SharedItemDto> = emptyList(),
)

@Serializable
data class CreateSharedProjectInput(
    val name: String,
    val repo: String? = null,
    val localProjectId: String? = null,
    val members: List<String>? = null,
    val notes: String? = null,
    val shareNewSessions: Boolean? = null,
)

@Serializable
data class SharedNoteInput(val title: String? = null, val text: String)

@Serializable
data class SharedWriteResult(val item: SharedItemDto, val redacted: Int = 0)

@Serializable
data class SharedMemoryCandidate(val id: String, val content: String = "", val kind: String = "", val scopeKey: String? = null, val shared: Boolean = false)

@Serializable
data class SharedItemVersionDto(val version: Int = 1, val title: String? = null, val text: String = "", val deleted: Boolean = false, val updatedAt: Long = 0, val receivedAt: Long = 0)

@Serializable
data class SharedPullDto(val number: Int = 0, val title: String = "", val url: String = "", val author: String = "", val branch: String = "", val draft: Boolean = false, val updatedAt: Long? = null)

@Serializable
data class SharedCodeMember(val fingerprint: String = "", val name: String = "", val you: Boolean = false, val github: String? = null, val pulls: List<SharedPullDto> = emptyList())

/** GET /api/shared-projects/:id/code: each member's pull requests on the repository, read with this hub's GitHub token. */
@Serializable
data class SharedProjectCodeDto(
    val repo: String? = null,
    val url: String? = null,
    val connected: Boolean = false,
    val reason: String? = null,
    val defaultBranch: String? = null,
    val members: List<SharedCodeMember> = emptyList(),
    val others: List<SharedPullDto> = emptyList(),
    val branches: List<String> = emptyList(),
)
