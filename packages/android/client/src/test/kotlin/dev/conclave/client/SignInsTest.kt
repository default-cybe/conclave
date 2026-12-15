package dev.conclave.client

import dev.conclave.client.logic.SignIns
import dev.conclave.client.model.AppDto
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Your account, Signed in and Accounts on this phone (web signedin.tsx, lib/people.ts savedAccounts). */
class SignInsTest {
    private val kai = SignIns.Saved("https://hub.example", hubName = "homelab", token = "t1", accountId = "owner", accountName = "Kai")
    private val dee = SignIns.Saved("https://hub.example/", hubName = "homelab", token = "t2", accountId = "dee", accountName = "dee")

    @Test
    fun keptOncePerHubAndPerson() {
        var list = SignIns.keep(emptyList(), kai)
        list = SignIns.keep(list, dee)
        assertEquals(listOf("dee", "owner"), list.map { it.accountId })
        // the same person signs in again: replaced, newest first
        list = SignIns.keep(list, kai.copy(token = "t3"))
        assertEquals(listOf("t3", "t2"), list.map { it.token })
        assertEquals(list, SignIns.decode(SignIns.encode(list)))
        assertTrue(SignIns.decode("not json").isEmpty())
        assertEquals("Kai on homelab", SignIns.label(kai))
        assertEquals("hub.example", SignIns.label(kai.copy(hubName = null, accountName = null)))
    }

    @Test
    fun signedInApps() {
        val apps = listOf(
            AppDto("a", "Pixel", platform = "android", createdAt = 1, lastSeenAt = 5),
            AppDto("b", "Chrome", platform = "web", createdAt = 1, lastSeenAt = 9),
            AppDto("c", "old", platform = "ios", createdAt = 1, revoked = true),
            AppDto("d", "cli", platform = "linux", createdAt = 1, online = true),
        )
        assertEquals(listOf("d", "b", "a"), SignIns.signedIn(apps).map { it.id })
        assertEquals("Terminal on Linux, online", SignIns.line(apps[3]) { "" })
        assertEquals("Browser, last seen 2h ago", SignIns.line(apps[1]) { "2h ago" })
        assertEquals("iPhone", SignIns.kind(apps[2]))
    }
}
