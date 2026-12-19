package dev.conclave.client

import dev.conclave.client.logic.CodePreview
import dev.conclave.client.logic.LinkOut
import dev.conclave.client.logic.PreviewLang
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Html, svg and markdown previews (CodePreview.kt, web render.ts): which blocks and files, and the page a preview shows. */
class CodePreviewTest {

    private val csp = "http-equiv=\"Content-Security-Policy\""
    private fun firstTag(doc: String) = Regex("""<(?!!doctype)[a-z][^>]*>""", RegexOption.IGNORE_CASE).find(doc)?.value.orEmpty()

    @Test
    fun theCspIsTheFirstTagWhateverThePageStartsWith() {
        val pages = listOf(
            "<p>hi</p>",
            "\uFEFF<!doctype html><html><head><script>x()</script></head></html>",
            "<!-- c --><!DOCTYPE html><html><head><title>t</title></head><body></body></html>",
            "<html><head><base href=\"https://evil.test/\"></head></html>",
            "<script>fetch(\"https://evil.test\")</script>",
            // the page's own policy cannot loosen ours: it comes after, and policies only add up
            "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src *\"><script>x()</script>",
        )
        for (p in pages) for (scripts in listOf(false, true)) {
            val d = CodePreview.document(p, PreviewLang.HTML, scripts)
            assertTrue(firstTag(d).contains(csp), d)
            assertTrue(d.contains(CodePreview.CSP))
            assertEquals(scripts, d.contains("script-src 'unsafe-inline'"), d)
        }
        // the page's doctype stays first; comments before it go
        assertTrue(CodePreview.document("<!-- c -->\n<!DOCTYPE html><p>x</p>", PreviewLang.HTML, false).startsWith("<!DOCTYPE html><meta $csp"))
        assertTrue(CodePreview.document("<p>x</p>", PreviewLang.HTML, false).startsWith("<!doctype html><meta $csp"))
        // many comments before the doctype stay fast and still go
        val many = "<!-- a -->\n".repeat(5000) + "<!doctype html><p>x</p>"
        assertTrue(CodePreview.document(many, PreviewLang.HTML, false).startsWith("<!doctype html><meta $csp"))
        assertTrue(CodePreview.document("<!--" + "--><!--".repeat(20000), PreviewLang.HTML, false).contains(CodePreview.CSP))
    }

    @Test
    fun scriptsOffMeansThePolicyAllowsNone() {
        val off = CodePreview.document("<script>alert(1)</script><img src=x onerror=alert(2)>", PreviewLang.HTML, false)
        assertFalse(off.contains("script-src"))
        assertTrue(CodePreview.CSP.startsWith("default-src 'none'"))
        assertTrue(CodePreview.CSP.contains("base-uri 'none'"))
        assertTrue(CodePreview.CSP.contains("form-action 'none'"))
        assertFalse(Regex("connect-src|https?:").containsMatchIn(CodePreview.CSP))
        // on adds inline scripts only: still no network, no eval
        val on = CodePreview.document("<p>x</p>", PreviewLang.HTML, true)
        assertTrue(on.contains("${CodePreview.CSP}; script-src 'unsafe-inline'\""))
        assertFalse(on.contains("unsafe-eval"))
    }

    @Test
    fun anSvgSitsInAPageOfItsOwnWithThePolicyFirst() {
        val d = CodePreview.document("<svg onload=\"alert(1)\"/>", PreviewLang.SVG, false)
        assertEquals("<html>", firstTag(d))
        assertTrue(d.startsWith("<!doctype html><html><head><meta $csp content=\"${CodePreview.CSP}\">"))
        assertFalse(d.contains("script-src"))
        assertTrue(d.contains("<body><svg onload=\"alert(1)\"/></body>"))
    }

    @Test
    fun aMetaRefreshCannotNavigateThePageAway() {
        assertFalse(Regex("refresh", RegexOption.IGNORE_CASE).containsMatchIn(CodePreview.document("<meta http-equiv=\"refresh\" content=\"0;url=https://evil.test\">", PreviewLang.HTML, false)))
        for (v in listOf("\"&#114;efresh\"", "&#x52;EFRESH", "'re&#102;resh'")) {
            assertFalse(CodePreview.document("<meta http-equiv=$v content=\"0;url=https://evil.test\">", PreviewLang.HTML, true).contains("evil.test"), v)
        }
        assertFalse(CodePreview.document("<svg><meta http-equiv=\"refresh\" content=\"0;url=https://evil.test\"/></svg>", PreviewLang.SVG, false).contains("evil.test"))
        assertTrue(CodePreview.document("<meta http-equiv=\"content-type\" content=\"text/html\">", PreviewLang.HTML, false).contains("content-type"))
        // a ">" inside a quoted value does not end the tag early
        assertFalse(CodePreview.document("<meta content=\"a>b\" http-equiv=\"refresh\" data-u=\"0;url=https://evil.test\">", PreviewLang.HTML, false).contains("evil.test"))
        assertFalse(CodePreview.document("<META\nhttp-equiv=refresh content='0;url=https://evil.test'><p>ok</p>", PreviewLang.HTML, false).contains("evil.test"))
        // <metadata> is not a meta, and the page around a dropped meta stays
        assertTrue(CodePreview.document("<metadata http-equiv=refresh>", PreviewLang.SVG, false).contains("<metadata http-equiv=refresh>"))
        assertTrue(CodePreview.document("<p>a</p><meta http-equiv=refresh content=0><p>b</p>", PreviewLang.HTML, false).contains("<p>a</p><p>b</p>"))
    }

