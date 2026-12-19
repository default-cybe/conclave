package dev.conclave.client.logic

import java.util.Locale

enum class PreviewLang { HTML, SVG, MARKDOWN }

/** What a link the page navigates to does: nothing, open in the browser, or open only after the owner confirms the address. */
enum class LinkOut { NONE, OPEN, CONFIRM }

/*
 * Previews of html, svg and markdown (web next/panel/render.ts and
 * conversation/ChatMarkdown.tsx previewLang, iOS CodePreview.swift): which
 * reply blocks and files get one, and the page an html or svg preview shows.
 * The page starts with a CSP that blocks the network; "Allow scripts" adds
 * inline scripts only. The app's WebView (PreviewSheet.kt) adds the rest:
 * no files, no bridge, no navigation away.
 */
object CodePreview {

    /** The policy every rendered page starts with: no network, no forms, no base (render.ts CSP). */
    const val CSP = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"

    /** Past this many characters a preview shows its source only (render.ts RENDER_MAX). */
    const val RENDER_MAX = 2 * 1024 * 1024

    /** A markdown block this many lines long is a document of its own and gets a Preview (render.ts MD_PREVIEW_LINES). */
    const val MD_LINES = 12

    /** What a closed fence previews as, or null: html, svg (or xml whose first element is <svg>), or a long markdown block. */
    fun block(lang: String?, code: String, closed: Boolean): PreviewLang? {
        if (!closed || code.isBlank()) return null
        return when (lang?.trim()?.lowercase(Locale.ROOT)) {
            "html", "htm" -> PreviewLang.HTML
            "svg", "xml" -> PreviewLang.SVG.takeIf { Diagrams.startsWithSvg(code) }
            "md", "markdown" -> PreviewLang.MARKDOWN.takeIf { code.lines().size >= MD_LINES }
            else -> null
        }
    }

    /** A file that opens rendered, by its type or extension (render.ts artifactLang). */
    fun file(name: String, mediaType: String = ""): PreviewLang? {
        val t = mediaType.substringBefore(';').trim().lowercase(Locale.ROOT)
        val ext = name.substringAfterLast('/').substringAfterLast('.', "").lowercase(Locale.ROOT)
        return when {
            t == "text/html" || ext == "html" || ext == "htm" -> PreviewLang.HTML
            t == "image/svg+xml" || ext == "svg" -> PreviewLang.SVG
            t == "text/markdown" || t == "text/x-markdown" || ext == "md" || ext == "markdown" -> PreviewLang.MARKDOWN
            else -> null
        }
    }

    private val ENTITY = Regex("""&#(x?)([0-9a-f]+);?""", RegexOption.IGNORE_CASE)
    private val DOCTYPE = Regex("""^<!doctype[^>]*>""", RegexOption.IGNORE_CASE)

    private fun isRefresh(tag: String): Boolean = tag.replace(ENTITY) { m ->
        m.groupValues[2].toIntOrNull(if (m.groupValues[1].isEmpty()) 10 else 16)?.takeIf { it in 0..0x10FFFF }?.let { String(Character.toChars(it)) } ?: ""
    }.contains("refresh", ignoreCase = true)

    /**
     * The page an html or svg preview shows (render.ts previewDocument). The
     * CSP meta comes first, before any of the page's markup; a page's own
     * doctype stays in front of it. Scripts off: the policy allows none.
     */
    fun document(code: String, lang: PreviewLang, scripts: Boolean): String {
        val csp = if (scripts) "$CSP; script-src 'unsafe-inline'" else CSP
        val meta = "<meta http-equiv=\"Content-Security-Policy\" content=\"$csp\"><meta charset=\"utf-8\">" +
            "<meta name=\"referrer\" content=\"no-referrer\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        // CSP does not stop a page navigating itself: a meta refresh would load another page with no tap
        val body = dropRefresh(code)
        if (lang == PreviewLang.SVG) {
            return "<!doctype html><html><head>$meta<style>html,body{margin:0;height:100%;background:#fff}" +
                "body{display:grid;place-items:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%;height:auto}</style></head><body>$body</body></html>"
        }
        val c = body.removePrefix("\uFEFF").trim()
        // the page's own doctype stays first (its rendering mode); comments before it go
        val at = afterComments(c)
        val doctype = DOCTYPE.find(c.substring(at))
        if (doctype != null) return doctype.value + meta + c.substring(at + doctype.value.length)
        return "<!doctype html>$meta$c"
    }

