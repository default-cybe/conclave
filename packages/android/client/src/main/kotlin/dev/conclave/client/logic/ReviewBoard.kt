package dev.conclave.client.logic

import dev.conclave.client.model.ReviewRow
import dev.conclave.client.model.Session

/**
 * The Security desk across projects, pure (web features/review/hubRows.ts
 * and graphModel.ts): the hub's finding rows (GET /api/review/findings)
 * filtered by project (device and folder) and session, assets by the
 * location the findings record, two sessions of one project compared, and
 * the evidence map of projects, locations, findings and shared remediation.
 * Only what the rows record: nothing here scans, probes, guesses or draws
 * attack paths.
 */
object ReviewBoard {
    /** Pages read for one session (100 each); past it the session reads as partial. */
    const val SESSION_PAGES = 20
    val STATES = listOf("confirmed", "partial", "refuted")
    val TONE = mapOf("confirmed" to StateTone.OK, "partial" to StateTone.WARN, "refuted" to StateTone.FAULT)

    private val SPACES = Regex("[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")
    private fun one(s: String) = s.replace(SPACES, " ").trim()

    /** One row as the hub sent it, checked: no id or session, no row; texts bounded; an unknown state reads partial. */
    fun clean(r: ReviewRow): ReviewRow? {
        if (r.id.isEmpty() || r.sessionId.isEmpty()) return null
        return r.copy(
            id = r.id.take(200), sessionId = r.sessionId.take(200), sessionTitle = r.sessionTitle.take(500), device = r.device.take(200),
            cwd = r.cwd.take(2000), title = r.title.take(500), state = ReviewDesk.stateOf(r.state), location = r.location.take(2000),
            summary = r.summary.take(20_000), note = r.note.take(ReviewDesk.NOTE_MAX), fix = r.fix.take(ReviewDesk.NOTE_MAX),
            revision = r.revision.coerceAtLeast(0), status = r.status.takeIf { it == "fixed" || it == "dismissed" }, statusReason = r.statusReason?.take(2000),
            entry = r.entry?.take(2000), cwe = r.cwe?.take(20), severity = r.severity.takeIf { it in SecurityProjects.SEVERITIES },
        )
    }

    /** Rows into the held ones, latest first. A row never goes back to an older revision. */
    fun merge(old: List<ReviewRow>, page: List<ReviewRow>): List<ReviewRow> {
        val byId = LinkedHashMap<String, ReviewRow>()
        old.forEach { byId[it.id] = it }
        page.mapNotNull(::clean).forEach { r -> if ((byId[r.id]?.revision ?: -1) <= r.revision) byId[r.id] = r }
        return byId.values.sortedWith(compareByDescending<ReviewRow> { it.createdAt }.thenBy { it.id })
    }

    /** The rows this person may see: an incognito session's never, even if a hub sent them. */
    fun visible(rows: List<ReviewRow>, sessions: List<Session>): List<ReviewRow> {
        val hidden = sessions.filter { it.isIncognito }.mapTo(HashSet()) { it.id }
        return rows.filter { it.sessionId !in hidden }
    }

    // ------------------------------------------------------------ projects, sessions, filters

    /** A project is one folder on one device. */
    fun projectKey(device: String, cwd: String) = "$device\u0000$cwd"
    fun projectKey(r: ReviewRow) = projectKey(r.device, r.cwd)

    /** The folder's last part, or the path, or "No folder". */
    fun projectName(cwd: String): String = cwd.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifEmpty { cwd.ifEmpty { "No folder" } }

    data class ProjectInfo(val key: String, val device: String, val cwd: String, val name: String, val count: Int)

    /** Projects in the rows, most findings first. */
    fun projects(rows: List<ReviewRow>): List<ProjectInfo> =
        rows.groupBy(::projectKey).map { (k, rs) -> ProjectInfo(k, rs[0].device, rs[0].cwd, projectName(rs[0].cwd), rs.size) }
            .sortedWith(compareByDescending<ProjectInfo> { it.count }.thenBy { it.name })