    @Test
    fun manyUnclosedMetaTagsStayFast() {
        // a regex rescanned the rest of the page at each one: quadratic on two million characters
        for (p in listOf("<meta ".repeat(300_000), "<meta http-equiv ".repeat(100_000), "<meta a=\"" + "x".repeat(1_000_000))) {
            val t = System.nanoTime()
            val d = CodePreview.document(p, PreviewLang.HTML, false)
            assertTrue(d.endsWith(p.trim()))
            assertTrue(System.nanoTime() - t < 2_000_000_000L, "took ${(System.nanoTime() - t) / 1_000_000} ms")
        }
    }

    @Test
    fun onlyATappedWebLinkLeavesAndOnlyDataLoads() {
        assertTrue(CodePreview.linkOut("https://example.com/a", tapped = true))
        assertTrue(CodePreview.linkOut("HTTP://example.com", tapped = true))
        // a script's own redirect, or a link to anything that is not the web, goes nowhere
        assertFalse(CodePreview.linkOut("https://example.com", tapped = false))
        for (u in listOf("javascript:alert(1)", "file:///data/data/dev.conclave.app/files/token", "content://x", "intent://x#Intent;end", "https:evil", "data:text/html,x", null)) {
            assertFalse(CodePreview.linkOut(u, tapped = true), u)
        }
        assertTrue(CodePreview.allowLoad("data", mainFrame = false))
        assertTrue(CodePreview.allowLoad("about", mainFrame = true))
        for (s in listOf("https", "http", "file", "content", "about", null)) assertFalse(CodePreview.allowLoad(s, mainFrame = false), s)
        assertFalse(CodePreview.allowLoad("https", mainFrame = true))
    }

    @Test
    fun withScriptsOnATapOpensALinkOnlyAfterTheOwnerConfirms() {
        // a button's handler can navigate during a tap: the address is the script's choice
        assertEquals(LinkOut.CONFIRM, CodePreview.linkAction("https://example.com", tapped = true, scripts = true))
        assertEquals(LinkOut.OPEN, CodePreview.linkAction("https://example.com", tapped = true, scripts = false))
        assertEquals(LinkOut.NONE, CodePreview.linkAction("https://example.com", tapped = false, scripts = true))
        assertEquals(LinkOut.NONE, CodePreview.linkAction("javascript:alert(1)", tapped = true, scripts = true))
    }

    @Test
    fun aFileOverTheLimitIsMarkedPartialByItsBytes() {
        val max = CodePreview.RENDER_MAX
        assertEquals("<p>é</p>" to false, CodePreview.decode("<p>é</p>".encodeToByteArray()))
        val ascii = CodePreview.decode(ByteArray(max + 1) { 'a'.code.toByte() })
        assertTrue(ascii.second)
        assertEquals(max, ascii.first.length)
        assertFalse(CodePreview.decode(ByteArray(max) { 'a'.code.toByte() }).second)
        // two bytes a letter: past the limit in bytes, under it in letters
        val wide = CodePreview.decode("é".repeat(max / 2 + 10).encodeToByteArray())
        assertTrue(wide.second)
        assertTrue(wide.first.length < max)
    }

    @Test
    fun htmlSvgAndLongMarkdownBlocksPreview() {
        assertEquals(PreviewLang.HTML, CodePreview.block("html", "<p>x</p>", closed = true))
        assertEquals(PreviewLang.HTML, CodePreview.block(" HTM ", "<p>x</p>", closed = true))
        assertEquals(PreviewLang.SVG, CodePreview.block("svg", "<svg viewBox=\"0 0 1 1\"/>", closed = true))
        assertEquals(PreviewLang.SVG, CodePreview.block("xml", "<?xml version=\"1.0\"?>\n<svg/>", closed = true))
        assertNull(CodePreview.block("xml", "<note/>", closed = true))
        // still streaming, empty, or plain code: no Preview
        assertNull(CodePreview.block("html", "<p>x", closed = false))
        assertNull(CodePreview.block("html", "  \n", closed = true))
        assertNull(CodePreview.block("kotlin", "<p>x</p>", closed = true))
        assertNull(CodePreview.block(null, "<p>x</p>", closed = true))
        // markdown only when it is a document of its own
        assertNull(CodePreview.block("md", "# t\n\nshort", closed = true))
        assertEquals(PreviewLang.MARKDOWN, CodePreview.block("markdown", (1..CodePreview.MD_LINES).joinToString("\n") { "line $it" }, closed = true))
    }

    @Test
    fun htmlSvgAndMarkdownFilesOpenRendered() {
        assertEquals(PreviewLang.HTML, CodePreview.file("page.html"))
        assertEquals(PreviewLang.HTML, CodePreview.file("x", "text/html; charset=utf-8"))
        assertEquals(PreviewLang.SVG, CodePreview.file("/tmp/a.SVG"))
        assertEquals(PreviewLang.SVG, CodePreview.file("x", "image/svg+xml"))
        assertEquals(PreviewLang.MARKDOWN, CodePreview.file("README.md"))
        assertNull(CodePreview.file("a.ts", "text/plain"))
        assertNull(CodePreview.file("html"))
    }
}
