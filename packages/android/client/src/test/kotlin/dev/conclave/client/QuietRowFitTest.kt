package dev.conclave.client

import dev.conclave.client.logic.QuietRowFit
import kotlin.test.Test
import kotlin.test.assertEquals

/** When the composer's quiet row splits in two (logic/QuietRowFit.kt). */
class QuietRowFitTest {
    @Test
    fun oneLineWhenBothFit() {
        assertEquals(1, QuietRowFit.lines(left = 200, right = 500, width = 800))
        // exactly full still fits
        assertEquals(1, QuietRowFit.lines(left = 300, right = 500, width = 800))
        assertEquals(1, QuietRowFit.lines(left = 0, right = 900, width = 800))
    }

    @Test
    fun twoLinesOnAPhone() {
        // Bypass + "conclave · conclave (hub)" beside limits + model + Options on a 360dp phone
        assertEquals(2, QuietRowFit.lines(left = 330, right = 340, width = 336))
        assertEquals(2, QuietRowFit.lines(left = 1, right = 800, width = 800))
    }

    @Test
    fun emptyLeftNeverSplits() {
        // a chat with no permission chip: the right side alone, as before
        assertEquals(1, QuietRowFit.lines(left = 0, right = 2000, width = 360))
    }
}
