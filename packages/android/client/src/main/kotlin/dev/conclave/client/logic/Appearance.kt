package dev.conclave.client.logic

/**
 * Settings, Appearance on this phone (web settings/app.tsx, store/ui.ts):
 * logos, density and reduce motion, kept as the web's wire words.
 */
object Appearance {
    const val BRAND = "brand"
    const val COMPACT = "compact"

    val LOGOS = listOf("brand" to "Brand colors", "mono" to "One color")
    val DENSITIES = listOf("comfortable" to "Comfortable", "compact" to "Compact")
    val MOTIONS = listOf("system" to "System", "reduce" to "On", "full" to "Off")

    /** Compact: the whole app's text a step smaller (web 14px body to 13px). */
    const val COMPACT_SCALE = 13f / 14f

    fun fontScale(density: String, system: Float): Float = if (density == COMPACT) system * COMPACT_SCALE else system

    /** Reduce motion: On always, Off never, System as the phone's "Remove animations". */
    fun reduced(motion: String, system: Boolean): Boolean = when (motion) {
        "reduce" -> true
        "full" -> false
        else -> system
    }

    /** The label of [value] in [options], or the first one's for a value this version does not know. */
    fun label(options: List<Pair<String, String>>, value: String): String = (options.firstOrNull { it.first == value } ?: options.first()).second

    /**
     * Brand colors of the makers that publish one (@lobehub/icons *-color, as
     * the iPad's AppearanceWords.brandColors); the rest stay in the text's color.
     */
    fun brandColor(id: LogoId): Long? = when (id) {
        LogoId.CLAUDE, LogoId.ANTHROPIC, LogoId.CLAUDE_CODE -> 0xFFD97757
        LogoId.GEMINI, LogoId.GOOGLE, LogoId.GEMINI_CLI -> 0xFF3186FF
        LogoId.DEEPSEEK -> 0xFF4D6BFE
        LogoId.QWEN -> 0xFF6F69F7
        LogoId.MISTRAL -> 0xFFFA500F
        LogoId.LLAMA -> 0xFF0082FB
        else -> null
    }
}
