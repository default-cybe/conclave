package dev.conclave.client

import dev.conclave.client.logic.NextLook
import dev.conclave.client.model.ChatFolder
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Me
import dev.conclave.client.model.MePatch
import dev.conclave.client.model.MePreferences
import dev.conclave.client.model.NextPrefs
import dev.conclave.client.model.Session
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NextLookTest {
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

    private fun client() = ConclaveClient(server.url("/").toString(), "secret-token")

    @Test
    fun onlyTheGrantedOwnerWhoChoseNextSeesIt() {
        val next = MePreferences(next = NextPrefs(look = "next", theme = "lichen", adaptive = true))
        // a member, or an owner without ui.next: the hub sends no next flag, so Classic even with saved prefs
        assertNull(NextLook.shown(Me(role = "member", preferences = next)))
        assertNull(NextLook.shown(Me(preferences = next)))
        assertFalse(NextLook.allowed(null))
        // the owner with the flag who chose Classic
        assertNull(NextLook.shown(Me(next = true)))
        assertEquals(NextLook.Shown("lichen", true), NextLook.shown(Me(next = true, preferences = next)))
        // an unknown palette falls back to Orbit
        assertEquals("orbit", NextLook.shown(Me(next = true, preferences = MePreferences(next = NextPrefs(look = "next", theme = "neon"))))?.palette)
    }

    @Test
    fun meDecodesTheFlagAndAMemberDecodesWithout() {
        val owner = ConclaveJson.decodeFromString(Me.serializer(), """{"id":"owner","role":"owner","next":true,"preferences":{"next":{"look":"next","theme":"bindery","adaptive":false,"pet":"on","petHidden":[]}}}""")
        assertTrue(NextLook.allowed(owner))
        assertEquals("bindery", NextLook.shown(owner)?.palette)
        val member = ConclaveJson.decodeFromString(Me.serializer(), """{"id":"m1","role":"member","preferences":{}}""")
        assertFalse(NextLook.allowed(member))
    }

    @Test
    fun aPatchWithoutNextLeavesItOut() {
        val plain = ConclaveJson.encodeToString(MePatch.serializer(), MePatch(pinnedModels = listOf("a/b")))
        assertFalse("next" in plain)
        val next = ConclaveJson.encodeToString(MePatch.serializer(), MePatch(next = NextPrefs(look = "next")))
        assertTrue(""""look":"next"""" in next)
    }

    @Test
    fun theCacheBelongsToOneHub() {
        val s = NextLook.Shown("cyanotype", true)
        val v = NextLook.cache("https://hub.example:7777", s)
        assertEquals(s, NextLook.fromCache(v, "https://hub.example:7777"))
        assertNull(NextLook.fromCache(v, "https://other.example"))
        assertNull(NextLook.fromCache(v, null))
        assertNull(NextLook.cache("https://hub.example", null))
    }

    @Test
    fun foldersMoveChatsAndHideThemFromTheOtherGroups() {
        val list = listOf(ChatFolder("a", "Work", sessions = listOf("s1")), ChatFolder("b", "Home", sessions = listOf("s2")))
        val moved = NextLook.movedTo(list, "s1", "b")
        assertEquals(emptyList(), moved[0].sessions)
        assertEquals(listOf("s1", "s2"), moved[1].sessions)
        assertEquals(setOf("s1", "s2"), NextLook.filed(moved))
        assertEquals("b", NextLook.folderOf(moved, "s1")?.id)
        assertEquals(emptySet(), NextLook.filed(NextLook.movedTo(moved, "s1", null) .let { NextLook.movedTo(it, "s2", null) }))
        assertEquals(listOf("b", "a", "c"), NextLook.nudged(listOf("a", "b", "c"), "a", 1))
        assertEquals(listOf("a", "b", "c"), NextLook.nudged(listOf("a", "b", "c"), "a", -1))
        val rows = NextLook.rows(ChatFolder("a", "Work", sessions = listOf("x", "s1", "s2", "gone")), listOf(Session("s1", updatedAt = 1), Session("s2", updatedAt = 5), Session("x", archived = true)))
        assertEquals(listOf("s2", "s1"), rows.map { it.id })
    }

    @Test
    fun folderCallsUseTheHubRoutes() = runBlocking {
        server.enqueue(MockResponse(body = """[{"id":"f1","name":"Work","color":"teal","position":0,"createdAt":1,"updatedAt":1,"sessions":["s1"]}]"""))
        assertEquals(listOf("s1"), client().chatFolders().single().sessions)
        assertEquals("/api/chat-folders", server.takeRequest().url.encodedPath)

        server.enqueue(MockResponse(body = """[]"""))
        client().fileChat("s1", null)
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertEquals("/api/chat-folders/items/s1", put.url.encodedPath)
        assertEquals("""{"folderId":null}""", put.body?.utf8())

        server.enqueue(MockResponse(body = """[]"""))
        client().orderChatFolders(listOf("b", "a"))
        assertEquals("""{"ids":["b","a"]}""", server.takeRequest().body?.utf8())
    }

    @Test
    fun theFoldersEventDecodes() {
        val e = ConclaveJson.decodeFromString(EngineEvent.serializer(), """{"type":"chatfolders.updated","accountId":"owner","folders":[{"id":"f1","name":"Work"}]}""")
        assertTrue(e is EngineEvent.ChatFoldersUpdated)
        assertEquals("Work", (e as EngineEvent.ChatFoldersUpdated).folders.single().name)
    }
}
