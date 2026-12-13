package dev.conclave.client.logic

/**
 * The composer's quiet row on a narrow screen: the left side (permission
 * mode, Code's folder and device) and the right side (limits, model,
 * Options, ring) share one line when both fit at their natural widths,
 * else the left side gets a line of its own above the right side, so the
 * folder and device are never squeezed out of view.
 */
object QuietRowFit {
    /** 1 when [left] and [right] fit side by side in [width], else 2. An empty left side never takes a line. */
    fun lines(left: Int, right: Int, width: Int): Int = if (left <= 0 || left + right <= width) 1 else 2
}
