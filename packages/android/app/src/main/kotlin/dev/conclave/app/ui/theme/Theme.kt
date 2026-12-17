package dev.conclave.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.conclave.app.R
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.conclave.app.ui.motion.Motion
import dev.conclave.app.ui.motion.rememberSystemReducedMotion
import dev.conclave.client.logic.Appearance
import dev.conclave.client.logic.NativePack
import dev.conclave.client.logic.NextLook
import dev.conclave.client.logic.ThemePack
import dev.conclave.client.logic.TypeStep
import dev.conclave.client.logic.TextSize

/**
 * Conclave color tokens (docs/design/SPEC.md section 3). The values are the
 * sRGB equivalents of the OKLCH tokens in packages/web/src/styles/index.css,
 * so the app and the web app share one palette.
 *
 * Color means one thing each: [signal] is live work, focus and the brand;
 * [warn] is something waiting on the owner or a limit at 70%; [ok] is healthy;
 * [fault] is failed or a limit at 90%. Neutrals carry the rest.
 */
@Immutable
data class ConclaveColors(
    val dark: Boolean,
    /** Page surface. */
    val bg: Color,
    /** Inputs, code, composer. */
    val bgSunk: Color,
    /** Approval card, menus, dialogs, sheets, selected row. */
    val bgRaise: Color,
    /** Row and quiet button hover or press. */
    val bgHover: Color,
    /** Row and column rules. */
    val rule: Color,
    /** Section heading rule, box borders, outline buttons. */
    val rule2: Color,
    /** Input and checkbox borders. */
    val edge: Color,
    /** Primary text. */
    val fg: Color,
    /** Secondary text. */
    val fg2: Color,
    /** Metadata, labels, hints. */
    val fg3: Color,
    /**
     * Icons, rules and separators. Never words: at 3.2:1 it is under the
     * 4.5:1 text needs, so placeholders and disabled labels are [fg3].
     */
    val fg4: Color,
    val signal: Color,
    val signalDim: Color,
    val ok: Color,
    val warn: Color,
    val fault: Color,
    val addBg: Color,
    val delBg: Color,
    val meterOff: Color,
    val meterOn: Color,
    val waveInk: Color,
    val waveHot: Color,
    val scrim: Color,
    val synKw: Color,
    val synStr: Color,
    val synNum: Color,
    val synType: Color,
) {
    /** The phone's second surface (MOBILE-V2): your bubbles, the composer, a filled chip. */
    val surface2: Color get() = bgHover

    /** Primary button fill: neutral ink, never violet. */
    val solid: Color get() = fg

    /** Primary button text. */
    val solidFg: Color get() = bg
}

val DarkTokens = ConclaveColors(
    dark = true,
    bg = Color(0xFF0E0E10),
    bgSunk = Color(0xFF08080B),
    bgRaise = Color(0xFF151518),
    bgHover = Color(0xFF19191D),
    rule = Color(0xFF242428),
    rule2 = Color(0xFF36363B),
    edge = Color(0xFF5D5D63),
    fg = Color(0xFFECECEF),
    fg2 = Color(0xFFB2B2B8),
    fg3 = Color(0xFF828289),
    fg4 = Color(0xFF626269),
    signal = Color(0xFFC6A2F7),
    signalDim = Color(0x24C6A2F7),
    ok = Color(0xFF71D29D),
    warn = Color(0xFFF2BE62),
    fault = Color(0xFFF1756C),
    addBg = Color(0x1771D29D),
    delBg = Color(0x1AF1756C),
    meterOff = Color(0xFF2D2D32),
    meterOn = Color(0xFFBDBDC4),
    waveInk = Color(0xFFA09CA9),
    waveHot = Color(0xFFDFC0FF),
    scrim = Color(0x99030304),
    synKw = Color(0xFFC4A8EC),
    synStr = Color(0xFF94CF9F),
    synNum = Color(0xFFE9B082),
    synType = Color(0xFF8AC9DD),
)

