package dev.conclave.app

import dev.conclave.app.data.AuthState
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

/**
 * The app's screens are keyed on [AuthState.Paired.account] (ui/AppRoot.kt): a switch to another
 * account on the same hub must change it, a new address for the same sign in must not.
 */
class AccountSwitchTest {
    @Test
    fun anotherAccountOnTheSameHubIsAnotherState() {
        val maya = AuthState.Paired("https://hub.example", "home", account = 1)
        val sam = AuthState.Paired("https://hub.example", "home", account = 2)
        assertNotEquals(maya, sam)
    }

    @Test
    fun aNewAddressKeepsTheAccount() {
        val before = AuthState.Paired("https://hub.example", "home", account = 3)
        val moved = before.copy(url = "https://new.example")
        assertEquals(3, moved.account)
        assertEquals("home", moved.hubName)
    }
}
