package dev.conclave.client

import dev.conclave.client.logic.Media
import dev.conclave.client.logic.Wrap
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class WrapTest {
    @Test
    fun proseWrapsAndCodeScrollsByDefault() {
        assertTrue(Wrap.wraps("", null, null))
        assertTrue(Wrap.wraps("text", null, null))
        assertTrue(Wrap.wraps("Markdown", null, null))
        assertTrue(Wrap.wraps("email", null, null))
        assertFalse(Wrap.wraps("kotlin", null, null))
        assertFalse(Wrap.wraps("ts", null, null))
    }

    @Test
    fun theOwnersChoiceWinsForItsKindOnly() {
        assertTrue(Wrap.wraps("python", prose = null, code = true))
        assertFalse(Wrap.wraps("text", prose = false, code = true))
        assertTrue(Wrap.wraps("md", prose = null, code = false))
    }

    @Test
    fun markdownFilesAreKnown() {
        assertTrue(Media.isMarkdown("text/markdown", "notes"))
        assertTrue(Media.isMarkdown("text/plain", "README.md"))
        assertTrue(Media.isMarkdown("application/octet-stream", "plan.markdown"))
        assertFalse(Media.isMarkdown("text/plain", "notes.txt"))
        assertEquals(dev.conclave.client.logic.MediaKind.PDF, Media.kind("application/octet-stream", "report.pdf"))
    }
}
