package dev.conclave.client.logic

/**
 * Search as the command palette (web components/CommandPalette.tsx,
 * lib/palette.ts, lib/text.ts fuzzy; iPad Palette.swift): groups Actions,
 * Chats, Sessions, Pages, Agents, Models, Memory; ">" limits to actions,
 * "@" to chats and sessions, "#" to memory. Words match in any order, and
 * the commands used lately on this phone come first.
 */
object Palette {
    enum class Group(val words: String) {
        RECENT("Recent"), ACTIONS("Actions"), CHATS("Chats"), SESSIONS("Sessions"), PAGES("Pages"),
        AGENTS("Agents"), MODELS("Models"), MEMORY("Memory"),
        // the sub lists ("Switch model for this chat", "Run a routine now"), each a list of its own
        STYLE("Style"), RUN_ROUTINE("Run routine"), RUN_WORKFLOW("Run workflow"),
    }

    /** One row. [id] says what it does ("go:inbox", "c:<session>", "model:<ref>"); the app runs it. [text]: the words it is found by. [top]: shown with an empty query. */
    data class Item(
        val id: String,
        val group: Group,
        val label: String,
        val detail: String? = null,
        val text: String = label,
        val top: Boolean = false,
    )

    const val RECENT_MAX = 8
    private val CAPS = mapOf(Group.CHATS to 6, Group.SESSIONS to 8, Group.MODELS to 6, Group.MEMORY to 5, Group.AGENTS to 5)

    /** The query's limit (">", "@", "#") and the words after it. */
    fun parse(q: String): Pair<Char?, String> {
        val c = q.firstOrNull()
        return if (c != null && c in ">@#") c to q.drop(1).trim() else null to q.trim()
    }

    /** A direct substring scores highest, near the start; else the letters in order. -1 for no match (web lib/text.ts fuzzy). */
    fun fuzzy(query: String, target: String): Double {
        val q = query.lowercase().trim()
        if (q.isEmpty()) return 0.0
        val t = target.lowercase()
        val at = t.indexOf(q)
        if (at >= 0) return 1000 - at * 2.0 - (t.length - q.length) * 0.1
        var score = 0.0
        var ti = 0
        var streak = 0
        for (ch in q) {
            if (ch == ' ') continue
            val found = t.indexOf(ch, ti)
            if (found < 0) return -1.0
            streak = if (found == ti) streak + 1 else 0
            score += 10 + streak * 5 - (found - ti)
            if (found == 0 || t[found - 1].isWhitespace() || t[found - 1] in "/_-.") score += 8
            ti = found + 1
        }
        return score
    }

    /** Each word of the query matches somewhere; a whole-phrase match still wins. */
    fun fuzzyWords(query: String, target: String): Double {
        val words = query.lowercase().trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        val whole = fuzzy(query, target)
        if (words.size < 2) return whole
        var sum = 0.0
        for (w in words) {
            val s = fuzzy(w, target)
            if (s < 0) return whole
            sum += s
        }
        return maxOf(whole, sum / words.size)
    }

    /** The id at the front, once, at most [RECENT_MAX]. */
    fun pushRecent(list: List<String>, id: String): List<String> = (listOf(id) + list.filter { it != id }).take(RECENT_MAX)

    /** Remembered when chosen: commands, pages, agents and models. Conversations and memory are recent by their own time. */
    fun remembered(i: Item): Boolean = i.group !in setOf(Group.CHATS, Group.SESSIONS, Group.MEMORY) && i.id.substringBefore(':') !in setOf("c", "s", "mem", "hit")

    /** Best match first; a command used lately gets a lift that never beats a plain word match over a loose one. */
    fun rank(items: List<Item>, query: String, recent: List<String>): List<Item> {
        if (query.isBlank()) return items
        return items.mapNotNull { item ->
            val s = fuzzyWords(query, item.text)
            if (s < 0) null else {
                val r = recent.indexOf(item.id)
                item to s + if (r >= 0) (RECENT_MAX - r) * 40.0 else 0.0
            }
        }.sortedByDescending { it.second }.map { it.first }
    }