val LightTokens = ConclaveColors(
    dark = false,
    bg = Color(0xFFF9F9FA),
    bgSunk = Color(0xFFF1F1F4),
    bgRaise = Color(0xFFFFFFFF),
    bgHover = Color(0xFFEEEEF1),
    rule = Color(0xFFDFDFE3),
    rule2 = Color(0xFFC3C3C9),
    edge = Color(0xFF8B8B91),
    fg = Color(0xFF17171C),
    fg2 = Color(0xFF48484F),
    fg3 = Color(0xFF686870),
    fg4 = Color(0xFF85858C),
    signal = Color(0xFF7A4ABA),
    signalDim = Color(0x177A4ABA),
    ok = Color(0xFF007E46),
    warn = Color(0xFFA66000),
    fault = Color(0xFFCC3430),
    addBg = Color(0x1F51B67A),
    delBg = Color(0x1AE45D53),
    meterOff = Color(0xFFDDDDE1),
    meterOn = Color(0xFF35353A),
    waveInk = Color(0xFF5E5B6D),
    waveHot = Color(0xFF7444B4),
    scrim = Color(0x4715151A),
    synKw = Color(0xFF6D41A9),
    synStr = Color(0xFF246E3A),
    synNum = Color(0xFF9C5313),
    synType = Color(0xFF006488),
)

val LocalConclaveColors = staticCompositionLocalOf { DarkTokens }

// ---------------------------------------------------------------------------
// Next look palettes (web styles/next.css, r5 DESIGN.md 2.1 and 2.3): page,
// rail, lift, sel, rule, ink, dim, base, then the accents of Chat, Assistant,
// Code, Security and Canvas. Only the owner with Next on ever paints these.
// ---------------------------------------------------------------------------

