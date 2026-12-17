package dev.conclave.app

import dev.conclave.app.ui.common.ComposerDraft
import dev.conclave.client.logic.DraftStore
import dev.conclave.client.model.Attachment
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** An incognito chat's composer stays in memory: nothing of it reaches the phone's storage (web chat/draft.ts). */
class ComposerDraftTest {
    private val dir = Files.createTempDirectory("drafts").toFile()
    private val store = DraftStore(dir)
    private val scope = CoroutineScope(Job() + Dispatchers.Default)
    private val pic = Attachment(mediaType = "image/png", data = "iVBORw0KGgo=", name = "a.png")

    @AfterTest
    fun done() {
        scope.cancel()
        dir.deleteRecursively()
    }

    /** Opens the composer for chat "s1", types [typed] and attaches a file, then waits past the 300 ms save pause. */
    private fun type(privacy: MutableStateFlow<Boolean?>, typed: String): Pair<MutableStateFlow<String>, ComposerDraft> = runBlocking {
        val text = MutableStateFlow("")
        val files = MutableStateFlow<List<Attachment>>(emptyList())
        val d = ComposerDraft(scope, store, "s1", text, files, privacy) {}
        withTimeout(5_000) { d.ready.first { it } }
        text.value = typed
        files.value = listOf(pic)
        delay(800)
        d.flush()
        delay(200)
        text to d
    }

    @Test
    fun anIncognitoDraftIsNeverWritten() {
        type(MutableStateFlow(true), typed = "private words")
        assertEquals("", store.text("s1"))
        assertEquals(emptyList(), store.files("s1"))
        assertEquals(emptyList(), dir.listFiles().orEmpty().toList())
    }

    @Test
    fun anOlderCopyOfAnIncognitoDraftIsReadThenRemoved() {
        store.saveText("s1", "kept before")
        val text = runBlocking {
            val text = MutableStateFlow("")
            val d = ComposerDraft(scope, store, "s1", text, MutableStateFlow(emptyList()), MutableStateFlow(true)) {}
            withTimeout(5_000) { d.ready.first { it } }
            delay(200)
            text
        }
        // still in the box for this visit, gone from the disk
        assertEquals("kept before", text.value)
        assertEquals("", store.text("s1"))
    }

    @Test
    fun notKnownYetStaysInMemory() {
        type(MutableStateFlow(null), typed = "too early")
        assertEquals("", store.text("s1"))
        assertEquals(emptyList(), store.files("s1"))
    }

    // the chat's metadata lands after the composer opened: no further edit is needed either way
    @Test
    fun provingIncognitoLaterRemovesTheOlderCopyAtOnce() {
        store.saveText("s1", "kept before")
        store.saveFiles("s1", listOf(pic))
        val privacy = MutableStateFlow<Boolean?>(null)
        runBlocking {
            val d = ComposerDraft(scope, store, "s1", MutableStateFlow(""), MutableStateFlow(emptyList()), privacy) {}
            withTimeout(5_000) { d.ready.first { it } }
            assertEquals("kept before", store.text("s1"))
            privacy.value = true
            delay(300)
        }
        assertEquals("", store.text("s1"))
        assertEquals(emptyList(), store.files("s1"))
    }

    @Test
    fun provingOrdinaryLaterSavesWhatWaitedInMemory() {
        val privacy = MutableStateFlow<Boolean?>(null)
        type(privacy, typed = "early words")
        assertEquals("", store.text("s1"))
        runBlocking {
            privacy.value = false
            delay(300)
        }
        assertEquals("early words", store.text("s1"))
        assertEquals(listOf(pic), store.files("s1"))
    }

    @Test
    fun anOrdinaryDraftIsStillKept() {
        type(MutableStateFlow(false), typed = "half a thought")
        assertEquals("half a thought", store.text("s1"))
        assertEquals(listOf(pic), store.files("s1"))
    }
}
