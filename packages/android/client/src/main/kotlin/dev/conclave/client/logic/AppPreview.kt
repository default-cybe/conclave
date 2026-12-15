package dev.conclave.client.logic

import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.PreviewLog
import dev.conclave.client.model.PreviewPick
import kotlin.math.roundToInt

/*
 * A Code session's Preview (web features/preview/PreviewPane.tsx, iPad
 * AppPreview.swift): its widths, help line, console colors, where a pick tap
 * lands on the page, and the message a pick becomes.
 */
object AppPreview {
    /** The widths the hub's tab takes; a phone starts at 390. */
    val widths = listOf(390, 768, 1440)

    /** The hub is asked for the state every 4 s. */
    const val STATE_MS = 4_000L

    fun help(picking: Boolean, held: Boolean, url: String?): String = when {
        picking -> "Tap an element to pick it."
        held -> "You have the page: taps and swipes go to it. Give back when you are done."
        else -> "Live from ${url ?: "the dev server"}. The page reaches only its own dev server."
    }

    /** Red in the console: a page error, an error log, a failed request or a 5xx. */
    fun isFault(e: PreviewLog): Boolean = e.kind == "pageerror" || e.level == "error" || e.kind == "requestfailed" || (e.status ?: 0) >= 500

    /** The address after the text, except for a console line. */
    fun shownUrl(e: PreviewLog): String? = if (e.kind == "console") null else e.url

    /** A tap at x, y in a box of w by h, in the page's pixels. */
    fun pagePoint(x: Double, y: Double, w: Double, h: Double, frame: BrowserFrame): Pair<Int, Int> =
        (x / maxOf(w, 1.0) * frame.width).roundToInt() to (y / maxOf(h, 1.0) * frame.height).roundToInt()

    /** The source file and line when the dev build tells, else the selector. */
    fun place(p: PreviewPick): String = p.pick.source?.ifBlank { null } ?: p.pick.selector

    /**
     * The message a pick becomes (web lineComments.ts formatComments for one pick): the note, then
     * the hub's text as it came, already inside <untrusted_web_content>. Null when nothing was written.
     */
    fun message(p: PreviewPick, note: String): String? {
        val t = note.trim()
        if (t.isEmpty()) return null
        return "A comment on the Preview:\n\n$t\n${p.text}"
    }
}