private val NEXT_HEX: Map<String, Pair<LongArray, LongArray>> = mapOf(
    "magenta" to (longArrayOf(0xFDF9FD, 0xF3E6F3, 0xFFFFFF, 0xF6E3F4, 0xE2CFE0, 0x2A1730, 0x6A5070, 0x9A1F8C, 0x9A1F8C, 0x6B3FB8, 0x5B3FC4, 0xA3324A, 0xC02A7A) to
        longArrayOf(0x1A1220, 0x120C17, 0x24192C, 0x33203D, 0x3E2C48, 0xF7EEF8, 0xCDB6D3, 0xF08BE0, 0xF08BE0, 0xC3A6FF, 0xB4A8FF, 0xFFB3A8, 0xFF9ACB)),
    // Classic Black: light is Classic's own light tokens (empty here), dark is Classic's near-black in oklch, converted
    "black" to (longArrayOf() to
        longArrayOf(0x0E0E10, 0x09090C, 0x151518, 0x1E1E21, 0x242428, 0xECECEF, 0xA4A4AB, 0xC6A2F7, 0xC6A2F7, 0x77DEBC, 0xB5BAFF, 0xFFC47D, 0xF4ACE2)),
    "dusk" to (longArrayOf(0xFFFDFD, 0xF1D8D3, 0xFFFFFF, 0xF9ECEA, 0xECDFE0, 0x1B2A35, 0x575D69, 0x24588A, 0x24588A, 0x17694C, 0x24588A, 0xAD2740, 0x8F4406) to
        longArrayOf(0x1B2340, 0x131930, 0x232C4C, 0x283255, 0x323C60, 0xF2EFF3, 0xB0B7D0, 0x9FC6F2, 0x9FC6F2, 0x8BDAB4, 0x9FC6F2, 0xFF9EA8, 0xFFC77F)),
    "orbit" to (longArrayOf(0xFCFAFB, 0xEBE2E7, 0xFFFFFF, 0xF8F2F6, 0xD9CFD5, 0x27212B, 0x625661, 0x813E60, 0x813E60, 0x126354, 0x344E9F, 0x913C22, 0x713B89) to
        longArrayOf(0x192236, 0x101829, 0x232F46, 0x293C57, 0x38475E, 0xF1F4FC, 0xBCCBE0, 0xA6CAFF, 0xA6CAFF, 0x77DEBC, 0xB5BAFF, 0xFFC47D, 0xF4ACE2)),
    "bindery" to (longArrayOf(0xFFFCF3, 0xF0EBDD, 0xFFFFFB, 0xE1EADF, 0xDAD5C6, 0x24271F, 0x575B50, 0x205C46, 0x205C46, 0x66501B, 0x2E5281, 0x903C26, 0x7F3E60) to
        longArrayOf(0x20231F, 0x161915, 0x2A2F29, 0x304137, 0x40483E, 0xF4F1E5, 0xC1C8B8, 0x97DBB4, 0x97DBB4, 0xEDD589, 0xA6CCF9, 0xFFB188, 0xEDB1D3)),
    "cyanotype" to (longArrayOf(0xF5FAFD, 0xE1EDF4, 0xFFFFFF, 0xD6E8F6, 0xC6DAE6, 0x122C42, 0x405A70, 0x114F92, 0x114F92, 0x00615B, 0x4B449A, 0x823B27, 0x87376D) to
        longArrayOf(0x092234, 0x061826, 0x103044, 0x153E55, 0x2E5164, 0xEAF8FF, 0xB2D0E2, 0x80D7FC, 0x80D7FC, 0x72E5CF, 0xBFC4FF, 0xFFC26E, 0xFAB5DE)),
    "persimmon" to (longArrayOf(0xFFF9F3, 0xF5E6DC, 0xFFFDFC, 0xF5DCD1, 0xE5CFC1, 0x37211F, 0x694F47, 0x963820, 0x963820, 0x665016, 0x285770, 0x802F47, 0x713B74) to
        longArrayOf(0x281C1D, 0x1B1316, 0x352526, 0x482C2A, 0x59403D, 0xFFF0E5, 0xE0BFB5, 0xFFA486, 0xFFA486, 0xF3D77A, 0x94D6F7, 0xFFB1C3, 0xEBC0FC)),
    "lichen" to (longArrayOf(0xF8FAF1, 0xE7ECDB, 0xFFFFF9, 0xDDE8CC, 0xCDD6BD, 0x242D21, 0x4F5C44, 0x416219, 0x416219, 0x0E6058, 0x3E507B, 0x873D21, 0x763F69) to
        longArrayOf(0x192218, 0x111810, 0x253022, 0x34442A, 0x45523C, 0xEFF5DA, 0xC3D1AF, 0xC1DF80, 0xC1DF80, 0x83E2CC, 0xADCBFF, 0xFFB483, 0xEDB3D5)),
)

private fun hex(v: Long) = Color(0xFF000000 or v)

/** [a] with [t] of [b] mixed in (the web's color-mix, in sRGB). */
private fun mix(a: Color, b: Color, t: Float) = androidx.compose.ui.graphics.lerp(a, b, t)

/** A palette's swatch colours (page, base) for Settings. */
fun nextSwatch(palette: String, dark: Boolean): Pair<Color, Color> {
    val v = NEXT_HEX[palette]?.let { if (dark) it.second else it.first } ?: return Color.Gray to Color.DarkGray
    if (v.isEmpty()) return LightTokens.bg to LightTokens.signal
    return hex(v[0]) to hex(v[7])
}

private val PALETTE_KEYS = listOf("page", "rail", "lift", "sel", "rule", "ink", "dim", "base", "chat", "assistant", "code", "security", "canvas")

/**
 * Classic's tokens with a Next palette on top (web next.css maps --p-* onto
 * Classic's names the same way). [mode] picks the accent when [adaptive]:
 * chat, assistant, code, security or canvas. [pack] is the theme pack's
 * colours for this polarity (#rrggbbaa from the hub); each key it has wins
 * over the built-in table, which stays the offline fallback (r8 DESIGN 4.11).
 */
