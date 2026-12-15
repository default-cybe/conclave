package dev.conclave.client

import dev.conclave.client.logic.RoutineDraft
import dev.conclave.client.model.Routine
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class RoutineDraftTest {
    private val saved = RoutineDraft(name = "Disk", prompt = "Check", model = "anthropic/claude-x", device = "pve", cwd = "~/src", timezone = "Europe/Berlin", timeoutText = "20", costText = "2")

    @Test
    fun aFractionalTimeoutDecodesAndSavesBack() {
        // the hub takes any number above 0 (core scheduler/routines.ts cleanExtra): one 0.5 must not break the whole list
        val list = ConclaveJson.decodeFromString(ListSerializer(Routine.serializer()), """[{"id":"rt_a","name":"a","timeoutMin":0.5},{"id":"rt_b","name":"b","timeoutMin":20}]""")
        assertEquals(listOf("rt_a", "rt_b"), list.map { it.id })
        val d = RoutineDraft.of(list[0])
        assertEquals("0.5", d.timeoutText)
        assertEquals(JsonPrimitive(0.5), d.body("0 7 * * *")["timeoutMin"])
        assertEquals("20", RoutineDraft.of(list[1]).timeoutText)
    }

    @Test
    fun clearedOverridesGoAsBlankSoTheHubDropsThem() {
        val body = saved.copy(model = null, device = null, cwd = " ", timezone = null).body("0 7 * * *")
        for (k in listOf("model", "device", "cwd", "timezone")) assertEquals(JsonPrimitive(""), body[k], k)
        val kept = saved.body("0 7 * * *")
        assertEquals(JsonPrimitive("anthropic/claude-x"), kept["model"])
        assertEquals(JsonPrimitive("~/src"), kept["cwd"])
    }

    @Test
    fun anInvalidLimitBlocksTheSaveAndOnlyABlankOneClears() {
        assertNotNull(saved.copy(costText = "1..5").limitError())
        assertNotNull(saved.copy(costText = "0").limitError())
        assertNotNull(saved.copy(timeoutText = ".").limitError())
        assertNull(saved.limitError())
        assertNull(saved.copy(costText = "", timeoutText = "").limitError())
        val cleared = saved.copy(costText = "", timeoutText = "").body("0 7 * * *")
        assertEquals(JsonNull, cleared["maxCostUsd"])
        assertEquals(JsonNull, cleared["timeoutMin"])
        assertEquals(JsonPrimitive(1.5), saved.copy(costText = "1.5").body("0 7 * * *")["maxCostUsd"])
    }
}
