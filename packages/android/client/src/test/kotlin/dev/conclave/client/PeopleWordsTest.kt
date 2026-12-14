package dev.conclave.client

import dev.conclave.client.logic.PeopleWords
import dev.conclave.client.logic.PeopleWords.Access
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.AccountUsage
import dev.conclave.client.model.DeviceUpdate
import dev.conclave.client.model.Person
import dev.conclave.client.model.PersonSpend
import dev.conclave.client.model.ProviderGrant
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.UsagePeriod
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Settings, People and Your account, and Devices' lines, in the web's words (people.tsx, lib/updates.ts). */
class PeopleWordsTest {
    @Test
    fun signInNames() {
        assertNull(PeopleWords.nameProblem("dee"))
        assertNull(PeopleWords.nameProblem(""))
        assertEquals("One word, with no spaces.", PeopleWords.nameProblem("dee o"))
        assertEquals("At most 40 characters.", PeopleWords.nameProblem("a".repeat(41)))
        assertEquals("Use letters, digits, dots, dashes or underscores, starting with a letter or digit.", PeopleWords.nameProblem("-dee"))
    }

    @Test
    fun displayNames() {
        assertEquals("Dee Okafor", PeopleWords.tidyDisplayName("  Dee   Okafor "))
        assertNull(PeopleWords.displayNameProblem("Dee O'Kafor"))
        assertNull(PeopleWords.displayNameProblem("José"))
        assertEquals("Use letters, digits, spaces and common punctuation in a display name.", PeopleWords.displayNameProblem("..."))
        assertEquals("A display name has at most 60 characters.", PeopleWords.displayNameProblem("a".repeat(61)))
        assertTrue(PeopleWords.passwordOk("123456789012"))
        assertFalse(PeopleWords.passwordOk("12345678901"))
    }

    @Test
    fun personLines() {
        val p = Person(id = "dee", name = "dee", email = "d@x", inviteExpiresAt = 5, devices = 1, apps = 2, spend = listOf(PersonSpend("anthropic", "Anthropic", 5.0, 1.2)))
        assertEquals("Signs in as dee · d@x · Invite open until D5 · 1 device, 2 apps", PeopleWords.personLine(p) { "D$it" })
        assertEquals("Anthropic $1.20 of $5.00 this month", PeopleWords.spendWords(p))
        assertEquals("No access to the hub's keys", PeopleWords.spendWords(p.copy(spend = emptyList())))
        assertEquals("Signs in as kai · 0 devices, 0 apps", PeopleWords.personLine(Person(id = "owner", name = "kai", role = "owner")) { "" })
        assertEquals("dee", PeopleWords.called(p))
        assertEquals("Dee", PeopleWords.called(p.copy(displayName = " Dee ")))
    }

    @Test
    fun usage() {
        val u = AccountUsage(UsagePeriod(0, 12_300, 0.4), UsagePeriod(0, 1_500, 0.004))
        assertEquals("This week 12K tokens, $0.40 · this month 1.5K tokens, <$0.01", PeopleWords.usageLine(u))
        assertEquals("3.4M", PeopleWords.compact(3_400_000))
        assertEquals("1M", PeopleWords.compact(999_950))
        assertEquals("$0", PeopleWords.usd(0.0))
    }

    @Test
    fun grants() {
        val g = PeopleWords.grantsOf(mapOf("a" to Access(true, ""), "b" to Access(true, "$5"), "c" to Access(false, "9")))
        assertEquals(mapOf("a" to ProviderGrant(null), "b" to ProviderGrant(5.0)), g.getOrThrow())
        assertEquals("A budget is a number of dollars, 0 or more.", PeopleWords.grantsOf(mapOf("a" to Access(true, "-1"))).exceptionOrNull()?.message)
        val p = Person(id = "dee", providers = mapOf("a" to ProviderGrant(2.5), "gone" to ProviderGrant(null)))
        assertEquals(mapOf("a" to Access(true, "2.5")), PeopleWords.accessOf(p, listOf("a")))
        assertNull(PeopleWords.diskCap("").getOrThrow())
        assertEquals(20.0, PeopleWords.diskCap("20").getOrThrow())
        assertTrue(PeopleWords.diskCap("0").isFailure)
        assertEquals("1.5", PeopleWords.gb(1_610_612_736))
    }

    @Test
    fun runningHere() {
        val s = listOf(
            Session("a", device = "pc", status = SessionStatus.RUNNING),
            Session("b", device = "pc", status = SessionStatus.WAITING_APPROVAL),
            Session("c", device = "pc", status = SessionStatus.IDLE),
            Session("d", device = "pc", status = SessionStatus.RUNNING, archived = true),
            Session("e", device = "local", status = SessionStatus.RUNNING),
        )
        assertEquals(listOf("a", "b"), PeopleWords.runningOn(s, "pc").map { it.id })
    }

    @Test
    fun daemonUpdates() {
        assertNull(PeopleWords.deviceUpdateView(null, true).words)
        val behind = DeviceUpdate("pc", current = "0.4.1", target = "0.4.2", mode = "self", behind = true)
        assertEquals(PeopleWords.UpdateView("Older than the hub. Update to 0.4.2.", StateTone.WARN, true), PeopleWords.deviceUpdateView(behind, true))
        assertEquals(PeopleWords.UpdateView("Older than the hub. Update it when it is online.", StateTone.WARN, false), PeopleWords.deviceUpdateView(behind, false))
        assertEquals("Older than the hub (0.4.2). The desktop app updates it with itself.", PeopleWords.deviceUpdateView(behind.copy(mode = "app"), true).words)
        assertEquals("Updating to 0.4.2.", PeopleWords.deviceUpdateView(behind.copy(state = "sent"), true).words)
        assertEquals(PeopleWords.UpdateView("The update failed.", StateTone.FAULT, true), PeopleWords.deviceUpdateView(behind.copy(state = "failed"), true))
        assertEquals("Updated to 0.4.2.", PeopleWords.deviceUpdateView(behind.copy(behind = false, current = "0.4.2", state = "done"), true).words)
        assertEquals(listOf("~/a", "~/b"), PeopleWords.rootsToSave(listOf("~/a"), " ~/b "))
        assertEquals(listOf("~/a"), PeopleWords.rootsToSave(listOf("~/a"), "~/a"))
    }
}
