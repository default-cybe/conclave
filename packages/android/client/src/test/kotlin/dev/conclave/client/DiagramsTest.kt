package dev.conclave.client

import dev.conclave.client.logic.ChatMarkdown
import dev.conclave.client.logic.DiagramKind
import dev.conclave.client.logic.Diagrams
import dev.conclave.client.logic.MdBlock
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Which fences draw as diagrams (Diagrams.kt), as the web's enhanceCode does for mermaid. */
class DiagramsTest {
    private val svg = """<svg viewBox="0 0 200 100"><rect width="10" height="10"/></svg>"""

    @Test
    fun mermaidIsDetected() {
        assertEquals(DiagramKind.MERMAID, Diagrams.kind("mermaid", "flowchart LR\n  A --> B", closed = true))
    }

    @Test
    fun svgIsDetected() {
        assertEquals(DiagramKind.SVG, Diagrams.kind("svg", svg, closed = true))
    }

    @Test
    fun xmlWhoseFirstElementIsSvgIsDetected() {
        val code = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- a chart -->\n<!DOCTYPE svg>\n$svg"
        assertEquals(DiagramKind.SVG, Diagrams.kind("xml", code, closed = true))
    }

    @Test
    fun plainXmlIsCode() {
        assertNull(Diagrams.kind("xml", "<?xml version=\"1.0\"?>\n<project><svg/></project>", closed = true))
        assertNull(Diagrams.kind("svg", "not a drawing", closed = true))
        assertNull(Diagrams.kind("kotlin", "val a = 1", closed = true))
        assertNull(Diagrams.kind(null, svg, closed = true))
    }

    @Test
    fun anOpenFenceIsCode() {
        assertNull(Diagrams.kind("mermaid", "flowchart LR\n  A --> B", closed = false))
        assertNull(Diagrams.kind("svg", svg, closed = false))
    }

    @Test
    fun langCaseAndSpaceDoNotMatter() {
        assertEquals(DiagramKind.MERMAID, Diagrams.kind(" Mermaid ", "graph TD\nA-->B", closed = true))
        assertEquals(DiagramKind.SVG, Diagrams.kind("SVG", "  \n<SVG width=\"4\" height=\"2\"></SVG>", closed = true))
    }

    @Test
    fun fencesFromTheMarkdownReaderCarryClosed() {
        val streaming = ChatMarkdown.parse("```mermaid\nflowchart LR\n  A --> B", open = true).single() as MdBlock.Code
        assertNull(Diagrams.kind(streaming.lang, streaming.text, streaming.closed))
        val done = ChatMarkdown.parse("```mermaid\nflowchart LR\n  A --> B\n```").single() as MdBlock.Code
        assertEquals(DiagramKind.MERMAID, Diagrams.kind(done.lang, done.text, done.closed))
    }

    @Test
    fun outputWithScriptOrHtmlIsRefused() {
        assertTrue(Diagrams.safe(svg))
        assertFalse(Diagrams.safe("<svg><script>alert(1)</script></svg>"))
        assertFalse(Diagrams.safe("<svg><foreignObject><div>x</div></foreignObject></svg>"))
        assertFalse(Diagrams.safe("Syntax error"))
        // handlers and outside references too: the viewer's Save and Share pass the bytes on
        assertFalse(Diagrams.safe("""<svg onload="alert(1)"></svg>"""))
        assertFalse(Diagrams.safe("""<svg><image href="https://evil.test/p.png"/></svg>"""))
        assertFalse(Diagrams.safe("""<svg><rect style="fill:url(https://evil.test/f)"/></svg>"""))
        assertFalse(Diagrams.safe("<svg><style>@import 'https://evil.test/a.css';</style></svg>"))
        // links inside the picture stay
        assertTrue(Diagrams.safe("""<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/><path marker-end="url(#arrow)"/></svg>"""))
    }

    @Test
    fun aspectComesFromViewBoxThenSize() {
        assertEquals(2f, Diagrams.aspect(svg))
        assertEquals(2f, Diagrams.aspect("""<svg width="40px" height="20"></svg>"""))
        assertEquals(1.5f, Diagrams.aspect("""<svg width="100%" style="max-width: 300px;" viewBox="-8 -8 300 200"></svg>"""))
        assertNull(Diagrams.aspect("<svg></svg>"))
        // past Float's range: Infinity / Infinity is NaN, which Compose's aspectRatio throws on
        assertNull(Diagrams.aspect("""<svg viewBox="0 0 1e39 1e39"></svg>"""))
        assertNull(Diagrams.aspect("""<svg width="${"9".repeat(60)}" height="1"></svg>"""))
    }

    @Test
    fun anImageGetsTheSvgNamespace() {
        assertEquals("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\"></svg>", Diagrams.imageSvg("<svg width=\"1\"></svg>"))
        val has = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"
        assertEquals(has, Diagrams.imageSvg(has))
    }
}