    /**
     * A navigation the page asks for never happens in the preview; a link the
     * owner tapped to a web address opens in the browser. Anything else (a
     * script's own redirect, javascript:, file:, intent:, the hub) goes nowhere.
     */
    fun linkOut(url: String?, tapped: Boolean): Boolean {
        if (!tapped || url == null) return false
        val scheme = url.substringBefore(':', "").lowercase(Locale.ROOT)
        return (scheme == "https" || scheme == "http") && url.startsWith("$scheme://", ignoreCase = true)
    }

    /**
     * With scripts on, a tap is no proof the owner chose the address: a
     * button's handler can navigate anywhere during it. Such a link opens
     * only after the owner sees the address and confirms.
     */
    fun linkAction(url: String?, tapped: Boolean, scripts: Boolean): LinkOut = when {
        !linkOut(url, tapped) -> LinkOut.NONE
        scripts -> LinkOut.CONFIRM
        else -> LinkOut.OPEN
    }

    /**
     * A file's bytes as preview text: at most RENDER_MAX + 1 bytes decoded,
     * and whether the file was cut (counted in bytes, so a multibyte file
     * past the limit never renders as a page missing its end).
     */
    fun decode(bytes: ByteArray): Pair<String, Boolean> {
        val partial = bytes.size > RENDER_MAX
        return (if (partial) bytes.copyOf(RENDER_MAX) else bytes).decodeToString() to partial
    }

    /**
     * The page without any meta that names refresh: the value may be quoted,
     * entity-encoded (&#114;efresh) or both. One pass, no regex: a quoted
     * value may hold a ">", and many unclosed tags stay linear.
     */
    private fun dropRefresh(code: String): String {
        val out = StringBuilder(code.length)
        var from = 0
        while (true) {
            val start = code.indexOf("<meta", from, ignoreCase = true)
            if (start < 0) break
            val after = start + 5
            if (after < code.length && !(code[after].isWhitespace() || code[after] == '/' || code[after] == '>')) {
                out.append(code, from, after)
                from = after
                continue
            }
            // a tag with no end is not a tag the browser keeps: nothing past it can be one either
            val end = tagEnd(code, after)
            if (end < 0) break
            val tag = code.substring(start, end)
            out.append(code, from, start)
            if (!(tag.contains("http-equiv", ignoreCase = true) && isRefresh(tag))) out.append(tag)
            from = end
        }
        return out.append(code, from, code.length).toString()
    }

    /** Just past the ">" that ends the tag whose attributes start at [i], skipping quoted values; -1 when it never ends. */
    private fun tagEnd(code: String, i0: Int): Int {
        var i = i0
        while (i < code.length) {
            when (code[i]) {
                '>' -> return i + 1
                '=' -> {
                    i++
                    while (i < code.length && code[i].isWhitespace()) i++
                    if (i < code.length && (code[i] == '"' || code[i] == '\'')) {
                        val close = code.indexOf(code[i], i + 1)
                        if (close < 0) return -1
                        i = close + 1
                    }
                }
                else -> i++
            }
        }
        return -1
    }

    /** The only loads the preview lets through: its own document and data: pictures, styles and fonts. */
    fun allowLoad(scheme: String?, mainFrame: Boolean): Boolean = when (scheme?.lowercase(Locale.ROOT)) {
        "data" -> true
        "about" -> mainFrame
        else -> false
    }

    /** Where the leading comments and space end (a loop, not a regex: no backtracking on many comments). */
    private fun afterComments(code: String): Int {
        var i = 0
        while (true) {
            while (i < code.length && code[i].isWhitespace()) i++
            if (!code.startsWith("<!--", i)) return i
            val end = code.indexOf("-->", i + 4)
            if (end < 0) return i
            i = end + 3
        }
    }
}