fun nextTokens(palette: String, dark: Boolean, adaptive: Boolean = false, mode: String = "chat", pack: Map<String, String>? = null): ConclaveColors {
    val base = if (dark) DarkTokens else LightTokens
    val table = NEXT_HEX[palette]?.let { if (dark) it.second else it.first } ?: LongArray(0)
    val p = PALETTE_KEYS.zip(table.map(::hex)).toMap() +
        pack.orEmpty().mapNotNull { (k, v) -> ThemePack.argb(v)?.let { k to Color(it) } }
    val page = p["page"] ?: return base
    val lift = p["lift"] ?: return base
    val rule = p["rule"] ?: return base
    val ink = p["ink"] ?: return base
    val dim = p["dim"] ?: return base
    val accent = (if (adaptive) p[mode] else null) ?: p["base"] ?: return base
    val ok = p["ok"] ?: if (dark) Color(0xFF8DE4B4) else Color(0xFF175A3F)
    val warn = p["warn"] ?: if (dark) Color(0xFFFFCF7C) else Color(0xFF794400)
    val fault = p["fault"] ?: if (dark) Color(0xFFFFADB3) else Color(0xFF95263D)
    return base.copy(
        bg = page,
        bgSunk = mix(page, ink, 0.03f),
        bgRaise = lift,
        bgHover = mix(page, ink, 0.07f),
        rule = rule,
        rule2 = mix(rule, ink, 0.14f),
        edge = dim,
        fg = ink,
        fg2 = dim,
        fg3 = mix(dim, page, 0.22f),
        fg4 = mix(dim, page, 0.40f),
        signal = accent,
        signalDim = accent.copy(alpha = 0.14f),
        ok = ok,
        warn = warn,
        fault = fault,
        addBg = ok.copy(alpha = 0.10f),
        delBg = fault.copy(alpha = 0.10f),
        meterOff = rule,
        meterOn = dim,
        waveHot = accent,
        scrim = if (dark) Color(0x73000000) else ink.copy(alpha = 0.20f),
    )
}

/** Every token of [a] moved [t] of the way to [b]: the Next switch's morph. */
private fun ConclaveColors.towards(b: ConclaveColors, t: Float): ConclaveColors = if (t >= 1f) b else ConclaveColors(
    dark = if (t < 0.5f) dark else b.dark,
    bg = mix(bg, b.bg, t), bgSunk = mix(bgSunk, b.bgSunk, t), bgRaise = mix(bgRaise, b.bgRaise, t), bgHover = mix(bgHover, b.bgHover, t),
    rule = mix(rule, b.rule, t), rule2 = mix(rule2, b.rule2, t), edge = mix(edge, b.edge, t),
    fg = mix(fg, b.fg, t), fg2 = mix(fg2, b.fg2, t), fg3 = mix(fg3, b.fg3, t), fg4 = mix(fg4, b.fg4, t),
    signal = mix(signal, b.signal, t), signalDim = mix(signalDim, b.signalDim, t),
    ok = mix(ok, b.ok, t), warn = mix(warn, b.warn, t), fault = mix(fault, b.fault, t),
    addBg = mix(addBg, b.addBg, t), delBg = mix(delBg, b.delBg, t), meterOff = mix(meterOff, b.meterOff, t), meterOn = mix(meterOn, b.meterOn, t),
    waveInk = mix(waveInk, b.waveInk, t), waveHot = mix(waveHot, b.waveHot, t), scrim = mix(scrim, b.scrim, t),
    synKw = mix(synKw, b.synKw, t), synStr = mix(synStr, b.synStr, t), synNum = mix(synNum, b.synNum, t), synType = mix(synType, b.synType, t),
)

/** The Next look as painted now (null: Classic), for the few places that change under it. */
val LocalNext = staticCompositionLocalOf<NextLook.Shown?> { null }

/** The Next look's theme pack (radii, density, composer slots); null in Classic or before the hub sends one. */
val LocalNextPack = staticCompositionLocalOf<NativePack?> { null }

/** A radius of the pack ("composer", "send", "chip", "row"...) under Next, else [classic]. */
@Composable
@ReadOnlyComposable
fun packRadius(name: String, classic: androidx.compose.ui.unit.Dp): androidx.compose.ui.unit.Dp =
    LocalNextPack.current?.shape?.radius?.get(name)?.takeIf { LocalNext.current != null }?.let { androidx.compose.ui.unit.Dp(it) } ?: classic

