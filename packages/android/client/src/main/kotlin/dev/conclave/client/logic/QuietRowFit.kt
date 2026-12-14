package dev.conclave.client.logic

/**
 * The composer's quiet row on a narrow screen: always one line. When the
 * full words do not fit, the chips compact step by step until they do:
 * [OPTIONS_ICON] Options becomes an icon, [LIMITS_SHORT] the limits chip
 * shows bars and percent only, [PLACE_SHORT] the folder chip leaves out the
 * hub, [BYPASS_ICON] Bypass becomes a red shield, [MODEL_SHORT] the model
 * chip truncates. Every chip stays visible and tappable.
 */
object QuietRowFit {
    const val FULL = 0
    const val OPTIONS_ICON = 1
    const val LIMITS_SHORT = 2
    const val PLACE_SHORT = 3
    const val BYPASS_ICON = 4
    const val MODEL_SHORT = 5

    /** The levels measured before the model truncates: FULL..BYPASS_ICON. */
    const val MEASURED = MODEL_SHORT

    /**
     * The first level whose row width ([widths], one per level from FULL) fits [available],
     * else [MODEL_SHORT]: then the model chip takes what is left, with a floor.
     */
    fun level(widths: List<Int>, available: Int): Int = widths.indexOfFirst { it <= available }.takeIf { it >= 0 } ?: MODEL_SHORT
}
