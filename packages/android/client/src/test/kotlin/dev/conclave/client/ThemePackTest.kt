package dev.conclave.client

import dev.conclave.client.logic.NextLook
import dev.conclave.client.logic.Progress
import dev.conclave.client.logic.ThemePack
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.NextPrefs
import kotlinx.serialization.json.JsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ThemePackTest {
    private val body = """
        {"theme":{},"rev":"abc123def456","warnings":[],
         "native":{"schema":1,"id":"kai-night","name":"Kai night","extends":"black",
           "colors":{"light":{"page":"#fdf9fdff"},"dark":{"page":"#1a1220ff","base":"#f08be0ff"}},
           "shape":{"radius":{"composer":14,"send":10},"border":{"composer":1}},
           "space":{"density":"compact","rowTouch":44},
           "fonts":{"faces":[{"family":"Literata","src":["fonts/L.woff2","fonts/L.ttf"],"weight":"200 900"}],"roles":{"ui":{"family":"Source Sans 3"},"reading":{"family":"Literata"}}},
           "type":{"meta":{"size":12.5,"line":17,"phoneSize":13,"phoneLine":18}},
           "slots":{"composer.card.right":["mic","send"],"composer.bottom.right":["options","preview"]},
           "motion":{"use":{"message.arrive":"none"}},"icons":{"map":{}},"panels":[],"future":{"x":1}}}
    """.trimIndent()

    @Test
    fun readsNativeAndIgnoresTheRest() {
        val p = assertNotNull(ThemePack.fromResponse(ConclaveJson.decodeFromString(JsonObject.serializer(), body)))
        assertEquals("kai-night", p.id)
        assertEquals("abc123def456", p.rev)
        assertEquals("#1a1220ff", p.colors.dark["page"])
        assertEquals(14f, p.shape.radius["composer"])
        assertEquals(44f, p.space.rowTouch)
        assertEquals(13f, p.type["meta"]?.phoneSize)
        assertEquals("fonts/L.ttf", ThemePack.fontFile(p, "Literata", 400))
        assertNull(ThemePack.fontFile(p, "Literata", 400, italic = true))
    }

    @Test
    fun invalidPackIsNull() {
        assertNull(ThemePack.fromResponse(ConclaveJson.decodeFromString(JsonObject.serializer(), """{"theme":{},"resolved":null,"native":null,"errors":[]}""")))
    }

    @Test
    fun hexToArgb() {
        assertEquals(0xFF1A1220L, ThemePack.argb("#1a1220ff"))
        assertEquals(0x801A1220L, ThemePack.argb("#1a122080"))
        assertEquals(0xFF1A1220L, ThemePack.argb("#1a1220"))
        assertEquals(0xFFFFFFFFL, ThemePack.argb("#fff"))
        assertNull(ThemePack.argb("oklch(0.5 0.1 200)"))
    }

    @Test
    fun composerSlotsKeepEssentials() {
        val d = ThemePack.composer(null)
        assertEquals(listOf("plus", "model"), d[ThemePack.CARD_LEFT])
        assertEquals(listOf("edits", "usage"), d[ThemePack.BOTTOM_LEFT])
        assertEquals(listOf("options", "context"), d[ThemePack.BOTTOM_RIGHT]?.takeLast(2))
        val p = ThemePack.fromResponse(ConclaveJson.decodeFromString(JsonObject.serializer(), body))
        val s = ThemePack.composer(p)
        // the pack's order; unknown "preview" skipped; plus, model, edits and talk come back
        assertEquals(listOf("mic", "send"), s[ThemePack.CARD_RIGHT])
        assertEquals(listOf("options", "talk"), s[ThemePack.BOTTOM_RIGHT])
        assertEquals(listOf("plus", "model"), s[ThemePack.CARD_LEFT])
        assertEquals("edits", s[ThemePack.BOTTOM_LEFT]?.first())
        // an id in two slots stays in the first
        val dup = p!!.copy(slots = mapOf(ThemePack.CARD_LEFT to listOf("plus", "send", "model"), ThemePack.CARD_RIGHT to listOf("send")))
        val t = ThemePack.composer(dup)
        assertEquals(listOf("plus", "send", "model"), t[ThemePack.CARD_LEFT])
        assertEquals(emptyList(), t[ThemePack.CARD_RIGHT])
    }

    @Test
    fun cacheIsPerHub() {
        val p = ThemePack.fromResponse(ConclaveJson.decodeFromString(JsonObject.serializer(), body))
        val v = ThemePack.cache("https://hub", p)
        assertEquals(p, ThemePack.fromCache(v, "https://hub"))
        assertNull(ThemePack.fromCache(v, "https://other"))
        assertNull(ThemePack.fromCache("junk", "https://hub"))
    }

    @Test
    fun packIdFallsBackToPalette() {
        assertEquals("magenta", ThemePack.idOf(NextPrefs(theme = "magenta")))
        assertEquals("kai-night", ThemePack.idOf(NextPrefs(theme = "black", pack = "kai-night")))
    }

    @Test
    fun themesUpdatedEvent() {
        val e = ConclaveJson.decodeFromString(EngineEvent.serializer(), """{"type":"themes.updated","accountId":"a","ids":["kai-night"],"rev":"x"}""")
        assertEquals(listOf("kai-night"), (e as EngineEvent.ThemesUpdated).ids)
    }

    @Test
    fun usageShort() {
        assertEquals("62% left", NextLook.usageShort(NextLook.Usage("Claude", 62, null, 0)))
        assertEquals("Limit reached", NextLook.usageShort(NextLook.Usage("Claude", 0, null, 0)))
        assertEquals("Usage unknown", NextLook.usageShort(NextLook.Usage("Claude", null, null, 0)))
    }

    // ---- progress (web features/next/chat/progress.ts, same cases) ----

    @Test
    fun progressBytes() {
        val p = assertNotNull(Progress.parse("Downloading model\n 318/640 MB  21.0 MB/s"))
        assertTrue(p.bytes)
        assertEquals(318e6, p.done)
        assertEquals(640e6, p.total)
        assertEquals(21e6, p.rate)
        assertEquals(49, Progress.percent(p))
        assertEquals("318 MB / 640 MB", Progress.amount(p))
        val q = assertNotNull(Progress.parse("got 1.5 GiB of 3 GiB"))
        assertEquals(1.5 * 1024 * 1024 * 1024, q.done)
    }

    @Test
    fun progressCounts() {
        assertEquals(12.0, Progress.parse("[12/40] Compiling foo")?.done)
        assertEquals(40.0, Progress.parse("copied 12 of 40 files")?.total)
        assertNull(Progress.parse("50% done"))
        assertNull(Progress.parse("41/40"))
        assertNull(Progress.parse("see src/main/foo"))
        // \r redraws: the newest wins
        assertEquals(30.0, Progress.parse("10/100 MB\r20/100 MB\r30/100 MB")?.done?.div(1e6))
    }

    @Test
    fun progressVerb() {
        assertEquals("Downloading", Progress.verb("curl -O https://x"))
        assertEquals("Copying", Progress.verb("rsync -a a b"))
        assertEquals("Installing", Progress.verb("bun install"))
        assertEquals("Unpacking", Progress.verb("tar xf a.tar"))
        assertEquals("Working", Progress.verb(null))
    }
}