/** The pack's touch row height under Next ([space.rowTouch], 40 to 64), else [classic]. */
@Composable
@ReadOnlyComposable
fun packRow(classic: androidx.compose.ui.unit.Dp): androidx.compose.ui.unit.Dp =
    LocalNextPack.current?.space?.rowTouch?.takeIf { LocalNext.current != null }?.let { androidx.compose.ui.unit.Dp(it.coerceIn(40f, 64f)) } ?: classic

/** Semantic colors Material does not have, derived from the tokens. */
@Immutable
data class ExtraColors(
    val success: Color,
    val warning: Color,
    val diffAddBg: Color,
    val diffDelBg: Color,
    /** Gutter sign of an added line. */
    val diffAddFg: Color,
    /** Gutter sign of a removed line. */
    val diffDelFg: Color,
    val codeBg: Color,
)

private fun ConclaveColors.extra() = ExtraColors(
    success = ok,
    warning = warn,
    diffAddBg = addBg,
    diffDelBg = delBg,
    diffAddFg = ok,
    diffDelFg = fault,
    codeBg = bgSunk,
)

val LocalExtraColors = staticCompositionLocalOf { DarkTokens.extra() }

/** Shorthand: `Conclave.colors.fg3`. */
object Conclave {
    val colors: ConclaveColors
        @Composable @ReadOnlyComposable get() = LocalConclaveColors.current
}

/**
 * Material roles from the tokens. The primary role is neutral ink (the solid
 * button), so violet never fills a button; screens use [ConclaveColors.signal]
 * by name for live state. Surfaces stay flat: no tonal tint.
 */
private fun ConclaveColors.scheme(): ColorScheme {
    val base = if (dark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = fg,
        onPrimary = bg,
        primaryContainer = bgRaise,
        onPrimaryContainer = fg,
        inversePrimary = signal,
        secondary = fg2,
        onSecondary = bg,
        secondaryContainer = bgRaise,
        onSecondaryContainer = fg,
        tertiary = fg2,
        onTertiary = bg,
        tertiaryContainer = bgRaise,
        onTertiaryContainer = fg,
        background = bg,
        onBackground = fg,
        surface = bg,
        onSurface = fg,
        surfaceVariant = bgHover,
        onSurfaceVariant = fg3,
        surfaceTint = Color.Transparent,
        inverseSurface = bgRaise,
        inverseOnSurface = fg,
        error = fault,
        onError = bg,
        errorContainer = delBg,
        onErrorContainer = fault,
        outline = edge,
        outlineVariant = rule,
        scrim = scrim,
        surfaceBright = bgRaise,
        surfaceDim = bgSunk,
        surfaceContainerLowest = bgSunk,
        surfaceContainerLow = bgRaise,
        surfaceContainer = bgRaise,
        surfaceContainerHigh = bgRaise,
        surfaceContainerHighest = bgHover,
    )
}

// ---------------------------------------------------------------------------
// Type (spec 4). Mona Sans for everything, JetBrains Mono for code only.
// The bundled fonts are static, so 450 draws at 400 and 540 or 560 at 500.
// ---------------------------------------------------------------------------

val MonaSans = FontFamily(
    Font(R.font.mona_sans_regular, FontWeight.Normal),
    Font(R.font.mona_sans_medium, FontWeight.Medium),
    Font(R.font.mona_sans_semibold, FontWeight.SemiBold),
    // No weights of 700 or more (spec 2): bold text, as in markdown, draws at 600.
    Font(R.font.mona_sans_semibold, FontWeight.Bold),
)

val JetBrainsMono = FontFamily(
    Font(R.font.jetbrains_mono_regular, FontWeight.Normal),
    Font(R.font.jetbrains_mono_medium, FontWeight.Medium),
    Font(R.font.jetbrains_mono_bold, FontWeight.Bold),
)

/**
 * Source Sans 3 (Adobe, SIL OFL 1.1): the Next look's UI and reading face
 * (r8 DESIGN.md 2.1). Static Regular, Semibold and Italic; Next uses 400 and
 * 600 only, so Medium and Bold draw at Semibold.
 */