    /**
     * What the palette lists for this query, in groups. Empty: the commands
     * used lately, the newest conversations, then the usual actions. With
     * words: the group with the best match first. [sub]: a sub list (Pick a
     * model) is ranked whole, at most 80.
     */
    fun shown(items: List<Item>, q: String, recent: List<String>, sub: Boolean = false): List<Pair<Group, List<Item>>> {
        if (sub) {
            val list = rank(items, q.trim(), recent).take(80)
            return list.groupBy { it.group }.toList()
        }
        val (prefix, query) = parse(q)
        val pool = when (prefix) {
            '>' -> items.filter { it.group == Group.ACTIONS }
            '@' -> items.filter { it.group == Group.CHATS || it.group == Group.SESSIONS }
            '#' -> items.filter { it.group == Group.MEMORY }
            else -> items
        }
        val out: List<Item> = if (query.isEmpty()) {
            if (prefix != null) pool.take(40) else {
                val convo = { i: Item -> i.group == Group.CHATS || i.group == Group.SESSIONS }
                val used = recent.mapNotNull { k -> pool.firstOrNull { it.id == k && !convo(it) } }.take(5)
                val shownIds = used.map { it.id }.toSet()
                val latest = pool.filter { convo(it) && it.top }
                val actions = pool.filter { it.group == Group.ACTIONS && it.top && it.id !in shownIds }.take(6)
                (used + latest).map { it.copy(group = Group.RECENT) } + actions
            }
        } else {
            val base = rank(if (prefix == null) pool.filter { it.group != Group.MEMORY || query.length >= 2 } else pool, query, recent)
            val count = mutableMapOf<Group, Int>()
            base.filter { i ->
                val n = (count[i.group] ?: 0) + 1
                count[i.group] = n
                n <= (CAPS[i.group] ?: 12)
            }
        }
        val order = LinkedHashSet<Group>()
        if (query.isNotEmpty()) out.forEach { order.add(it.group) }
        Group.entries.forEach { order.add(it) }
        return order.mapNotNull { g -> out.filter { it.group == g }.takeIf { it.isNotEmpty() }?.let { g to it } }
    }

    /** The pages the palette opens: the app's page, its label, and the words people search for. */
    val PAGES: List<Triple<String, String, String>> = listOf(
        Triple("inbox", "Inbox", "approvals questions alerts"), Triple("today", "Today", "day plan"),
        Triple("chats", "Chats", "conversations list archived"), Triple("sessions", "Sessions", "code conversations list archived"),
        Triple("tasks", "Tasks", "board todo"), Triple("workflows", "Workflows", "run library"), Triple("agents", "Agents", "subagents"), Triple("extensions", "Extensions", "skills plugins commands marketplace mcp"),
        Triple("routines", "Routines", "schedule cron"), Triple("memory", "Memory", "facts import"),
        Triple("map", "Map", "running live"), Triple("canvas", "Canvas", "flows programs"), Triple("meetings", "Meetings", "notes transcript"),
        Triple("friends", "Friends", "other hubs share"), Triple("shares", "Shares", "friends sent received"),
        Triple("projects", "Shared projects", "friends project repository notes"),
        Triple("usage", "Usage", "cost tokens spend"), Triple("devices", "Devices", "computers pair"),
        Triple("settings", "Settings", "preferences"), Triple("providers", "Providers", "keys api plans logins"),
        Triple("subscriptions", "Subscriptions", "cliproxyapi plans"), Triple("remote", "Remote access", "phone away tunnel tailscale cloudflare"),
        Triple("reflect", "Reflect", "report nightly learnings"),
        Triple("review", "Security desk", "review security findings assets notes compare graph"),
        Triple("bugs", "Bug dashboard", "security reports status severity cwe"),
    )

    /** The hub owner's pages (web nav.ts OWNER_PAGES): a member's Search leaves them out, its Recent too. */
    val OWNER_PAGES = setOf("extensions", "friends", "shares", "projects", "remote")

    /** The pages this person may open; Meetings, and Security's Review and Bugs, only while they are on. */
    fun pages(owner: Boolean, meetings: Boolean, security: Boolean = true) =
        PAGES.filter { (owner || it.first !in OWNER_PAGES) && (meetings || it.first != "meetings") && (security || it.first !in setOf("review", "bugs")) }
}
