package dev.conclave.client

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Watches in Routines, hub backup and restore, and automatic updates: the web client's routes. */
class AdminTest {
    private lateinit var server: MockWebServer

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @AfterTest
    fun tearDown() {
        server.close()
    }

    private fun client() = ConclaveClient(server.url("/").toString(), "t")

    @Test
    fun watchesReadTheListTheDetailAndAnItemPhoto() = runBlocking {
        server.enqueue(MockResponse(body = """[{"routineId":"r1","count":4,"newCount":1,"last":{"runId":"x","at":5,"total":4,"words":"1 new"},"cover":{"itemId":"i1","title":"Bike"}}]"""))
        server.enqueue(MockResponse(body = """{"routineId":"r1","count":1,"newCount":1,"spec":{},"items":[{"id":"i1","title":"Bike","price":120,"status":"available","present":true,"mark":"new","firstSeen":1,"lastSeen":2,"history":[]}],"runs":[]}"""))
        server.enqueue(MockResponse(body = "png"))
        val c = client()
        val list = c.watches()
        assertEquals("1 new", list.single().last?.words)
        assertEquals("i1", list.single().cover?.itemId)
        assertEquals("/api/watches", server.takeRequest().url.encodedPath)
        val d = c.watch("r 1")
        assertEquals("new", d.items.single().mark)
        assertEquals(120.0, d.items.single().price)
        assertEquals("/api/watches/r%201", server.takeRequest().url.encodedPath)
        assertEquals("png", c.watchImage("r1", "i/1").decodeToString())
        assertEquals("/api/watches/r1/items/i%2F1/image", server.takeRequest().url.encodedPath)
    }

    @Test
    fun backupLeavesKeysOutUnlessAsked() = runBlocking {
        repeat(3) { server.enqueue(MockResponse(body = """{"format":"conclave-backup"}""")) }
        val c = client()
        c.backup()
        server.takeRequest().let {
            assertEquals("GET", it.method)
            assertEquals("/api/backup", it.url.encodedPath)
            assertNull(it.url.encodedQuery)
        }
        c.backup(secrets = true)
        assertEquals("secrets=1", server.takeRequest().url.encodedQuery)
        c.backup(sessions = false)
        assertEquals("sessions=0", server.takeRequest().url.encodedQuery)
    }

    @Test
    fun restorePostsTheFileAsIsAndConfigZeroKeepsSettings() = runBlocking {
        val file = """{"format":"conclave-backup","counts":{"sessions":2}}"""
        repeat(2) { server.enqueue(MockResponse(body = """{"config":true,"secrets":0,"restored":{"sessions":2},"skipped":{},"missingKeys":[],"redacted":[]}""")) }
        val c = client()
        val r = c.restore(file.encodeToByteArray())
        server.takeRequest().let {
            assertEquals("POST", it.method)
            assertEquals("/api/restore", it.url.encodedPath)
            assertNull(it.url.encodedQuery)
            assertEquals(file, it.body?.utf8())
            assertTrue(it.headers["Content-Type"]!!.startsWith("application/json"))
        }
        assertEquals("Restored 2 sessions and your settings.", BackupWords.result(r))
        c.restore(file.encodeToByteArray(), config = false)
        assertEquals("config=0", server.takeRequest().url.encodedQuery)
    }

    @Test
    fun autoUpdateSendsOnlyTheChangedField() = runBlocking {
        repeat(2) { server.enqueue(MockResponse(body = """{"available":false,"auto":{"on":false,"window":"idle","hours":"03:00-05:00"}}""")) }
        val c = client()
        c.setAutoUpdate(auto = false)
        server.takeRequest().let {
            assertEquals("PUT", it.method)
            assertEquals("/api/update/settings", it.url.encodedPath)
            assertEquals("""{"auto":false}""", it.body?.utf8())
        }
        c.setAutoUpdate(window = "night")
        assertEquals("""{"window":"night"}""", server.takeRequest().body?.utf8())
    }

    @Test
    fun aHubWithoutTheRouteAnswers404() = runBlocking {
        server.enqueue(MockResponse(code = 404, body = """{"error":"Not found"}"""))
        assertEquals(404, assertFailsWith<ConclaveApiException> { client().backup() }.status)
    }

    @Test
    fun previewReadsAPickedFileAndListsWhatARestoreAdds() {
        val p = BackupWords.preview(
            """{"format":"conclave-backup","createdAt":7,"hub":{"name":"Home Hub"},"includesSecrets":true,"config":{"ui":{}},"counts":{"sessions":1,"memories":3,"routines":0,"tasks":2,"agents":1,"messages":9}}""".encodeToByteArray(),
        ).getOrThrow()
        assertEquals("Home Hub", p.hubName)
        assertEquals(listOf("1 session", "3 notes", "2 tasks", "1 agent", "keys and secrets", "settings"), BackupWords.sections(p, config = true))
        assertEquals(listOf("1 session", "3 notes", "2 tasks", "1 agent", "keys and secrets"), BackupWords.sections(p, config = false))
        assertTrue(BackupWords.preview("not json".encodeToByteArray()).isFailure)
        assertTrue(BackupWords.preview("""{"format":"other"}""".encodeToByteArray()).isFailure)
        assertEquals("conclave-backup-home-hub-2026-12-17.json", BackupWords.fileName("Home Hub", "2026-12-17"))
        assertEquals("Nothing new to restore. This hub already has everything in the file.", BackupWords.result(RestoreResult()))
    }
}