val SourceSans3 = FontFamily(
    Font(R.font.source_sans_3_regular, FontWeight.Normal),
    Font(R.font.source_sans_3_italic, FontWeight.Normal, FontStyle.Italic),
    Font(R.font.source_sans_3_semibold, FontWeight.Medium),
    Font(R.font.source_sans_3_semibold, FontWeight.SemiBold),
    Font(R.font.source_sans_3_semibold, FontWeight.Bold),
)

/**
 * One set of the spec's type roles. Classic is Mona Sans at the spec's sizes
 * and tracking; Next is the pack's UI face (Source Sans 3 by default) with
 * tracking 0 and the pack's phone sizes for meta, ui, title, greeting and
 * figure (r8 DESIGN.md 2.2), everything else at Classic's size.
 */
@Immutable
class TypeSet(private val family: FontFamily = MonaSans, private val next: Boolean = false, private val steps: Map<String, TypeStep> = emptyMap()) {
    private fun style(size: Float, lineHeight: Float, weight: FontWeight, tracking: TextUnit = 0.em, numbers: Boolean = false) =
        TextStyle(
            fontFamily = family,
            fontWeight = weight,
            fontSize = size.sp,
            lineHeight = (size * lineHeight).sp,
            letterSpacing = if (next) 0.em else tracking,
            // Source Sans 3 figures are tabular already; Next asks for it everywhere numbers sit (no monospace for numbers)
            fontFeatureSettings = if (numbers || next) "tnum" else null,
        )

    /** A role from the pack (phoneSize, phoneLine in px, weight), else [size] and [lineHeight] (a ratio) as given. */
    private fun step(role: String, size: Float, lineHeight: Float, weight: FontWeight, strong: Boolean = false, tracking: TextUnit = 0.em, numbers: Boolean = false): TextStyle {
        val t = steps[role]?.takeIf { next } ?: return style(size, lineHeight, weight, tracking, numbers)
        val s = t.phoneSize ?: t.size ?: size
        val l = (t.phoneLine ?: t.line)?.let { it / s } ?: lineHeight
        val w = (if (strong) t.strong else t.weight)?.let { FontWeight(it.coerceIn(100, 900)) } ?: weight
        return style(s, l, w, tracking, numbers)
    }

    val wordmarkXl = style(64f, 0.95f, FontWeight.SemiBold, (-0.035).em)
    val status = style(23f, 1.15f, FontWeight.Medium, (-0.02).em)
    val verdict = style(34f, 1.1f, FontWeight.SemiBold, (-0.025).em)
    val stepTitle = style(24f, 1.15f, FontWeight.SemiBold, (-0.02).em)
    val pageTitle = style(20f, 1.25f, FontWeight.SemiBold, (-0.012).em)
    val title = step("title", 17f, 1.3f, FontWeight.SemiBold, tracking = (-0.01).em)
    /** Tabular readouts. */
    val stat = step("figure", 20f, 1.1f, FontWeight.Medium, tracking = (-0.01).em, numbers = true)
    val section = style(14f, 1.3f, FontWeight.SemiBold)
    val rowTitle = step("ui", 15f, 1.35f, FontWeight.Medium, strong = true)
    val body = step("ui", 15f, 1.45f, FontWeight.Normal)
    val prose = style(15.5f, 1.6f, FontWeight.Normal)
    /** Chat messages on the phone (MOBILE-V2 5, 16/1.55, as in Claude's Android app), times the Text size in a transcript ([chatDensity]). */
    val chat = style(TextSize.CHAT_BODY, 1.55f, FontWeight.Normal)
    /** The empty chat page greeting (t-page at 26). */
    val greeting = step("greeting", 26f, 1.2f, FontWeight.Medium, tracking = (-0.015).em)
    val meta = step("meta", 13f, 1.4f, FontWeight.Normal)
    /** Meta with tabular figures, for times, counts and percents in columns. */
    val metaNum = step("meta", 13f, 1.4f, FontWeight.Normal, numbers = true)
    val micro = style(11f, 1.3f, FontWeight.Normal)
    val button = style(15f, 1.3f, FontWeight.Medium)
    val label = style(13f, 1.35f, FontWeight.Medium)
    val code = TextStyle(
        fontFamily = JetBrainsMono,
        fontWeight = FontWeight.Normal,
        fontSize = 12.5.sp,
        lineHeight = 20.sp,
        letterSpacing = (-0.01).em,
        fontFeatureSettings = "zero",
    )

