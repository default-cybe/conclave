package dev.conclave.client

import dev.conclave.client.logic.Appearance
import dev.conclave.client.logic.LogoId
import dev.conclave.client.model.DeviceUpdates
import dev.conclave.client.model.Me
import dev.conclave.client.model.Person
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Settings, Appearance on Android (web settings/app.tsx) and the account and device wire shapes it reads. */
class AppearanceTest {
    @Test
    fun reduceMotionOnOffAndSystem() {
        assertTrue(Appearance.reduced("reduce", system = false))
        assertFalse(Appearance.reduced("full", system = true))
        assertTrue(Appearance.reduced("system", system = true))
        assertFalse(Appearance.reduced("system", system = false))
        // a value this version does not know follows the phone
        assertTrue(Appearance.reduced("??", system = true))
    }

    @Test
    fun compactIsAStepSmaller() {
        assertEquals(1.2f, Appearance.fontScale("comfortable", 1.2f))
        assertEquals(1.2f * 13f / 14f, Appearance.fontScale("compact", 1.2f))
    }

    @Test
    fun labelsUseTheWebWords() {
        assertEquals("On", Appearance.label(Appearance.MOTIONS, "reduce"))
        assertEquals("One color", Appearance.label(Appearance.LOGOS, "mono"))
        assertEquals("Brand colors", Appearance.label(Appearance.LOGOS, "unknown"))
    }

    @Test
    fun brandColorsOnlyForMakersThatPublishOne() {
        assertEquals(0xFFD97757, Appearance.brandColor(LogoId.CLAUDE))
        assertEquals(0xFF3186FF, Appearance.brandColor(LogoId.GOOGLE))
        assertNull(Appearance.brandColor(LogoId.GPT))
    }

    @Test
    fun accountAndDeviceShapesDecode() {
        val me = ConclaveJson.decodeFromString(Me.serializer(), """{"id":"acc_1","name":"dee","displayName":"Dee Okafor","role":"member","avatarVersion":3,"disk":{"usedBytes":10,"limitBytes":20}}""")
        assertEquals("Dee Okafor", me.displayName)
        assertEquals(3L, me.avatarVersion)
        val p = ConclaveJson.decodeFromString(Person.serializer(), """{"id":"acc_1","name":"dee","role":"member","createdAt":1,"devices":2,"apps":1,"providers":{"anthropic":{"monthlyUsd":20}},"spend":[{"provider":"anthropic","name":"Anthropic","spentUsd":4.2}]}""")
        assertEquals(20.0, p.providers["anthropic"]?.monthlyUsd)
        assertEquals(4.2, p.spend.single().spentUsd)
        val u = ConclaveJson.decodeFromString(DeviceUpdates.serializer(), """{"devices":[{"deviceId":"d1","target":"0.4.132","behind":true}]}""")
        assertTrue(u.devices.single().behind)
    }
}
