package dev.conclave.client

import dev.conclave.client.logic.QuietRowFit
import kotlin.test.Test
import kotlin.test.assertEquals

/** How far the composer's quiet row compacts to stay on one line (logic/QuietRowFit.kt). */
class QuietRowFitTest {
    // The owner's row in dp, one width per level: Bypass, "conclave · conclave (hub)", "budget 97% +2",
    // "Opus 5.5 High", Options, ring; then Options as an icon, "97%", "conclave", the red shield.
    private val owner = listOf(627, 591, 519, 406, 372)

    // the room the row gets: the screen less the composer's 12dp sides and 4dp start
    private fun room(screen: Int) = screen - 28

    @Test
    fun phone360TruncatesTheModel() {
        assertEquals(QuietRowFit.MODEL_SHORT, QuietRowFit.level(owner, room(360)))
    }

    @Test
    fun phone390() {
        assertEquals(QuietRowFit.MODEL_SHORT, QuietRowFit.level(owner, room(390)))
        // a few dp less (another font): the red shield is enough, the model keeps its words
        assertEquals(QuietRowFit.BYPASS_ICON, QuietRowFit.level(owner.map { it - 12 }, room(390)))
    }

    @Test
    fun tablet600ShortensOnlyOptionsAndLimits() {
        assertEquals(QuietRowFit.LIMITS_SHORT, QuietRowFit.level(owner, room(600)))
    }

    @Test
    fun fullWordsWhenTheyFit() {
        assertEquals(QuietRowFit.FULL, QuietRowFit.level(owner, 800))
        // exactly full still fits
        assertEquals(QuietRowFit.FULL, QuietRowFit.level(owner, 627))
        assertEquals(QuietRowFit.OPTIONS_ICON, QuietRowFit.level(owner, 626))
    }

    @Test
    fun theOrderNeverSkipsALevel() {
        assertEquals(QuietRowFit.PLACE_SHORT, QuietRowFit.level(owner, 406))
        assertEquals(QuietRowFit.BYPASS_ICON, QuietRowFit.level(owner, 405))
        assertEquals(QuietRowFit.MODEL_SHORT, QuietRowFit.level(emptyList(), 360))
    }
}
