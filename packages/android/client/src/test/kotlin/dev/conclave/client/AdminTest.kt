package dev.conclave.client

import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Routine
import dev.conclave.client.model.RoutineRun
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import java.io.File
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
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

    private fun temp(text: String? = null) = File.createTempFile("backup", ".json").apply { deleteOnExit(); text?.let { writeText(it) } }

    @Test
    fun backupLeavesKeysOutUnlessAskedAndStreamsIntoTheFile() = runBlocking {
        repeat(3) { server.enqueue(MockResponse(body = """{"format":"conclave-backup"}""")) }
        val c = client()
        val out = temp()
        c.backup(out)
        server.takeRequest().let {
            assertEquals("GET", it.method)
            assertEquals("/api/backup", it.url.encodedPath)
            assertNull(it.url.encodedQuery)
        }
        assertEquals("""{"format":"conclave-backup"}""", out.readText())
        c.backup(out, secrets = true)
        assertEquals("secrets=1", server.takeRequest().url.encodedQuery)
        c.backup(out, sessions = false)
        assertEquals("sessions=0", server.takeRequest().url.encodedQuery)
        server.enqueue(MockResponse(code = 403, body = """{"error":"Only the owner token"}"""))
        assertEquals("Only the owner token", assertFailsWith<ConclaveApiException> { c.backup(out, secrets = true) }.message)
    }

    @Test
    fun restoreStreamsTheFileAsIsAndConfigZeroKeepsSettings() = runBlocking {
        val text = """{"format":"conclave-backup","sessions":[{},{}]}"""
        val file = temp(text)
        repeat(2) { server.enqueue(MockResponse(body = """{"config":true,"secrets":0,"restored":{"sessions":2},"skipped":{},"missingKeys":[],"redacted":[]}""")) }
        val c = client()
        val r = c.restore(file)
        server.takeRequest().let {
            assertEquals("POST", it.method)
            assertEquals("/api/restore", it.url.encodedPath)
            assertNull(it.url.encodedQuery)
            assertEquals(text, it.body?.utf8())
            assertEquals(text.length.toString(), it.headers["Content-Length"])
            assertTrue(it.headers["Content-Type"]!!.startsWith("application/json"))
        }
        assertEquals("Restored 2 sessions and your settings.", BackupWords.result(r))
        c.restore(file, config = false)
        assertEquals("config=0", server.takeRequest().url.encodedQuery)
    }

    @Test
    fun previewReadsTheSectionsARestoreWritesNotTheFilesOwnClaims() {
        // an old file: keys and sessions, but no counts and no includesSecrets
        val old = BackupWords.preview("""{"format":"conclave-backup","version":1,"secrets":{"providers":{"anthropic":"sk-x"},"values":{}},"sessions":[{"id":"s1"}],"messages":[{"id":"m1"},{"id":"m2"}]}""".encodeToByteArray()).getOrThrow()
        assertTrue(old.includesSecrets)
        assertEquals(listOf("1 session", "keys and secrets"), BackupWords.sections(old, config = false))
        assertTrue("replace this hub's keys" in BackupWords.confirm(old, config = false))
        // claims that contradict the sections: no keys and no sessions to restore
        val lying = BackupWords.preview("""{"format":"conclave-backup","includesSecrets":true,"counts":{"sessions":5},"secrets":{"providers":{"a":""}},"sessions":[]}""".encodeToByteArray()).getOrThrow()
        assertEquals(false, lying.includesSecrets)
        assertEquals(emptyList<String>(), BackupWords.sections(lying, config = true))
        assertEquals("The file adds nothing this hub lacks. Agents with the same file name and routines with the same ID are replaced. This cannot be undone.", BackupWords.confirm(lying, config = true))
        // a section that is not a list is a damaged file, as the hub says
        assertTrue(BackupWords.preview("""{"format":"conclave-backup","sessions":{}}""".encodeToByteArray()).isFailure)
    }

    @Test
    fun watchCountsGoStaleOnANewWatchOrAFinishedRun() {
        val watch = Routine("w", watch = buildJsonObject { put("url", "https://x") })
        val plain = Routine("p")
        assertTrue(watchesStale(EngineEvent.RoutineUpdated(watch), emptyList()))
        assertFalse(watchesStale(EngineEvent.RoutineUpdated(plain), listOf(watch)))
        assertTrue(watchesStale(EngineEvent.RoutineRunEvent(RoutineRun("r", routineId = "w", status = "ok")), listOf(watch, plain)))
        assertFalse(watchesStale(EngineEvent.RoutineRunEvent(RoutineRun("r", routineId = "w", status = "running")), listOf(watch)))
        assertFalse(watchesStale(EngineEvent.RoutineRunEvent(RoutineRun("r", routineId = "p", status = "ok")), listOf(watch, plain)))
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
        assertEquals(404, assertFailsWith<ConclaveApiException> { client().backup(temp()) }.status)
    }

    @Test
    fun previewReadsAPickedFileAndListsWhatARestoreAdds() {
        val p = BackupWords.preview(
            """{"format":"conclave-backup","createdAt":7,"hub":{"name":"Home Hub"},"includesSecrets":true,"config":{"ui":{}},"secrets":{"values":{"GH":"t"}},"sessions":[{}],"memories":[{},{},{}],"routines":[],"tasks":[{},{}],"agents":[{}],"messages":[{}]}""".encodeToByteArray(),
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
