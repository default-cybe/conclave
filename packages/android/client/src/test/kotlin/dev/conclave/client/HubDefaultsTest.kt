package dev.conclave.client

import dev.conclave.client.logic.HubDefaults
import dev.conclave.client.model.MePatch
import dev.conclave.client.model.MemberMemory
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Settings, Defaults: limits as the hub takes them, a member's memory falling back to the hub's, a member's patch on /api/me. */
class HubDefaultsTest {
    private val tokens = HubDefaults.LIMIT_FIELDS[0]
    private val cost = HubDefaults.LIMIT_FIELDS[1]

    @Test
    fun limitsMatchTheHubRange() {
        assertEquals(0.0, HubDefaults.limitValue("  ", tokens))
        assertEquals(1_000_000.0, HubDefaults.limitValue("1,000,000", tokens))
        assertNull(HubDefaults.limitValue("1.5", tokens))
        assertNull(HubDefaults.limitValue("-1", tokens))
        assertNull(HubDefaults.limitValue("10000000001", tokens))
        assertEquals(2.5, HubDefaults.limitValue("2.5", cost))
        assertNull(HubDefaults.limitValue("100001", cost))
        assertEquals("1000", HubDefaults.limitJson(1000.0, tokens).toString())
        assertEquals("", HubDefaults.limitText(Json.parseToJsonElement("0")))
        assertEquals("120", HubDefaults.limitText(Json.parseToJsonElement("120")))
        assertEquals("Output tokens", HubDefaults.limitLabel(tokens))
        assertEquals("Cost, USD", HubDefaults.limitLabel(cost))
    }

    @Test
    fun memberMemoryFallsBackToTheHub() {
        val hub = Json.parseToJsonElement("""{"enabled":true,"autoInject":false,"injectLimit":10}""").jsonObject
        assertFalse(HubDefaults.memberFlag(null, hub, "autoInject", true))
        assertTrue(HubDefaults.memberFlag(MemberMemory(autoInject = true), hub, "autoInject", true))
        assertFalse(HubDefaults.memberFlag(null, JsonObject(emptyMap()), "recallEpisodes", false))
        assertEquals(10, HubDefaults.memberNotes(null, hub))
        assertEquals(3, HubDefaults.memberNotes(MemberMemory(injectLimit = 3), hub))
        assertEquals("The hub", HubDefaults.deviceName("local", emptyList()))
        assertEquals("Laptop", HubDefaults.deviceName("d1", listOf("d1" to "Laptop")))
    }

    @Test
    fun cacheAndHiddenModelsPatchAsTheWebDoes() = runBlocking {
        val cfg = Json.parseToJsonElement("""{"cache":{"ttl":"1h"},"models":{"hidden":["cliproxy/glm-*"]}}""").jsonObject
        assertEquals("1h", HubDefaults.cacheTtl(cfg))
        assertEquals("auto", HubDefaults.cacheTtl(JsonObject(emptyMap())))
        assertEquals("auto", HubDefaults.cacheTtl(Json.parseToJsonElement("""{"cache":{"ttl":"2h"}}""").jsonObject))
        assertEquals(listOf("cliproxy/glm-*"), HubDefaults.hidden(cfg))
        assertEquals(listOf("a/b", "c/*"), HubDefaults.hiddenList(" a/b\n\nc/*\na/b \n"))

        val server = MockWebServer()
        server.start()
        server.enqueue(MockResponse(body = "{}"))
        server.enqueue(MockResponse(body = "{}"))
        val client = ConclaveClient(server.url("/").toString(), "tok")
        client.updateConfig(HubDefaults.cachePatch("5m"))
        client.updateConfig(HubDefaults.hiddenPatch("cliproxy/glm-*\n\nopenai/gpt-4o\n"))
        val cache = server.takeRequest()
        assertEquals("PATCH", cache.method)
        assertEquals("/api/config", cache.url.encodedPath)
        assertEquals("""{"cache":{"ttl":"5m"}}""", cache.body?.utf8())
        assertEquals("""{"models":{"hidden":["cliproxy/glm-*","openai/gpt-4o"]}}""", server.takeRequest().body?.utf8())
        server.close()
    }

    @Test
    fun hiddenModelsDoNotOverwriteAnotherDevicesChange() = runBlocking {
        val server = MockWebServer()
        server.start()
        val client = ConclaveClient(server.url("/").toString(), "tok")
        suspend fun save(start: List<String>, text: String) =
            HubDefaults.saveHidden(start, text, read = { client.config().config }, write = { client.updateConfig(it) })

        // opened on [A], the web added B since: nothing is written, so B stays
        server.enqueue(MockResponse(body = """{"config":{"models":{"hidden":["a/a","b/b"]}}}"""))
        assertFalse(save(listOf("a/a"), "a/a\nc/c"))
        assertEquals("GET", server.takeRequest().method)

        // unchanged since it opened: the list is written
        server.enqueue(MockResponse(body = """{"config":{"models":{"hidden":["a/a"]}}}"""))
        server.enqueue(MockResponse(body = "{}"))
        assertTrue(save(listOf("a/a"), "a/a\nc/c"))
        assertEquals("GET", server.takeRequest().method)
        val patch = server.takeRequest()
        assertEquals("PATCH", patch.method)
        assertEquals("""{"models":{"hidden":["a/a","c/c"]}}""", patch.body?.utf8())
        assertEquals(3, server.requestCount)
        server.close()
    }

    @Test
    fun aMemberSavesOnlyTheirOwnDefaults() = runBlocking {
        val server = MockWebServer()
        server.start()
        server.enqueue(MockResponse(body = "{}"))
        ConclaveClient(server.url("/").toString(), "tok").updateMe(MePatch(reviewer = "openai/gpt-5", memory = MemberMemory(injectLimit = 6)))
        val r = server.takeRequest()
        assertEquals("PATCH", r.method)
        assertEquals("/api/me", r.url.encodedPath)
        assertEquals("""{"reviewer":"openai/gpt-5","memory":{"injectLimit":6}}""", r.body?.utf8())
        server.close()
    }
}
