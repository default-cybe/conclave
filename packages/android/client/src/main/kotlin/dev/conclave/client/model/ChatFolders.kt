package dev.conclave.client.model

import kotlinx.serialization.Serializable

/**
 * A chat folder (core client/folders.ts, hub routes-folders.ts): the owner's
 * own folder for chats from any project folder or device. Part of the Next
 * look: the hub answers 404 to everyone but the owner on a hub with ui.next.
 */
@Serializable
data class ChatFolder(
    val id: String,
    val name: String,
    /** violet, blue, teal, green, amber, orange, red, pink or gray. */
    val color: String? = null,
    /** folder, star, code, shield, book, flask, home, briefcase, image or music. */
    val icon: String? = null,
    val position: Int = 0,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    /** Session ids in this folder, newest added first. A chat is in one folder at most. */
    val sessions: List<String> = emptyList(),
)
