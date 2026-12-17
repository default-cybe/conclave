package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

/**
 * The Next look's theme pack on the phone (r8 DESIGN.md 4.11). The hub resolves
 * the pack (extends, defaults) and sends `native`: the resolved pack with every
 * colour as #rrggbbaa. The phone reads only colours, radii, density, fonts,
 * type steps, the four composer slots and adaptiveAccent; everything else
 * (motion, icons, CSS, panels, art) is ignored, as are unknown keys.
 */
@Serializable
data class NativePack(
    val id: String = "",
    val name: String = "",
    val colors: PackColors = PackColors(),
    val shape: PackShape = PackShape(),
    val space: PackSpace = PackSpace(),
    val fonts: PackFonts = PackFonts(),
    val type: Map<String, TypeStep> = emptyMap(),
    val slots: Map<String, List<String>> = emptyMap(),
    val behavior: PackBehavior = PackBehavior(),
    /** The pack's rev from the hub (not in theme.json): the cache key for its files. */
    val rev: String = "",
)

@Serializable
data class PackColors(val light: Map<String, String> = emptyMap(), val dark: Map<String, String> = emptyMap())

@Serializable
data class PackShape(val radius: Map<String, Float> = emptyMap(), val border: PackBorder = PackBorder())

@Serializable
data class PackBorder(val composer: Float? = null)

@Serializable
data class PackSpace(val density: String = "compact", val rowTouch: Float? = null)

@Serializable
data class PackFonts(val faces: List<PackFace> = emptyList(), val roles: Map<String, PackRole> = emptyMap())

@Serializable
data class PackFace(val family: String, val src: List<String> = emptyList(), val weight: String = "400", val style: String = "normal")

@Serializable
data class PackRole(val family: String? = null)

@Serializable
data class TypeStep(
    val size: Float? = null,
    val line: Float? = null,
    val weight: Int? = null,
    val strong: Int? = null,
    val phoneSize: Float? = null,
    val phoneLine: Float? = null,
)

@Serializable
data class PackBehavior(val adaptiveAccent: Boolean = false)

object ThemePack {
    /** The pack the owner chose: next.pack, else the palette (built-in packs keep the palette ids). */
    fun idOf(prefs: dev.conclave.client.model.NextPrefs): String = prefs.pack ?: prefs.theme

    /** `native` out of GET /api/next/themes/:id, with its rev; null when the pack is invalid (native null) or unreadable. */
    fun fromResponse(body: JsonObject): NativePack? = runCatching {
        val n = body["native"]?.takeIf { it is JsonObject }?.jsonObject ?: return null
        val rev = (body["rev"] as? kotlinx.serialization.json.JsonPrimitive)?.content.orEmpty()
        ConclaveJson.decodeFromJsonElement(NativePack.serializer(), n).copy(rev = rev)
    }.getOrNull()

    /** "#rrggbbaa", "#rrggbb", "#rgb" to 0xAARRGGBB; null otherwise (the hub sends #rrggbbaa). */
    fun argb(hex: String): Long? {
        val h = hex.trim().removePrefix("#").takeIf { hex.trim().startsWith("#") } ?: return null
        val full = when (h.length) {
            3, 4 -> h.map { "$it$it" }.joinToString("")
            6, 8 -> h
            else -> return null
        }
        val v = full.toLongOrNull(16) ?: return null
        return if (full.length == 6) 0xFF000000L or v else ((v and 0xFF) shl 24) or (v ushr 8)
    }

    /** The phone keeps the last pack for its hub: "<hub>\n<json>"; another hub reads as none. */
    fun cache(hub: String?, pack: NativePack?): String? =
        if (hub == null || pack == null) null else hub + "\n" + ConclaveJson.encodeToString(NativePack.serializer(), pack)

    fun fromCache(value: String?, hub: String?): NativePack? {
        if (value == null || hub == null) return null
        val i = value.indexOf('\n')
        if (i < 0 || value.substring(0, i) != hub) return null
        return runCatching { ConclaveJson.decodeFromString(NativePack.serializer(), value.substring(i + 1)) }.getOrNull()
    }

    /** The first ttf or otf of a pack face named [family] (Android cannot load woff2). */
    fun fontFile(pack: NativePack, family: String, weight: Int = 400, italic: Boolean = false): String? =
        pack.fonts.faces.filter { it.family == family && (it.style == "italic") == italic && weightCovers(it.weight, weight) }
            .firstNotNullOfOrNull { f -> f.src.firstOrNull { it.endsWith(".ttf", true) || it.endsWith(".otf", true) } }

    private fun weightCovers(range: String, w: Int): Boolean {
        val p = range.split(' ').mapNotNull { it.toIntOrNull() }
        return when (p.size) {
            1 -> p[0] == w
            2 -> w in p[0]..p[1]
            else -> false
        }
    }

    // ---- composer slots (core themes/slots.ts SLOT_DEFAULTS, DESIGN 3 and 4.6) ----

    const val CARD_LEFT = "composer.card.left"
    const val CARD_RIGHT = "composer.card.right"
    const val BOTTOM_LEFT = "composer.bottom.left"
    const val BOTTOM_RIGHT = "composer.bottom.right"
    private val SLOTS = listOf(CARD_LEFT, CARD_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT)

    val COMPOSER_DEFAULTS: Map<String, List<String>> = mapOf(
        CARD_LEFT to listOf("plus", "model"),
        CARD_RIGHT to listOf("steer", "mic", "send"),
        BOTTOM_LEFT to listOf("edits", "usage", "context"),
        BOTTOM_RIGHT to listOf("aside", "talk", "options"),
    )

    /** The ids the phone has buttons for; any other id is skipped. */
    val KNOWN = setOf("plus", "model", "mic", "send", "edits", "options", "usage", "context", "steer", "aside", "talk")

    /**
     * Ids that open a feature with no other way in: a pack that leaves one out
     * gets it back in its default slot (web: the overflow menu; the phone has none).
     * mic, usage, context, steer and aside may be hidden.
     */
    private val KEEP = listOf("plus", "model", "send", "edits", "options", "talk")

    /**
     * The four composer slots in the pack's order: unknown ids skipped, each id
     * in its first slot only, kept ids restored ("send" last in the card,
     * "edits" first in the bottom row, the rest at the end of their default slot).
     */
    fun composer(pack: NativePack?): Map<String, List<String>> {
        val seen = HashSet<String>()
        val out = SLOTS.associateWith { s ->
            (pack?.slots?.get(s) ?: COMPOSER_DEFAULTS.getValue(s)).filter { it in KNOWN && seen.add(it) }.toMutableList()
        }
        for (id in KEEP) {
            if (id in seen) continue
            val home = SLOTS.first { id in COMPOSER_DEFAULTS.getValue(it) }
            val list = out.getValue(home)
            if (id == "edits") list.add(0, id) else list.add(id)
        }
        return out
    }
}
