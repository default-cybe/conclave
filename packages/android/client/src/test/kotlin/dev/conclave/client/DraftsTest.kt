package dev.conclave.client

import dev.conclave.client.logic.DraftStore
import dev.conclave.client.model.Attachment
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The Android composer's draft on disk: it outlives the process, per chat, until sent, deleted or signed out. */
class DraftsTest {
    private val dir = Files.createTempDirectory("drafts").toFile()
    private val pic = Attachment(mediaType = "image/png", data = "iVBORw0KGgo=", name = "a.png")

    @Test
    fun aNewStoreOnTheSameFolderReadsTheDraftBack() {
        DraftStore(dir).apply {
            saveText("s1", "half a thought")
            saveFiles("s1", listOf(pic))
        }
        val again = DraftStore(dir)
        assertEquals("half a thought", again.text("s1"))
        assertEquals(listOf(pic), again.files("s1"))
        assertEquals("", again.text("s2"))
        assertEquals(emptyList(), again.files("s2"))
    }

    @Test
    fun sendingClearsAndAFailedSendPutsItBack() {
        val d = DraftStore(dir)
        d.saveText("s1", "hi")
        d.saveFiles("s1", listOf(pic))
        d.saveText("s1", "")
        d.saveFiles("s1", emptyList())
        assertEquals(emptyList(), dir.listFiles()!!.toList())
        d.saveText("s1", "hi")
        d.saveFiles("s1", listOf(pic))
        assertEquals("hi", d.text("s1"))
        assertEquals(listOf(pic), d.files("s1"))
    }

    @Test
    fun typingLeavesTheFilesAlone() {
        val d = DraftStore(dir)
        d.saveFiles("s1", listOf(pic))
        val files = dir.listFiles()!!.single()
        files.setLastModified(1_000L)
        d.saveText("s1", "more words")
        assertEquals(1_000L, files.lastModified())
    }

    @Test
    fun deleteAndSignOutForgetDrafts() {
        val d = DraftStore(dir)
        d.saveText("s1", "a")
        d.saveText("s2", "b")
        d.saveFiles("s2", listOf(pic))
        d.clear("s2")
        assertEquals("a", d.text("s1"))
        assertEquals("", d.text("s2"))
        assertEquals(emptyList(), d.files("s2"))
        d.clearAll()
        assertEquals("", d.text("s1"))
        d.saveText("s1", "after sign in")
        assertEquals("after sign in", d.text("s1"))
    }

    @Test
    fun aSaveFromBeforeSignOutIsRefused() {
        val d = DraftStore(dir)
        val before = d.generation
        d.saveText("s1", "typed while signed in", before)
        d.clearAll()
        // the open screen closing (or its pending save) after sign out
        d.saveText("s1", "typed while signed in", before)
        d.saveFiles("s1", listOf(pic), before)
        assertEquals("", d.text("s1"))
        assertEquals(emptyList(), d.files("s1"))
        assertTrue(!dir.exists() || dir.listFiles()!!.isEmpty())
    }

    // two accounts on this phone with the same chat id (one hub, a shared chat): each keeps its own draft
    @Test
    fun eachAccountKeepsItsOwnDraftsAndSignOutClearsOnlyItsOwn() {
        val d = DraftStore(dir)
        d.use("token-a")
        d.saveText("s1", "from A")
        d.saveComments("s1", listOf(dev.conclave.client.logic.LineComments.on("a.ts", listOf(dev.conclave.client.logic.DiffLine(dev.conclave.client.logic.DiffLine.Kind.ADD, "+x", newNo = 1)), "A's note", id = "c")!!))
        val lateA = d.generation
        d.use("token-b")
        assertEquals("", d.text("s1"))
        assertEquals(emptyList(), d.comments("s1"))
        // A's screen flushing late, after the switch to B
        d.saveText("s1", "late from A", lateA)
        assertEquals("", d.text("s1"))
        d.saveText("s1", "from B")
        d.clear("s1")
        d.clearAll()
        d.use("token-a")
        assertEquals("from A", d.text("s1"))
        assertEquals(listOf("A's note"), d.comments("s1").map { it.text })
        // no token in a folder name
        assertTrue(dir.walk().none { "token" in it.name })
    }

    @Test
    fun draftsFromBeforeFoldersPerAccountGoToTheFirstOneInUse() {
        DraftStore(dir).saveText("s1", "kept over the update")
        val d = DraftStore(dir)
        d.use("token-a")
        assertEquals("kept over the update", d.text("s1"))
        d.use("token-b")
        assertEquals("", d.text("s1"))
    }

    @Test
    fun anOddSessionIdStaysInTheFolderAndABrokenFileIsNoDraft() {
        val d = DraftStore(dir)
        d.saveText("../../etc/x", "kept")
        assertEquals("kept", d.text("../../etc/x"))
        assertTrue(dir.listFiles()!!.all { it.parentFile == dir })
        java.io.File(dir, "s3.files").writeText("{not json")
        assertEquals(emptyList(), d.files("s3"))
    }
}