    data class SessionInfo(val id: String, val title: String, val device: String, val cwd: String, val at: Long, val count: Int)

    /** Sessions in the rows, newest first, plus [extra] sessions with no rows loaded yet. */
    fun sessions(rows: List<ReviewRow>, extra: List<Session> = emptyList()): List<SessionInfo> {
        val m = LinkedHashMap<String, SessionInfo>()
        for (r in rows) {
            val s = m[r.sessionId] ?: SessionInfo(r.sessionId, r.sessionTitle, r.device, r.cwd, 0, 0)
            m[r.sessionId] = s.copy(at = maxOf(s.at, r.createdAt), count = s.count + 1)
        }
        for (s in extra) if (s.id !in m) m[s.id] = SessionInfo(s.id, s.title, s.device, s.cwd, s.createdAt, 0)
        return m.values.sortedByDescending { it.at }
    }

    data class Filter(val project: String = ReviewDesk.ALL, val session: String = ReviewDesk.ALL, val state: String = ReviewDesk.ALL, val query: String = "")

    /** The rows one filter shows; every word must appear in the title, place, summary, notes, fix or session title. */
    fun pick(rows: List<ReviewRow>, f: Filter): List<ReviewRow> {
        val words = f.query.trim().lowercase().split(SPACES).filter { it.isNotEmpty() }
        return rows.filter { r ->
            (f.project == ReviewDesk.ALL || projectKey(r) == f.project) &&
                (f.session == ReviewDesk.ALL || r.sessionId == f.session) &&
                (f.state == ReviewDesk.ALL || r.state == f.state) &&
                (words.isEmpty() || listOf(r.title, r.location, r.summary, r.note, r.fix, r.sessionTitle).joinToString("\n").lowercase().let { t -> words.all { it in t } })
        }
    }

    fun countStates(rows: List<ReviewRow>): Map<String, Int> = STATES.associateWith { s -> rows.count { it.state == s } }

    /** "2 confirmed, 1 partial": states with none left out. */
    fun stateWords(rows: List<ReviewRow>): String = countStates(rows).filter { it.value > 0 }.entries.joinToString(", ") { "${it.value} ${it.key}" }

    fun newest(rows: List<ReviewRow>) = rows.sortedByDescending { it.createdAt }

    // ------------------------------------------------------------ assets