    val typography = Typography(
        displayLarge = wordmarkXl,
        displayMedium = verdict,
        displaySmall = stepTitle,
        headlineLarge = status,
        headlineMedium = pageTitle,
        // Dialog titles use headlineSmall: the spec's `title` role.
        headlineSmall = title,
        // Top app bar titles use titleLarge: the spec's `page-title` role.
        titleLarge = pageTitle,
        titleMedium = title,
        titleSmall = rowTitle,
        bodyLarge = prose,
        bodyMedium = body,
        bodySmall = meta,
        labelLarge = button,
        labelMedium = label,
        labelSmall = micro,
    )
}

private val ClassicType = TypeSet()

/**
 * The spec's type roles at phone sizes (spec 4.2), from the set the theme
 * paints with now ([ConclaveTheme] sets [set]); Classic until then. A
 * snapshot state, so text redraws when the Next look or its pack changes.
 */
object ConclaveType {
    var set: TypeSet by mutableStateOf(ClassicType)
    val wordmarkXl get() = set.wordmarkXl
    val status get() = set.status
    val verdict get() = set.verdict
    val stepTitle get() = set.stepTitle
    val pageTitle get() = set.pageTitle
    val title get() = set.title
    /** Tabular readouts. */
    val stat get() = set.stat
    val section get() = set.section
    val rowTitle get() = set.rowTitle
    val body get() = set.body
    val prose get() = set.prose
    /** Chat messages on the phone (MOBILE-V2 5, 16/1.55), times the Text size in a transcript ([chatDensity]). */
    val chat get() = set.chat
    /** The empty chat page greeting. */
    val greeting get() = set.greeting
    val meta get() = set.meta
    /** Meta with tabular figures, for times, counts and percents in columns. */
    val metaNum get() = set.metaNum
    val micro get() = set.micro
    val button get() = set.button
    val code get() = set.code
}

val ConclaveTypography get() = ConclaveType.set.typography

/** Monospace style for code, diffs, paths and ids. */
val CodeStyle = ClassicType.code

enum class ThemeMode(val wire: String, val label: String) {
    SYSTEM("system", "System"),
    DARK("dark", "Dark"),
    LIGHT("light", "Light");

    companion object {
        /** The saved choice; none yet follows the phone, as the web app does. */
        fun from(wire: String?): ThemeMode = entries.firstOrNull { it.wire == wire } ?: SYSTEM
    }
}

/** The Text size picked in Settings, Appearance. Only a transcript reads it ([chatDensity]). */
val LocalTextSize = staticCompositionLocalOf { TextSize.DEFAULT }

/** Settings, Appearance, Logos is Brand colors: marks that ask for it ([dev.conclave.app.ui.common.Logo] brand) take their maker's color. */
val LocalLogoBrand = staticCompositionLocalOf { true }

/** Settings, Appearance, Reduce motion: "system", "reduce" or "full" (ui.motion.reducedMotion reads it). */
val LocalMotionPref = staticCompositionLocalOf { "system" }

/**
 * The density for a transcript (a session's turns, a chat's replies): its
 * sp, so replies, your messages, tool rows and code, at the Text size on
 * top of the phone's own font size. Its dp, and the screen around it, stay
 * as they are. Provide it as LocalDensity around the transcript's list.
 */
@Composable
fun chatDensity(): Density {
    val d = LocalDensity.current
    val size = LocalTextSize.current
    return remember(d, size) { Density(d.density, size.fontScale(d.fontScale)) }
}

