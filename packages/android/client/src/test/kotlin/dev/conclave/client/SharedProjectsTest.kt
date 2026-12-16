package dev.conclave.client

import dev.conclave.client.logic.Loaded
import dev.conclave.client.logic.SharedProjectWords
import dev.conclave.client.model.Session
import dev.conclave.client.model.SharedProjectDto
import kotlinx.serialization.builtins.ListSerializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Shared projects: list order, words, repo parsing and the item lines, as the web's lib/sharedProjects.ts and the iPad's SharedProjectsTests. */
class SharedProjectsTest {
    @Test
    fun `order words and lines`() {
        val json = """[{"id":"a","name":"Old","role":"member","state":"ended","owner":{"name":"Maya"},"updatedAt":9},{"id":"b","name":"Mine","role":"owner","state":"active","owner":{"name":"Kai","you":true},"members":[{"fingerprint":"me","name":"Kai","role":"owner","you":true},{"fingerprint":"s","name":"Sam","friendId":"f2"},{"fingerprint":"r","name":"Ria","state":"invited"}],"updatedAt":5},{"id":"c","name":"Invite","state":"invited","owner":{"name":"Jon"},"updatedAt":1},{"id":"d","name":"New","state":"active","unread":3,"owner":{"name":"Jon"},"updatedAt":2}]"""
        val list = ConclaveJson.decodeFromString(ListSerializer(SharedProjectDto.serializer()), json)
        assertEquals(listOf("c", "d", "b", "a"), SharedProjectWords.ordered(list).map { it.id })
        assertEquals("3 new", SharedProjectWords.word(list[3]).first)
        assertEquals("Yours", SharedProjectWords.word(list[1]).first)
        assertEquals("Ended", SharedProjectWords.word(list[0]).first)
        assertTrue(SharedProjectWords.closed(list[0]))
        assertEquals("You own it. With Sam, 1 invite waiting.", SharedProjectWords.ownerLine(list[1]))
        assertEquals("Jon owns it.", SharedProjectWords.ownerLine(list[3]))
        assertEquals("Member, invited, through the owner", SharedProjectWords.memberLine(list[1].members[2]))
        assertEquals("A, B and C", SharedProjectWords.names(listOf("A", "B", "C")))
        assertEquals("3 new things from members", SharedProjectWords.unreadLine(list[3]))
    }

    @Test
    fun `inbox has invites and unread projects, links open them, share finds the project`() {
        val json = """[{"id":"c","name":"Site","state":"invited","owner":{"name":"Jon","friendId":"f9"},"updatedAt":30},{"id":"d","name":"New","state":"active","unread":120,"owner":{"name":"Jon"},"updatedAt":20},{"id":"e","name":"Read","state":"active","owner":{"name":"Jon"},"updatedAt":10},{"id":"g","name":"Gone","state":"declined","unread":2,"owner":{"name":"Jon"},"updatedAt":40},{"id":"h","name":"Mine","state":"active","localProjectId":"p1","owner":{"name":"Kai","you":true}}]"""
        val list = ConclaveJson.decodeFromString(ListSerializer(SharedProjectDto.serializer()), json)
        val items = dev.conclave.client.logic.FriendWords.inbox(emptyList(), emptyList(), emptyList(), list)
        assertEquals(listOf("project:c", "project:d"), items.map { it.id })
        assertEquals("Invited you to 'Site'", items[0].line)
        assertEquals("Jon", items[0].name)
        assertEquals("f9", items[0].friendId)
        assertEquals("120 new things from members", items[1].line)
        assertEquals(99, items[1].count)
        assertEquals(100, dev.conclave.client.logic.FriendWords.waiting(items))
        assertEquals(dev.conclave.client.logic.DeepLink.SharedProjects(), dev.conclave.client.logic.DeepLink.parse("/projects"))
        assertEquals(dev.conclave.client.logic.DeepLink.SharedProjects("sp 1"), dev.conclave.client.logic.DeepLink.parse("conclave://projects/sp%201"))
        assertEquals(dev.conclave.client.logic.DeepLink.SharedProjects("x"), dev.conclave.client.logic.DeepLink.parse("https://hub.example/projects/x"))
        assertEquals("h", SharedProjectWords.sharedFrom("p1", list)?.id)
        assertNull(SharedProjectWords.sharedFrom("p2", list))
        assertTrue(dev.conclave.client.logic.Palette.pages(owner = false, meetings = false).none { it.first == "projects" })
        assertTrue(dev.conclave.client.logic.Palette.pages(owner = true, meetings = false).any { it.first == "projects" })
    }

    @Test
    fun `new sessions go only while the project is linked`() {
        assertEquals(true, SharedProjectWords.shareNewOnCreate(true, null, "a/b"))
        assertEquals(true, SharedProjectWords.shareNewOnCreate(true, "p1", ""))
        assertNull(SharedProjectWords.shareNewOnCreate(true, null, "  "))
        assertNull(SharedProjectWords.shareNewOnCreate(false, "p1", "a/b"))
    }

    @Test
    fun `chat picker searches before it caps and leaves out friend shares`() {
        val sessions = (1..31).map { Session(id = "s$it", title = "chat $it", updatedAt = 100L - it) } +
            ConclaveJson.decodeFromString(Session.serializer(), """{"id":"f","title":"chat ref","updatedAt":500,"meta":{"friendShare":{"role":"reference"}}}""") +
            Session(id = "sub", title = "chat sub", parentId = "s1", updatedAt = 600) +
            Session(id = "old", title = "chat old", archived = true, updatedAt = 700)
        val all = SharedProjectWords.chatChoices(sessions, "")
        assertEquals(30, all.size)
        assertEquals("s1", all.first().id)
        assertEquals(listOf("s31"), SharedProjectWords.chatChoices(sessions, " CHAT 31 ").map { it.id })
    }

    @Test
    fun `a load that fails says why, and a 404 drops what was shown`() {
        val shown = Loaded<String>().ok("view")
        assertTrue(Loaded<String>().loading)
        assertEquals(Loaded<String>(missing = true), shown.failed(404, "gone"))
        val first = Loaded<String>().failed(500, "down")
        assertEquals("down", first.error)
        assertTrue(!first.loading)
        assertEquals(Loaded("view", error = "down"), shown.failed(500, "down"))
        assertTrue(first.retry().loading)
    }

    @Test
    fun `repo and items`() {
        assertEquals("default-cybe/conclave", SharedProjectWords.repo("https://github.com/default-cybe/conclave.git"))
        assertEquals("a/b", SharedProjectWords.repo("git@github.com:a/b"))
        assertNull(SharedProjectWords.repo("gitlab.com/a/b"))
        assertNull(SharedProjectWords.repo("a/b/c"))
        val p = ConclaveJson.decodeFromString(SharedProjectDto.serializer(), """{"id":"x","name":"X","items":[{"id":"1","kind":"note","text":"old","updatedAt":1},{"id":"2","kind":"note","text":"new","version":3,"authorName":"Sam","updatedAt":5},{"id":"3","kind":"note","deleted":true,"updatedAt":9},{"id":"4","kind":"chat","chat":{"shareId":"s","kind":"session","summary":{"messages":4},"receivedId":"r"},"updatedAt":2}]}""")
        assertEquals(listOf("2", "1"), SharedProjectWords.items(p, "note").map { it.id })
        assertEquals("From Sam's hub, version 3", SharedProjectWords.byLine(p.items[1]))
        assertEquals(4, p.items[3].chat?.summary?.messages)
        assertEquals("2 secrets were taken out before they left your hub.", SharedProjectWords.secrets(2))
    }
}
