package dev.conclave.client.logic

import dev.conclave.client.model.LayoutPos
import dev.conclave.client.model.WorkflowGraph
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * Where each node of the free canvas sits, as the web's graph/layout.ts:
 * statement order left to right in phase bands, a node one column right of
 * the nodes that feed it; [vertical] is the phone's one column. Positions the
 * owner dragged (the layout side file) go over the wide layout, kept inside
 * their own band. Units are the web's canvas pixels (dp on the phone).
 */
object CanvasLayout {
    const val NODE_W = 248.0
    const val NODE_H = 92.0
    private const val ROW_GAP = 20.0
    private const val COL_GAP = 112.0
    private const val V_GAP = 36.0
    private const val BAND_GAP = 56.0
    private const val BAND_HEAD = 40.0
    private const val BAND_PAD = 16.0
    private const val ROWS = 5

    data class Band(val title: String, val x: Double, val y: Double, val w: Double, val h: Double)

    data class Layout(val pos: Map<String, LayoutPos>, val bands: List<Band>) {
        /** The box around everything, for fitting the view. */
        val bounds: Band
            get() {
                val boxes = bands.map { Triple(it.x, it.x + it.w, it.y + it.h) } + pos.values.map { Triple(it.x, it.x + NODE_W, it.y + NODE_H) }
                val left = min(0.0, boxes.minOfOrNull { it.first } ?: 0.0)
                return Band("", left, 0.0, (boxes.maxOfOrNull { it.second } ?: 0.0) - left, boxes.maxOfOrNull { it.third } ?: 0.0)
            }
    }

    private class Run(val title: String, val ids: MutableList<String>)

    private fun phaseRuns(g: WorkflowGraph): List<Run> {
        val runs = ArrayList<Run>()
        for (n in g.nodes) {
            val title = n.phase ?: "Start"
            val last = runs.lastOrNull()
            if (last != null && last.title == title) last.ids += n.id else runs += Run(title, mutableListOf(n.id))
        }
        return runs
    }

    // one phase (or none) draws no band: the blocks sit on the bare grid
    private fun bare(l: Layout, runs: Int) = if (runs > 1) l else Layout(l.pos, emptyList())

    private fun framed(g: WorkflowGraph, vertical: Boolean): Layout {
        val pos = LinkedHashMap<String, LayoutPos>()
        val bands = ArrayList<Band>()
        val runs = phaseRuns(g)
        if (vertical) {
            var y = 0.0
            for (r in runs) {
                r.ids.forEachIndexed { i, id -> pos[id] = LayoutPos(BAND_PAD, y + BAND_HEAD + i * (NODE_H + V_GAP)) }
                val h = BAND_HEAD + r.ids.size * NODE_H + (r.ids.size - 1) * V_GAP + BAND_PAD
                bands += Band(r.title, 0.0, y, NODE_W + BAND_PAD * 2, h)
                y += h + ROW_GAP
            }
            return Layout(pos, bands)
        }
        val into = HashMap<String, MutableList<String>>()
        for (e in g.edges) into.getOrPut(e.to) { ArrayList() } += e.from
        var x = 0.0
        for (r in runs) {
            val here = r.ids.toSet()
            val depth = HashMap<String, Int>()
            // statement order: a node's sources inside the band come before it
            for (id in r.ids) depth[id] = (into[id].orEmpty().filter { it in here }.maxOfOrNull { depth[it] ?: -1 } ?: -1).coerceAtLeast(-1) + 1
            val cols = ArrayList<MutableList<String>>()
            for (id in r.ids) {
                val d = depth.getValue(id)
                while (cols.size <= d) cols += ArrayList<String>()
                cols[d] += id
            }
            // a column of many independent nodes wraps after ROWS
            val placed = cols.filter { it.isNotEmpty() }.flatMap { c -> (0 until ceil(c.size / ROWS.toDouble()).toInt()).map { k -> c.subList(k * ROWS, min((k + 1) * ROWS, c.size)) } }
            placed.forEachIndexed { ci, c -> c.forEachIndexed { ri, id -> pos[id] = LayoutPos(x + BAND_PAD + ci * (NODE_W + COL_GAP), BAND_HEAD + ri * (NODE_H + ROW_GAP)) } }
            val rows = placed.maxOf { it.size }
            val w = BAND_PAD * 2 + placed.size * NODE_W + (placed.size - 1) * COL_GAP
            bands += Band(r.title, x, 0.0, w, BAND_HEAD + rows * NODE_H + (rows - 1) * ROW_GAP + BAND_PAD)
            x += w + BAND_GAP
        }
        return Layout(pos, bands)
    }

    private fun overlaps(a: LayoutPos, b: LayoutPos) = abs(a.x - b.x) < NODE_W + 8 && abs(a.y - b.y) < NODE_H + 8

    /** The auto layout with the dragged positions put over it (wide only: the phone keeps its column). */
    fun placed(g: WorkflowGraph, vertical: Boolean, saved: Map<String, LayoutPos>?): Layout {
        val runs = phaseRuns(g)
        val auto = framed(g, vertical)
        if (vertical || saved == null || g.nodes.none { saved.containsKey(it.id) }) return bare(auto, runs.size)
        val pos = LinkedHashMap(auto.pos)
        val bands = auto.bands.mapIndexed { i, b ->
            val ids = runs[i].ids
            val fixed = ids.filter { !saved.containsKey(it) }.map { pos.getValue(it) }.toMutableList()
            for (id in ids) {
                val s = saved[id] ?: continue
                val next = auto.bands.getOrNull(i + 1)
                val maxX = max(b.x + b.w - BAND_PAD - NODE_W, if (next != null) next.x - BAND_GAP / 2 - BAND_PAD - NODE_W else Double.POSITIVE_INFINITY)
                // no frame to keep it in: a lone phase's block stays where it was dropped
                var p = if (runs.size > 1) LayoutPos(min(max(s.x, b.x + BAND_PAD), maxX), max(s.y, BAND_HEAD)) else s
                while (fixed.any { overlaps(p, it) }) p = p.copy(y = fixed.filter { overlaps(p, it) }.maxOf { it.y } + NODE_H + ROW_GAP)
                fixed += p
                pos[id] = p
            }
            val bottom = ids.maxOf { pos.getValue(it).y } + NODE_H + BAND_PAD
            val right = ids.maxOf { pos.getValue(it).x } + NODE_W + BAND_PAD
            b.copy(w = max(b.w, right - b.x), h = max(b.h, bottom))
        }
        return bare(Layout(pos, bands), runs.size)
    }

    /** A dropped node snaps to an 8-unit grid, as the web's snap. */
    fun snap(p: LayoutPos): LayoutPos = LayoutPos(Math.round(p.x / 8.0) * 8.0, Math.round(p.y / 8.0) * 8.0)
}
