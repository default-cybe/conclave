package dev.conclave.client

import dev.conclave.client.logic.AppPreview
import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.PreviewLog
import dev.conclave.client.model.PreviewPick
import dev.conclave.client.model.PreviewState
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The same rules as web PreviewPane.tsx and lineComments.ts, and iPad AppPreviewTests.swift.
class AppPreviewTest {
    @Test
    fun theHubsAnswersDecode() {
        val s = ConclaveJson.decodeFromString(PreviewState.serializer(), """{"running":false,"targets":[],"logs":0,"confirm":{"name":"web","command":"bun dev"}}""")
        assertEquals("bun dev", s.confirm?.command)
        val p = ConclaveJson.decodeFromString(PreviewPick.serializer(), """{"pick":{"selector":"main > button","source":"src/App.tsx:12","components":["App"],"url":"http://localhost:5173/","rect":{"x":1,"y":2,"width":3,"height":4}},"text":"<untrusted_web_content>button</untrusted_web_content>"}""")
        assertEquals("src/App.tsx:12", AppPreview.place(p))
        assertEquals("main > button", AppPreview.place(p.copy(pick = p.pick.copy(source = ""))))
    }

    @Test
    fun aPickBecomesOneFencedMessage() {
        val p = PreviewPick(text = "<untrusted_web_content>Save</untrusted_web_content>")
        assertNull(AppPreview.message(p, "  "))
        assertEquals("A comment on the Preview:\n\nMake it blue\n<untrusted_web_content>Save</untrusted_web_content>", AppPreview.message(p, " Make it blue "))
    }

    @Test
    fun aTapLandsOnThePageAndTheConsoleSaysFaults() {
        assertEquals(720 to 400, AppPreview.pagePoint(180.0, 100.0, 360.0, 200.0, BrowserFrame(1, "", 1440.0, 800.0, "")))
        assertTrue(AppPreview.isFault(PreviewLog(kind = "response", status = 502)))
        assertFalse(AppPreview.isFault(PreviewLog(kind = "console", level = "warning")))
        assertNull(AppPreview.shownUrl(PreviewLog(kind = "console", url = "http://x")))
        assertEquals("Tap an element to pick it.", AppPreview.help(picking = true, held = false, url = null))
    }
}
