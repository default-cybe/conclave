package dev.conclave.client

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okio.Buffer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse

/** An export upload streams from the file with a size cap, so a big file never fills the phone's heap. */
class ImportUploadTest {
    @Test
    fun overTheCapFailsBeforeReading() {
        var opened = false
        assertFailsWith<IOException> { uploadBody(length = 11, max = 10) { opened = true; ByteArrayInputStream(ByteArray(11)) } }
        assertFalse(opened)
    }

    @Test
    fun unknownSizeStopsAtTheCap() {
        val body = uploadBody(length = -1, max = 100_000) { endless() }
        assertFailsWith<IOException> { body.writeTo(Buffer()) }
    }

    @Test
    fun aFileLongerThanItsSizeFails() {
        val body = uploadBody(length = 5) { ByteArrayInputStream(ByteArray(6)) }
        assertFailsWith<IOException> { body.writeTo(Buffer()) }
    }

    @Test
    fun streamsTheFileToTheHub() = runBlocking {
        MockWebServer().use { server ->
            server.start()
            server.enqueue(MockResponse.Builder().body("""{"uploadId":"u1","source":"chatgpt","items":2}""").build())
            val bytes = ByteArray(300_000) { (it % 251).toByte() }
            val r = ConclaveClient(server.url("/").toString(), "t").uploadImport("chatgpt", uploadBody(bytes.size.toLong()) { ByteArrayInputStream(bytes) }, "export.zip")
            assertEquals("u1", r.uploadId)
            val req = server.takeRequest()
            assertEquals("/api/import/upload", req.url.encodedPath)
            assertEquals("chatgpt", req.url.queryParameter("source"))
            assertEquals(bytes.toList(), req.body!!.toByteArray().toList())
        }
    }

    private fun endless() = object : InputStream() {
        override fun read() = 0
    }
}