/**
 * The Conclave look: the web tokens in dark or light, following the phone
 * unless the owner picked one. Dynamic color stays off so the app always
 * looks like Conclave. [textSize] is for the transcripts ([chatDensity]).
 */
@Composable
fun ConclaveTheme(
    mode: ThemeMode = ThemeMode.SYSTEM,
    textSize: TextSize = TextSize.DEFAULT,
    logos: String = Appearance.BRAND,
    density: String = "comfortable",
    motion: String = "system",
    /** The Next look (owner only); null is Classic, exactly as before. */
    next: NextLook.Shown? = null,
    /** The mode for Next's adaptive accent: chat, assistant, code, security or canvas. */
    nextMode: String = "chat",
    /** The Next look's theme pack from the hub (or the last one kept); null: the built-in palette table. */
    pack: NativePack? = null,
    /** The pack's own UI face, loaded from its ttf/otf files; null: the family the pack names, if the app ships it. */
    packFont: FontFamily? = null,
    content: @Composable () -> Unit,
) {
    // Density, Compact: the whole app's text a step smaller, on top of the phone's font size
    val d = LocalDensity.current
    val appDensity = remember(d, density) { Density(d.density, Appearance.fontScale(density, d.fontScale)) }
    val dark = when (mode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.DARK -> true
        ThemeMode.LIGHT -> false
    }
    val p = pack?.takeIf { next != null }
    val target = if (next == null) (if (dark) DarkTokens else LightTokens) else remember(next, dark, nextMode, p) {
        nextTokens(next.palette, dark, next.adaptive || p?.behavior?.adaptiveAccent == true, nextMode, p?.colors?.let { if (dark) it.dark else it.light })
    }
    // Next's type: the pack's UI face (Source Sans 3 unless it names another the app has) at its sizes; Classic is Mona Sans as before
    val type = remember(next != null, p, packFont) {
        if (next == null) ClassicType else TypeSet(packFont ?: when (p?.fonts?.roles?.get("ui")?.family) {
            "Mona Sans" -> MonaSans
            "system-ui" -> FontFamily.Default
            else -> SourceSans3
        }, next = true, steps = p?.type.orEmpty())
    }
    ConclaveType.set = type
    val tokens = morphed(target, still = Appearance.reduced(motion, rememberSystemReducedMotion()))
    val extra = remember(tokens) { tokens.extra() }
    val scheme = remember(tokens) { tokens.scheme() }
    CompositionLocalProvider(
        LocalConclaveColors provides tokens,
        LocalExtraColors provides extra,
        LocalTextSize provides textSize,
        LocalLogoBrand provides (logos == Appearance.BRAND),
        LocalMotionPref provides motion,
        LocalDensity provides appDensity,
        LocalNext provides next,
        LocalNextPack provides p,
    ) {
        MaterialTheme(colorScheme = scheme, typography = type.typography, content = content)
    }
}

/**
 * The switch between Classic and Next (and between palettes): every token
 * slides to the new one in 360ms, so Classic morphs into Next and back. A
 * plain theme change (light, dark) and reduced motion swap at once.
 */
@Composable
private fun morphed(target: ConclaveColors, still: Boolean): ConclaveColors {
    var from by remember { mutableStateOf(target) }
    var to by remember { mutableStateOf(target) }
    val p = remember { Animatable(1f) }
    LaunchedEffect(target) {
        if (target == to) return@LaunchedEffect
        // from wherever the last morph had got to
        val start = from.towards(to, p.value)
        to = target
        if (still || start.dark != target.dark) {
            from = target
            p.snapTo(1f)
        } else {
            from = start
            p.snapTo(0f)
            p.animateTo(1f, tween(360, easing = Motion.EaseMorph))
            from = target
        }
    }
    return when {
        to == target -> from.towards(to, p.value)
        // light to dark (Classic's own theme change) and reduced motion: at once, as before
        still || to.dark != target.dark -> target
        // the one frame before the morph starts
        else -> from.towards(to, p.value)
    }
}

/** True when the Conclave dark tokens are in use. */
@Composable
@ReadOnlyComposable
fun isDarkScheme(): Boolean = LocalConclaveColors.current.dark
