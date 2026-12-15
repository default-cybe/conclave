package dev.conclave.client.logic

import java.util.Locale

enum class DiagramKind { MERMAID, SVG }

/*
 * Diagrams in chat replies (the web's overlay/StreamText.tsx enhanceCode): a
 * closed ```mermaid fence draws as a diagram, a ```svg fence (or ```xml whose
 * first element is <svg>) as a picture. Both show only as an image: a
 * base64 data: <img> in the locked-down WebView (FileCards.svgDocument).
 */
object Diagrams {

    /** Leading XML declaration, doctype, comments and space before the first element. */
    private val PROLOG = Regex("""^(\s|<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*""", RegexOption.IGNORE_CASE)
    private val SVG_START = Regex("""^<svg[\s>/]""", RegexOption.IGNORE_CASE)
    private val VIEW_BOX = Regex("""viewBox\s*=\s*["']\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*["']""")
    private val SVG_TAG = Regex("""<svg\b[^>]*>""", RegexOption.IGNORE_CASE)
    // script, HTML, event handlers and anything that points outside the picture: the viewer's Save and Share pass the bytes on
    private val UNSAFE = Regex("""<\s*(script|foreignObject)\b|(href|src)\s*=\s*["']\s*(?!#)|url\(\s*["']?\s*(?!#)|@import""", RegexOption.IGNORE_CASE)
    // an on...= attribute, looked for inside each tag only: label text such as "only = 3" is no handler
    private val TAG = Regex("""<[^<>]*>""")
    private val HANDLER = Regex("""\son[a-z]+\s*=""", RegexOption.IGNORE_CASE)

    /** What a fence draws as, or null for code. Null while the fence is still open: a streaming reply shows code until it closes. */
    fun kind(lang: String?, code: String, closed: Boolean): DiagramKind? {
        if (!closed || code.isBlank()) return null
        return when (lang?.trim()?.lowercase(Locale.ROOT)) {
            "mermaid" -> DiagramKind.MERMAID
            // as big as an SVG file card draws inline (FileCards.SVG_MAX)
            // the size first: the prolog regex runs on every recomposition
            "svg", "xml" -> DiagramKind.SVG.takeIf { code.length <= FileCards.SVG_MAX && startsWithSvg(code) }
            else -> null
        }
    }

    /** The first element is <svg>, after any XML declaration, doctype and comments. */
    fun startsWithSvg(code: String): Boolean {
        val lead = PROLOG.find(code)?.range?.last?.plus(1) ?: 0
        return SVG_START.containsMatchIn(code.substring(lead))
    }

    /** No script, HTML, handler or outside reference: mermaid's output (a check behind its strict mode) and an ```svg fence alike. */
    fun safe(svg: String): Boolean = startsWithSvg(svg) && !UNSAFE.containsMatchIn(svg) && TAG.findAll(svg).none { HANDLER.containsMatchIn(it.value) }

    /** Width over height from the root's viewBox, else its width and height; null when neither says. */
    fun aspect(svg: String): Float? {
        val tag = SVG_TAG.find(svg)?.value ?: return null
        VIEW_BOX.find(tag)?.let { m ->
            val w = m.groupValues[1].toFloatOrNull()
            val h = m.groupValues[2].toFloatOrNull()
            if (w != null && h != null) ratio(w, h)?.let { return it }
        }
        fun attr(name: String) = Regex("""\s$name\s*=\s*["']\s*([\d.]+)\s*(px)?\s*["']""").find(tag)?.groupValues?.get(1)?.toFloatOrNull()
        val w = attr("width") ?: return null
        val h = attr("height") ?: return null
        return ratio(w, h)
    }

    // a huge number parses as Infinity and Infinity / Infinity is NaN, which Compose's aspectRatio rejects
    private fun ratio(w: Float, h: Float): Float? = (w / h).takeIf { w.isFinite() && h.isFinite() && w > 0f && h > 0f && it.isFinite() && it > 0f }

    /** An SVG as an image needs the SVG namespace; a model often leaves it out. */
    fun imageSvg(svg: String): String {
        val tag = SVG_TAG.find(svg) ?: return svg
        if (tag.value.contains("xmlns=") || tag.value.contains("xmlns =")) return svg
        val at = tag.range.first + 4
        return svg.substring(0, at) + " xmlns=\"http://www.w3.org/2000/svg\"" + svg.substring(at)
    }
}
