package dev.conclave.client.model

import kotlinx.serialization.Serializable

// Shared chats (docs/design/SHARED-WITH-MEMBERS.md 6) and the offer to import
// a new computer's chats (core import/offers.ts): mirrors ChatInviteCard and
// ImportOffer in packages/core/src/client.

/** A chat you were invited to, or one you are in that someone else owns: its name, who owns it, your access. */
@Serializable
data class ChatInviteCard(
    val chatId: String,
    val title: String = "",
    val owner: String = "",
    /** "viewer" or "participant". */
    val access: String = "participant",
    /** "joined" (from now on) or "all" (with earlier messages). */
    val history: String = "joined",
    val invitedAt: Long = 0,
)

/** "Found 12 chats from Claude Code and Codex on studio. Import them?" One open offer per device. */
@Serializable
data class ImportOffer(
    val device: String,
    val deviceName: String = "",
    val chats: Int = 0,
    val text: String = "",
    val createdAt: Long = 0,
)
