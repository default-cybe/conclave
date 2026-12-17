package dev.conclave.client.logic

import dev.conclave.client.model.ChatFolder
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.Me
import dev.conclave.client.model.NextPrefs
import dev.conclave.client.model.Session

/**
 * The Next look on the phone (web lib/next, r5 FOUNDATION.md): the owner's
 * own look behind a private switch. The hub opens it only to the owner on a
 * hub with ui.next (GET /api/me next: true); everyone else sees Classic and
 * nothing new, so nothing here shows unless [allowed].
 */
object NextLook {
    /** The palettes, in the web's order (core NEXT_PALETTES); Classic is look "classic", not a palette. The owner's two favourites come first. */
    val PALETTES = listOf(
        "magenta" to "Purple Magenta", "black" to "Classic Black", "dusk" to "Dusk",
        "orbit" to "Orbit", "bindery" to "Paper", "cyanotype" to "Sea", "persimmon" to "Ember", "lichen" to "Lichen",
    )

    const val LOOK_HELP = "The new side panel, chat folders, palettes and the model chip. Off is Classic."
    const val GO_WORDS = "A new side panel with folders for chats from any project, themes, and quicker motion. Your chats and drafts stay where they are."
    const val ADAPTIVE_HELP = "The accent follows the mode: Chat, Assistant, Code, Security."

    /** What the app paints: the palette and whether the accent follows the mode. */
    data class Shown(val palette: String, val adaptive: Boolean)

    /** The hub opens Next to this account. */
    fun allowed(me: Me?): Boolean = me?.next == true

    fun prefs(me: Me?): NextPrefs = me?.preferences?.next ?: NextPrefs()

    /** Next is on: allowed and the owner chose it; null is Classic. */
    fun shown(me: Me?): Shown? {
        if (!allowed(me)) return null
        val p = prefs(me)
        if (p.look != "next") return null
        return Shown(palette(p.theme), p.adaptive)
    }

    fun palette(name: String?): String = PALETTES.firstOrNull { it.first == name }?.first ?: "orbit"

    /**
     * The phone keeps the last answer for its hub, so the first frame after a
     * start is already right: "<hub url>|<palette>|<adaptive>". Another hub
     * (or none) reads as Classic.
     */
    fun cache(hub: String?, s: Shown?): String? = if (hub == null || s == null) null else "$hub|${s.palette}|${if (s.adaptive) 1 else 0}"

    fun fromCache(value: String?, hub: String?): Shown? {
        if (value == null || hub == null) return null
        val i = value.lastIndexOf('|')
        val j = value.lastIndexOf('|', i - 1)
        if (i < 0 || j < 0 || value.substring(0, j) != hub) return null
        return Shown(palette(value.substring(j + 1, i)), value.substring(i + 1) == "1")
    }

    // ---- usage under the composer (web features/next/chat/Limits.tsx) ----

    /** The one usage line: the tightest family, its % left (null: unknown, never 0), when it resets, and how many other families the sheet lists. */
    data class Usage(val name: String, val left: Int?, val resetsAt: Long?, val more: Int)

    /** The fullest known window across [families]; ties go to the earlier reset. Null with no family at all. */
    fun usage(families: List<Limits.Family>, limits: List<LimitState>): Usage? {
        if (families.isEmpty()) return null
        val t = families.mapNotNull { f -> Limits.familyTightest(f, limits)?.let { f to it } }
            .minWithOrNull(compareByDescending<Pair<Limits.Family, Limits.Tightest>> { it.second.used }.thenBy { it.second.window.resetsAt ?: Long.MAX_VALUE })
        val more = families.size - 1
        return if (t == null) Usage(families.first().name, null, null, more) else Usage(t.first.name, 100 - t.second.used, t.second.window.resetsAt, more)
    }

    /** "Anthropic 18% left · resets 16:30", "Anthropic limit reached · resets 16:30" or "Anthropic usage unknown". */
    fun usageWords(u: Usage, now: Long, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String {
        val resets = u.resetsAt?.takeIf { it > now }?.let { " · resets " + Limits.resetWords(it, now, zone) }.orEmpty()
        return when (u.left) {
            null -> "${u.name} usage unknown"
            0 -> "${u.name} limit reached$resets"
            else -> "${u.name} ${u.left}% left$resets"
        }
    }

    /** The phone's short form for the row under the box: "18% left", "Limit reached" or "Usage unknown". */
    fun usageShort(u: Usage): String = when (u.left) {
        null -> "Usage unknown"
        0 -> "Limit reached"
        else -> "${u.left}% left"
    }

    // ---- chat folders (web features/next/side/folders.ts) ----------------

    /** The six colours offered (the hub takes a longer list). Glyph colour only. */
    val FOLDER_COLORS = listOf("violet", "blue", "teal", "green", "amber", "red")

    /** Every chat id that sits in a folder: the panel's other groups leave them out. */
    fun filed(list: List<ChatFolder>): Set<String> = list.flatMapTo(HashSet()) { it.sessions }

    fun folderOf(list: List<ChatFolder>, sessionId: String): ChatFolder? = list.firstOrNull { sessionId in it.sessions }

    /** The list after moving a chat to a folder (or out with null), first in its new folder. */
    fun movedTo(list: List<ChatFolder>, sessionId: String, folderId: String?): List<ChatFolder> = list.map { f ->
        val rest = f.sessions - sessionId
        f.copy(sessions = if (f.id == folderId) listOf(sessionId) + rest else rest)
    }

    /** The ids with [id] moved by [by] places, clamped. */
    fun nudged(ids: List<String>, id: String, by: Int): List<String> {
        val at = ids.indexOf(id)
        if (at < 0) return ids
        val rest = ids - id
        return rest.toMutableList().apply { add((at + by).coerceIn(0, rest.size), id) }
    }

    /** A folder's chats, newest activity first; archived and missing ones are left out. */
    fun rows(f: ChatFolder, sessions: List<Session>): List<Session> {
        val byId = sessions.associateBy { it.id }
        return f.sessions.mapNotNull { byId[it] }.filterNot { it.archived }.sortedByDescending { it.updatedAt }
    }
}
