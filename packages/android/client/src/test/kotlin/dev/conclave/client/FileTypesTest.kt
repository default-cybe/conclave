package dev.conclave.client

import dev.conclave.client.logic.FileTypes
import kotlin.test.Test
import kotlin.test.assertEquals

// The Files tab's type filter, the same cases as web core test/session/file-types.test.ts.
class FileTypesTest {
    @Test
    fun byExtension() {
        assertEquals("image", FileTypes.of("shot.PNG", "application/octet-stream"))
        assertEquals("document", FileTypes.of("report.pdf", ""))
        assertEquals("document", FileTypes.of("notes.md", ""))
        assertEquals("document", FileTypes.of("letter.docx", ""))
        assertEquals("code", FileTypes.of("app.tsx", ""))
        assertEquals("code", FileTypes.of("page.html", "text/html"))
        assertEquals("data", FileTypes.of("rows.csv", "text/plain"))
        assertEquals("data", FileTypes.of("sheet.xlsx", ""))
        assertEquals("media", FileTypes.of("song.mp3", ""))
        assertEquals("archive", FileTypes.of("src.tar.gz", ""))
        // the extension wins over the media type
        assertEquals("code", FileTypes.of("main.py", "text/plain"))
    }

    @Test
    fun byMediaType() {
        assertEquals("image", FileTypes.of("picture", "image/heic"))
        assertEquals("media", FileTypes.of("voice", "audio/webm;codecs=opus"))
        assertEquals("document", FileTypes.of("doc", "application/pdf"))
        assertEquals("document", FileTypes.of("x", "text/markdown; charset=utf-8"))
        assertEquals("data", FileTypes.of("x", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        assertEquals("archive", FileTypes.of("x", "application/zip"))
        assertEquals("code", FileTypes.of("x", "text/x-rust"))
        assertEquals("other", FileTypes.of("blob.bin", "application/octet-stream"))
        assertEquals("other", FileTypes.of(".env", ""))
    }

    @Test
    fun countsOnlyTypesPresentInOrder() {
        val files = listOf("a.png" to "image/png", "b.zip" to "application/zip", "c.jpg" to "image/jpeg", "d.pdf" to "application/pdf")
        assertEquals(
            listOf(Triple("image", "Images", 2), Triple("document", "Documents", 1), Triple("archive", "Archives", 1)),
            FileTypes.counts(files, { it.first }, { it.second }),
        )
    }

    @Test
    fun viewCountsTheGroupAndNeverOpensBlank() {
        // name, media type, group
        val shot = Triple("shot.png", "image/png", "screenshot")
        val csv = Triple("rows.csv", "text/csv", "generated")
        fun v(files: List<Triple<String, String, String>>, g: String, t: String) = FileTypes.view(files, g, t, { it.third }, { it.first }, { it.second })
        val inShots = v(listOf(shot, csv), "screenshot", "data")
        assertEquals(listOf(Triple("image", "Images", 1)), inShots.types)
        assertEquals("all", inShots.type)
        assertEquals(listOf(shot), inShots.files)
        val data = v(listOf(shot, csv), "all", "data")
        assertEquals(listOf(csv), data.files)
        assertEquals(setOf("generated"), data.groups)
        val gone = v(listOf(csv), "screenshot", "data")
        assertEquals("all", gone.group)
        assertEquals(listOf(csv), gone.files)
    }

    @Test
    fun tapAgainIsAll() {
        assertEquals("image", FileTypes.next("all", "image"))
        assertEquals("all", FileTypes.next("image", "image"))
    }
}