    private val URL = Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE)
    private val ANCHOR = Regex("#L\\d+(?:-L?\\d+)?$", RegexOption.IGNORE_CASE)
    private val LINE = Regex(":\\d+(?::\\d+)?(?:-\\d+)?$")

    /** The resource a recorded location names: a file without line and column, a URL without its fragment, a route as written. Empty: unknown. */
    fun resourceOf(location: String): String {
        val l = one(location)
        if (l.isEmpty()) return ""
        if (URL.containsMatchIn(l)) return l.substringBefore('#')
        return l.replace(ANCHOR, "").replace(LINE, "")
    }

    data class Asset(val key: String, val resource: String, val rows: List<ReviewRow>, val counts: Map<String, Int>, val sessions: Int)

    /** One project's assets and, apart, the rows with no recorded location (never merged into an asset). */
    data class AssetGroup(val project: ProjectInfo, val assets: List<Asset>, val unknown: List<ReviewRow>)

    /** Rows by project, then by the resource their location names. Built from the rows only: nothing is discovered. */
    fun assetGroups(rows: List<ReviewRow>): List<AssetGroup> = projects(rows).map { p ->
        val mine = rows.filter { projectKey(it) == p.key }
        val (placed, unknown) = mine.partition { resourceOf(it.location).isNotEmpty() }
        val assets = placed.groupBy { resourceOf(it.location) }
            .map { (res, list) -> Asset("${p.key}\u0000$res", res, newest(list), countStates(list), list.map { it.sessionId }.toSet().size) }
            .sortedWith(compareByDescending<Asset> { it.counts["confirmed"] ?: 0 }.thenByDescending { it.rows.size }.thenBy { it.resource })
        AssetGroup(p, assets, newest(unknown))
    }

    // ------------------------------------------------------------ compare two sessions of one project

    /** Rows match on the title (case and spacing aside) and the exact recorded location (spacing aside). */
    fun matchKey(r: ReviewRow) = "${one(r.title).lowercase()}\u0000${one(r.location)}"

    /** One match; more than one row on a side: recorded more than once there. Newest first. */
    data class Match(val key: String, val title: String, val location: String, val a: List<ReviewRow>, val b: List<ReviewRow>) {
        val from: String? get() = a.firstOrNull()?.state
        val to: String? get() = b.firstOrNull()?.state
        val moved: Boolean get() = from != null && to != null && from != to
        val duplicates: Boolean get() = a.size > 1 || b.size > 1
    }

    /** [notSeen]: in the earlier session only, which is not fixed. [partial]: a side was not read whole, so new and not seen may be wrong. */
    data class Comparison(val both: List<Match>, val added: List<Match>, val notSeen: List<Match>, val partial: Boolean)

    fun sameProject(a: SessionInfo, b: SessionInfo) = a.device == b.device && a.cwd == b.cwd

    fun compare(a: List<ReviewRow>, b: List<ReviewRow>, completeA: Boolean, completeB: Boolean): Comparison {
        val m = LinkedHashMap<String, Pair<MutableList<ReviewRow>, MutableList<ReviewRow>>>()
        val first = HashMap<String, ReviewRow>()
        for (r in a) m.getOrPut(matchKey(r)) { first[matchKey(r)] = r; mutableListOf<ReviewRow>() to mutableListOf() }.first += r
        for (r in b) m.getOrPut(matchKey(r)) { first[matchKey(r)] = r; mutableListOf<ReviewRow>() to mutableListOf() }.second += r
        val all = m.map { (k, v) -> Match(k, first.getValue(k).title, first.getValue(k).location, newest(v.first), newest(v.second)) }
        fun sort(l: List<Match>) = l.sortedBy { it.title.lowercase() }
        return Comparison(
            both = sort(all.filter { it.a.isNotEmpty() && it.b.isNotEmpty() }),
            added = sort(all.filter { it.a.isEmpty() }),
            notSeen = sort(all.filter { it.b.isEmpty() }),
            partial = !completeA || !completeB,
        )
    }

    // ------------------------------------------------------------ the evidence map (graphModel.ts)

    enum class Kind(val word: String, val column: Int) { PROJECT("Project", 0), ASSET("Location", 1), FINDING("Finding", 2), FIX("Remediation", 3) }

    /** [x], [y] in map units; [rows] the findings it stands for, newest first; a collapsed project counts its findings, not draws them. */
    data class Node(val id: String, val kind: Kind, val label: String, val sub: String, val rows: List<ReviewRow>, val project: String, val x: Float, val y: Float, val collapsed: Boolean = false)

    data class Edge(val from: String, val to: String)

    data class Graph(val nodes: List<Node>, val edges: List<Edge>, val width: Float, val height: Float, val drawn: Int, val omitted: Int) {
        /** A node and the nodes one wire away: what a pick lights up. */
        fun neighbours(id: String?): Set<String> {
            if (id == null) return emptySet()
            return edges.flatMapTo(hashSetOf(id)) { e -> listOfNotNull(e.to.takeIf { e.from == id }, e.from.takeIf { e.to == id }) }
        }
    }

    const val NODE_W = 232f
    const val NODE_H = 56f
    private const val ROW = NODE_H + 12
    private const val GROUP_GAP = 28f
    private const val COL = NODE_W + 64
    /** Most finding nodes drawn at once; the list has the rest. */
    const val DRAW_LIMIT = 150
    /** Over this many rows, projects open collapsed. */
    const val COLLAPSE_AT = 60

    // bidi overrides and isolates can reorder what a label seems to say; C0/C1 controls draw as junk
    private val UNSAFE = Regex("[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]")

    /** Untrusted text as one plain line: no controls or direction overrides, bounded. */
    fun label(v: String?, max: Int = 500): String {
        val s = one((v ?: "").replace(UNSAFE, ""))
        return if (s.length > max) s.take(max - 1) + "…" else s
    }

    /** The filter of the map: one state (or all) and words in the title, location, summary, note, fix, project or session. */
    fun filterGraphRows(rows: List<ReviewRow>, state: String, query: String): List<ReviewRow> {
        val q = query.trim().lowercase()
        return rows.filter { r ->
            (state == ReviewDesk.ALL || r.state == state) &&
                (q.isEmpty() || listOf(r.title, r.location, r.summary, r.note, r.fix, r.cwd, r.device, r.sessionTitle).any { it.lowercase().contains(q) })
        }
    }

    // node ids from tuples, so no text can collide with a separator or another kind
    private fun nid(kind: Kind, vararg parts: String) = "${kind.name}:" + parts.joinToString("\u0000", "[", "]") { it.replace("\u0000", "") }

    data class ProjectRef(val id: String, val label: String, val sub: String)

    /** The project a row was recorded in: device and folder exactly. Without both, the row's own session stands alone. */
    fun projectRef(r: ReviewRow): ProjectRef {
        val device = label(r.device, 200)
        val cwd = label(r.cwd, 300)
        if (device.isNotEmpty() && cwd.isNotEmpty()) return ProjectRef(nid(Kind.PROJECT, device, cwd), cwd.split('/').lastOrNull { it.isNotEmpty() } ?: cwd, "$device, $cwd")
        return ProjectRef(nid(Kind.PROJECT, "", "", label(r.sessionId, 200)), label(r.sessionTitle, 120).ifEmpty { "Untitled session" }, if (device.isNotEmpty()) "$device, no folder recorded" else "No device or folder recorded")
    }

    class Place(val id: String, val label: String, val items: MutableList<Pair<String, ReviewRow>> = mutableListOf())
    class ProjectRows(val ref: ProjectRef, val places: LinkedHashMap<String, Place> = LinkedHashMap())

    /** Each project's rows, in order of its newest row; inside, locations in order of their newest row. */
    fun groupRows(rows: List<ReviewRow>): List<ProjectRows> {
        val seen = HashMap<String, Int>()
        val ids = rows.map { r ->
            val base = nid(Kind.FINDING, label(r.sessionId, 200), label(r.id, 200))
            val n = seen[base] ?: 0
            seen[base] = n + 1
            if (n > 0) "$base#$n" else base
        }
        val projects = LinkedHashMap<String, ProjectRows>()
        rows.indices.sortedByDescending { rows[it].createdAt }.forEach { i ->
            val r = rows[i]
            val p = projectRef(r)
            val proj = projects.getOrPut(p.id) { ProjectRows(p) }
            val loc = label(r.location, 300)
            // no location recorded: the finding hangs off its project, never off a shared "unknown"
            val key = if (loc.isNotEmpty()) nid(Kind.ASSET, p.id, loc) else "${p.id}|none"
            proj.places.getOrPut(key) { Place(key, loc) }.items += ids[i] to r
        }
        return projects.values.toList()
    }

    /** Fix text more than one row records word for word (spacing aside). One row's fix shows on its finding, not as a node. */
    fun sharedFixes(rows: List<ReviewRow>): Map<String, List<ReviewRow>> =
        rows.mapNotNull { r -> label(r.fix).takeIf { it.isNotEmpty() }?.let { it to r } }.groupBy({ it.first }, { it.second }).filterValues { it.size >= 2 }

    /**
     * The map: projects in column 1, recorded locations in 2, findings in 3,
     * shared remediation in 4. Findings stack in order; a location and a
     * project sit at the middle of their findings, a fix as near the middle
     * of its findings as the fixes above it allow. Rows past [limit] are counted.
     */
    fun buildGraph(rows: List<ReviewRow>, collapsed: Set<String>, limit: Int = DRAW_LIMIT): Graph {
        val nodes = mutableListOf<Node>()
        val edges = mutableListOf<Edge>()
        val shared = sharedFixes(rows)
        val fixOf = HashMap<ReviewRow, String>()
        shared.forEach { (text, rs) -> rs.forEach { fixOf[it] = text } }
        val fixLinks = LinkedHashMap<String, Pair<MutableList<Float>, MutableList<String>>>()
        var y = 0f
        var drawn = 0
        var omitted = 0
        for (p in groupRows(rows)) {
            val all = p.places.values.flatMap { pl -> pl.items.map { it.second } }
            val top = y
            val at = nodes.size
            nodes += Node(p.ref.id, Kind.PROJECT, p.ref.label, p.ref.sub, all, p.ref.id, 0f, 0f)
            if (p.ref.id in collapsed) {
                nodes[at] = nodes[at].copy(collapsed = true, y = y)
                y += ROW + GROUP_GAP
                continue
            }
            for (pl in p.places.values) {
                val items = pl.items.take(maxOf(0, limit - drawn))
                omitted += pl.items.size - items.size
                if (items.isEmpty()) continue
                val aTop = y
                val parent = if (pl.label.isNotEmpty()) pl.id else p.ref.id
                for ((id, row) in items) {
                    nodes += Node(id, Kind.FINDING, label(row.title, 200).ifEmpty { "Untitled finding" }, "${row.state}, ${label(row.location, 120).ifEmpty { "no location recorded" }}", listOf(row), p.ref.id, COL * Kind.FINDING.column, y)
                    edges += Edge(parent, id)
                    fixOf[row]?.let { fix -> fixLinks.getOrPut(fix) { mutableListOf<Float>() to mutableListOf() }.let { it.first += y; it.second += id } }
                    y += ROW
                    drawn++
                }
                if (pl.label.isNotEmpty()) {
                    val n = pl.items.size
                    nodes += Node(pl.id, Kind.ASSET, pl.label, "$n ${if (n == 1) "finding" else "findings"} recorded here", pl.items.map { it.second }, p.ref.id, COL * Kind.ASSET.column, (aTop + y - ROW) / 2)
                    edges += Edge(p.ref.id, pl.id)
                }
            }
            nodes[at] = nodes[at].copy(y = if (y > top) (top + y - ROW) / 2 else top)
            if (y == top) y += ROW
            y += GROUP_GAP
        }
        // fixes: wanted at the middle of their findings, pushed down past the one above
        var floor = Float.NEGATIVE_INFINITY
        fixLinks.entries.map { (text, l) -> Triple(text, l, l.first.average().toFloat()) }.sortedBy { it.third }.forEach { (text, l, want) ->
            val fy = maxOf(want, floor)
            floor = fy + ROW
            val id = nid(Kind.FIX, text)
            // its rows are every finding that records it, drawn or folded away
            val rs = shared.getValue(text)
            nodes += Node(id, Kind.FIX, text, "Recorded on ${rs.size} findings", newest(rs), "", COL * Kind.FIX.column, fy)
            l.second.forEach { edges += Edge(it, id) }
        }
        val maxY = nodes.maxOfOrNull { it.y + NODE_H } ?: 0f
        val cols = maxOf(1, nodes.maxOfOrNull { it.kind.column + 1 } ?: 1)
        return Graph(nodes, edges, COL * (cols - 1) + NODE_W, maxOf(0f, maxY), drawn, omitted)
    }
}
