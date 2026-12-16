package dev.conclave.client.logic

import dev.conclave.client.model.Project
import dev.conclave.client.model.Session
import dev.conclave.client.model.SharedItemDto
import dev.conclave.client.model.SharedMemberDto
import dev.conclave.client.model.SharedProjectDto
import dev.conclave.client.model.friendShareRole

/** The words and orders of the shared project screens, as the web's lib/sharedProjects.ts. */
object SharedProjectWords {
    private val REPO = Regex("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$")

    fun invite(p: SharedProjectDto) = p.state == "invited"

    /** Read only here: left, taken out, ended or declined. */
    fun closed(p: SharedProjectDto) = p.state != "active" && p.state != "invited"

    /** The state as a word with its tone, for lists. */
    fun word(p: SharedProjectDto): Pair<String, FriendTone> = when (p.state) {
        "invited" -> "Invited" to FriendTone.WARN
        "active" -> if (p.unread > 0) "${p.unread} new" to FriendTone.WARN else (if (p.role == "owner") "Yours" else "Member") to FriendTone.DIM
        "declined" -> "Declined" to FriendTone.DIM
        "left" -> "Left" to FriendTone.DIM
        "removed" -> "Taken out" to FriendTone.DIM
        else -> "Ended" to FriendTone.DIM
    }

    /** Invites first, then those with something new, then the newest. Closed ones last. */
    fun ordered(list: List<SharedProjectDto>): List<SharedProjectDto> {
        fun rank(p: SharedProjectDto) = if (invite(p)) 0 else if (p.state == "active") (if (p.unread > 0) 1 else 2) else 3
        return list.sortedWith(compareBy<SharedProjectDto> { rank(it) }.thenByDescending { it.updatedAt })
    }

    /** owner/name from a GitHub address or a remote; null when it is not GitHub. */
    fun repo(text: String?): String? {
        if (text.isNullOrBlank()) return null
        val s = text.trim()
            .replace(Regex("^git@github\\.com:", RegexOption.IGNORE_CASE), "")
            .replace(Regex("^(?:https?://)?(?:www\\.)?github\\.com/", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\.git$", RegexOption.IGNORE_CASE), "")
            .trimEnd('/')
        return s.takeIf { REPO.matches(it) && !Regex("/\\.\\.?$").containsMatchIn(it) }
    }

    /** The GitHub repository of a project of this hub, from its remotes. */
    fun repoOfProject(p: Project?): String? = p?.identity?.remotes?.firstNotNullOfOrNull { r ->
        Regex("^github\\.com/(.+)$", RegexOption.IGNORE_CASE).find(r)?.let { repo(it.groupValues[1]) }
    }

    /** A shared project already made from this project of the hub (active or waiting). */
    fun sharedFrom(localId: String, list: List<SharedProjectDto>): SharedProjectDto? =
        list.firstOrNull { it.localProjectId == localId && (it.state == "active" || it.state == "invited") }

    /** "A, B and C". */
    fun names(list: List<String>): String = if (list.size <= 1) list.firstOrNull().orEmpty() else list.dropLast(1).joinToString(", ") + " and " + list.last()

    fun membersLine(p: SharedProjectDto): String {
        val others = p.members.filter { !it.you && it.state == "active" }.map { it.name }
        val waiting = p.members.count { !it.you && it.state == "invited" }
        val w = if (waiting > 0) "$waiting ${if (waiting == 1) "invite" else "invites"} waiting" else ""
        if (others.isEmpty()) return w.ifEmpty { "Just you so far" }
        return "With ${names(others)}" + if (w.isNotEmpty()) ", $w" else ""
    }

    /** "You own it. With Bob." or "Alice owns it. Carol is in it too." */
    fun ownerLine(p: SharedProjectDto): String {
        if (p.role == "owner") return "You own it. ${membersLine(p)}."
        val others = p.members.filter { !it.you && it.role != "owner" && it.state == "active" }.map { it.name }
        return "${p.owner.name} owns it." + if (others.isNotEmpty()) " ${names(others)} ${if (others.size == 1) "is" else "are"} in it too." else ""
    }

    /** The items of one kind, newest first, without deleted ones. */
    fun items(p: SharedProjectDto, kind: String): List<SharedItemDto> = p.items.filter { it.kind == kind && !it.deleted }.sortedByDescending { it.updatedAt }

    /** Under an item: "You, version 2" or "From Sam's hub, version 3". */
    fun byLine(i: SharedItemDto): String = (if (i.mine) "You" else "From ${i.authorName}'s hub") + if (i.version > 1) ", version ${i.version}" else ""

    /** A member under the Members heading: "Member, invited, @sam, through the owner". */
    fun memberLine(m: SharedMemberDto): String {
        val state = mapOf("invited" to "invited", "declined" to "declined", "left" to "left", "removed" to "taken out")[m.state]
        return (if (m.role == "owner") "Owner" else "Member") + (state?.let { ", $it" } ?: "") + (m.github?.let { ", @$it" } ?: "") + if (!m.you && m.friendId == null) ", through the owner" else ""
    }

    fun secrets(n: Int): String = if (n == 1) "A secret was taken out before it left your hub." else "$n secrets were taken out before they left your hub."

    /** The Inbox line of a project with items from members not read yet. */
    fun unreadLine(p: SharedProjectDto): String = if (p.unread == 1) "Something new from a member" else "${p.unread} new things from members"

    /** Share project's shareNewSessions: true only while it is linked to a project or a repository, else left out. */
    fun shareNewOnCreate(on: Boolean, localProjectId: String?, repo: String): Boolean? =
        if (on && (localProjectId != null || repo.isNotBlank())) true else null

    /** Share chats' choices (web ChatPicker): top level, not archived, not a friend's share; searched, then the newest 30. */
    fun chatChoices(sessions: List<Session>, q: String): List<Session> {
        val word = q.trim()
        return sessions.filter { it.parentId == null && !it.archived && it.friendShareRole == null && (word.isEmpty() || it.title.contains(word, ignoreCase = true)) }
            .sortedByDescending { it.updatedAt }
            .take(30)
    }
}

/** One load of a page or a part of it: what came, that it is gone (404), or why it failed. Loading while all three are empty. */
data class Loaded<T>(val value: T? = null, val missing: Boolean = false, val error: String? = null) {
    val loading get() = value == null && !missing && error == null
    fun ok(v: T) = Loaded(v)

    /** A 404 drops what was shown; any other failure keeps it and says why. */
    fun failed(status: Int?, message: String) = if (status == 404) Loaded<T>(missing = true) else copy(error = message)

    fun retry() = copy(error = null)
}
