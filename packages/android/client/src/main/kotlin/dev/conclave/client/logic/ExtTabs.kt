package dev.conclave.client.logic

import dev.conclave.client.InventoryItem
import dev.conclave.client.ToolDetail
import dev.conclave.client.model.McpStatus

/**
 * Pure helpers behind the Android Extensions part 2 tabs (#512): Tools,
 * Sources and MCP servers. Kept here so they test on the JVM.
 */
object ExtTabs {
    /** Built-in tool groups in the web's fixed order (web Tools.tsx). */
    val GROUP_ORDER = listOf("file", "shell", "web", "agents", "memory", "browser", "other")

    /** The tools grouped: built-in groups in a fixed order, then one group per MCP server, sorted. */
    fun toolGroups(list: List<ToolDetail>): List<Pair<String, List<ToolDetail>>> {
        val m = list.groupBy { it.group }
        val mcp = m.keys.filter { it !in GROUP_ORDER }.sorted()
        return (GROUP_ORDER.filter { it in m } + mcp).map { it to m.getValue(it) }
    }

    /** Which agents can use a tool, in words; with one agent picked, just that agent. */
    fun agentsWord(t: ToolDetail, single: String?): String {
        t.agents.firstOrNull { it.name == single }?.let { return "${it.name} ${if (it.visible) "can use" else "cannot"}" }
        val yes = t.agents.count { it.visible }
        if (yes == 0) return "no agents"
        if (yes == t.agents.size) return "all agents"
        return "$yes of ${t.agents.size} agents"
    }

    /** The first sentence of a description, whitespace folded, cut to max with an ellipsis. */
    fun firstSentence(text: String?, max: Int = 140): String {
        val one = text.orEmpty().replace(Regex("\\s+"), " ").trim()
        val s = Regex("^(.+?[.!?])(\\s|$)").find(one)?.groupValues?.get(1) ?: one
        return if (s.length > max) s.take(max - 1).trimEnd() + "…" else s
    }

    data class Conflict(val kind: String, val name: String, val winner: InventoryItem?, val shadowed: List<InventoryItem>)

    /** Names defined more than once, with the copy in use and the shadowed ones (web Sources.tsx Conflicts). */
    fun conflicts(items: List<InventoryItem>): List<Conflict> =
        items.groupBy { it.kind to it.name }.values.filter { it.size > 1 }
            .map { v -> Conflict(v[0].kind, v[0].name, v.firstOrNull { it.active }, v.filter { !it.active }) }
            .sortedWith(compareBy({ it.kind }, { it.name }))

    /** Written files grouped by folder, skills by their skills/ folder, marker files left out (web Sources.tsx SyncResult). */
    fun syncGroups(written: List<String>, short: (String) -> String): List<Pair<String, List<String>>> {
        val m = LinkedHashMap<String, MutableList<String>>()
        for (f in written.filterNot { it.endsWith(".conclave-managed") }) {
            val s = short(f)
            val parts = s.split('/')
            val skill = parts.indexOf("skills")
            val dir = if (skill >= 0) parts.take(skill + 1).joinToString("/") else parts.dropLast(1).joinToString("/")
            m.getOrPut(dir) { mutableListOf() } += s.substring(dir.length + 1)
        }
        return m.map { it.key to it.value }
    }

    /** Preview and Sync both wait while either runs ([busy] is "preview" or "sync"), so a write is never sent twice. */
    fun canSync(busy: String?, offline: Boolean) = busy == null && !offline

    /** An MCP server's state in a word (web mcp/StatusWord.tsx). */
    fun mcpWord(st: McpStatus): Pair<String, StateTone> = when {
        st.status == "connecting" -> "Connecting" to StateTone.SIGNAL
        st.status != "disabled" && st.auth == "needs-auth" -> "not connected" to StateTone.DIM
        st.status == "failed" -> "failed" to StateTone.FAULT
        st.status == "disabled" -> "off" to StateTone.DIM
        else -> "connected" to StateTone.OK
    }
}
