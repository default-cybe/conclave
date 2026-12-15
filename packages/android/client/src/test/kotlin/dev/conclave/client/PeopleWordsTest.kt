package dev.conclave.client

import dev.conclave.client.logic.ImportWords
import dev.conclave.client.logic.PeopleWords
import dev.conclave.client.logic.PeopleWords.Access
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.AccountUsage
import dev.conclave.client.model.Device
import dev.conclave.client.model.DeviceUpdate
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.MachineInfo
import dev.conclave.client.model.Person
import dev.conclave.client.model.PersonSpend
import dev.conclave.client.model.ProviderGrant
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.UsagePeriod
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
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

    @Test
    fun pictureReadStopsPastTheCap() {
        val ok = ByteArray(PeopleWords.AVATAR_MAX) { 1 }
        assertEquals(PeopleWords.AVATAR_MAX, PeopleWords.readAvatar(ok.inputStream()).size)
        // a huge file: only the cap plus one byte is read before it fails
        var read = 0L
        val endless = object : java.io.InputStream() {
            override fun read(): Int = 1.also { read++ }
            override fun read(b: ByteArray, off: Int, len: Int): Int = len.also { read += it }
        }
        val e = assertFailsWith<IllegalArgumentException> { PeopleWords.readAvatar(endless) }
        assertEquals("A picture is 512 KB at most.", e.message)
        assertEquals(PeopleWords.AVATAR_MAX + 1L, read)
    }

    @Test
    fun pictureDecodesSmall() {
        // a 44 dp avatar at 3x is 132 px: a 4000 px square decodes at 1/16 (250 px), not full size
        assertEquals(16, PeopleWords.sampleSize(4000, 4000, 132))
        assertEquals(1, PeopleWords.sampleSize(100, 100, 132))
        // a thin strip a few KB long still stays under the pixel cap
        val s = PeopleWords.sampleSize(60_000, 200, 132)
        assertTrue((60_000L / s) * (200 / s) <= PeopleWords.AVATAR_MAX_PIXELS)
        assertEquals(1, PeopleWords.sampleSize(0, 0, 132))
        // a zero target counts as 1 px and still ends
        assertEquals(8, PeopleWords.sampleSize(10, 10, 0))
    }

    @Test
    fun pairedThenLiveOfferOpensImportOnIt() {
        // studio pairs while Devices is open: device.updated, then the hub's import.offer
        var devices = listOf(Device("pc", "arch-desktop", online = true, info = MachineInfo(platform = "linux", clis = mapOf("claude" to "1"))))
        val paired = Frame.parse("""{"type":"device.updated","seq":1,"ts":1,"device":{"id":"studio","name":"studio","online":true,"info":{"platform":"darwin","clis":{"codex":"1"}}}}""")
        val d = ((paired as Frame.Event).envelope.event as EngineEvent.DeviceUpdated).device
        devices = devices.filterNot { it.id == d.id } + d
        val offered = Frame.parse("""{"type":"import.offer","seq":2,"ts":2,"accountId":"owner","device":"studio","offer":{"device":"studio","deviceName":"studio","chats":12,"text":"Found 12 chats from Codex on studio. Import them?","createdAt":2}}""")
        val e = (offered as Frame.Event).envelope.event as EngineEvent.ImportOffered
        var offers = ImportWords.withOffer(emptyMap(), e)
        assertEquals("Found 12 chats from Codex on studio. Import them?", offers["studio"]?.text)
        // Import on the card opens Import past chats on studio, not the default computer
        val scan = ImportWords.scanDevices(devices)
        assertEquals("pc", ImportWords.defaultDevice(scan))
        assertEquals("studio", ImportWords.startDevice("studio", scan))
        assertEquals("pc", ImportWords.startDevice(null, scan))
        // closed elsewhere (Not now on the web, or imported): the card leaves
        val closed = Frame.parse("""{"type":"import.offer","seq":3,"ts":3,"accountId":"owner","device":"studio"}""")
        offers = ImportWords.withOffer(offers, (closed as Frame.Event).envelope.event as EngineEvent.ImportOffered)
        assertTrue(offers.isEmpty())
    }

    @Test
    fun secretsCopySensitive() {
        // Copy of an invite link, a pairing code or workspace commands marks the clip sensitive (no preview on Android 13+)
        val ui = java.io.File("../app/src/main/kotlin/dev/conclave/app/ui")
        val helper = ui.resolve("friends/FriendsScreen.kt").readText()
        assertTrue("fun copySecret(" in helper && "android.content.extra.IS_SENSITIVE" in helper)
        for (f in listOf("settings/PeopleScreen.kt", "devices/PairSheet.kt")) {
            val text = ui.resolve(f).readText()
            assertTrue("copySecret(" in text, f)
            assertFalse("newPlainText" in text || "copyText(" in text, f)
        }
    }
}
