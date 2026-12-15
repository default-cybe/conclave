package dev.conclave.client

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** Shared chats and import offers: the calls the side panel and the Inbox make, as the hub takes them. */
class SharedChatsTest {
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

    private fun client() = ConclaveClient(server.url("/").toString(), "tok")

    // Accept joins, then the lists are read again: the invite is gone and the chat is shared
    @Test
    fun acceptingAnInviteJoinsTheChat() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = """[{"chatId":"x","title":"Trip","owner":"Maya","access":"viewer","history":"all"}]"""))
        assertEquals(listOf("x"), c.chatInvites().map { it.chatId })
        assertEquals("/api/chats/invites", server.takeRequest().url.encodedPath)

        server.enqueue(MockResponse(code = 204))
        c.acceptChatInvite("x")
        val accept = server.takeRequest()
        assertEquals("POST", accept.method)
        assertEquals("/api/chats/invites/x/accept", accept.url.encodedPath)

        server.enqueue(MockResponse(body = """[{"chatId":"x","title":"Trip","owner":"Maya","access":"viewer"}]"""))
        val shared = c.sharedChats()
        assertEquals("/api/chats/shared", server.takeRequest().url.encodedPath)
        assertEquals("viewer", shared.single().access)

        server.enqueue(MockResponse(code = 204))
        c.declineChatInvite("y")
        assertEquals("/api/chats/invites/y/decline", server.takeRequest().url.encodedPath)
    }

    // Not now in the Inbox closes the offer on the hub
    @Test
    fun dismissingAnImportOffer() = runBlocking {
        server.enqueue(MockResponse(body = """[{"device":"studio","deviceName":"Studio","chats":12,"text":"Found 12 chats"}]"""))
        val c = client()
        assertEquals(12, c.importOffers().single().chats)
        assertEquals("/api/import/offers", server.takeRequest().url.encodedPath)
        server.enqueue(MockResponse(code = 204))
        c.dismissImportOffer("studio")
        val r = server.takeRequest()
        assertEquals("POST", r.method)
        assertEquals("/api/import/offers/studio/dismiss", r.url.encodedPath)
    }
}
