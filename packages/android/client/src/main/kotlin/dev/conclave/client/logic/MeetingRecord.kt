package dev.conclave.client.logic

import dev.conclave.client.model.MeetingAnswer
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionKind
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.math.BigDecimal
import java.math.RoundingMode

/**
 * A meeting's record on the phone, the web's words and rules: the answers'
 * timings (features/meeting/MeetingPage.tsx, overlay/model.ts), "Add to
 * chat" (AfterActions.tsx) and Settings, Meetings (settings/meetings.tsx).
 */
object MeetingRecord {
    /** "0.8 s", "12 s". The exact double rounded half up, as JS toFixed(1) does (0.85 is 0.8). */
    fun seconds(ms: Long): String =
        if (ms < 10_000) "${BigDecimal(ms / 1000.0).setScale(1, RoundingMode.HALF_UP).toPlainString()} s" else "${Math.round(ms / 1000.0)} s"

    private fun spoken(a: MeetingAnswer) = a.speechEndAt != null || a.segmentEndAt != null

    /** Speech end (or the ask) to the first word. */
    fun answerLatency(a: MeetingAnswer): Long? {
        if (a.paintedAt != null && a.speechEndAt != null) return maxOf(0, a.paintedAt - a.speechEndAt)
        val first = a.firstTokenAt ?: return null
        return maxOf(0, first - (a.segmentEndAt ?: a.createdAt))
    }

    /** "First word 0.8 s after they stopped, done in 2.4 s, haiku-5-5". */
    fun answerTimings(a: MeetingAnswer): String? {
        val parts = mutableListOf<String>()
        answerLatency(a)?.let { parts += "First word ${seconds(it)} after ${if (spoken(a)) "they stopped" else "you asked"}" }
        a.doneAt?.let { parts += "done in ${seconds(maxOf(0, it - (a.segmentEndAt ?: a.createdAt)))}" }
        a.model?.let { parts += it.substringAfterLast('/') }
        return parts.takeIf { it.isNotEmpty() }?.joinToString(", ")
    }

    /** "Speech end, final 0.2 s, hub 0.3 s, request 0.3 s, first token 0.8 s, painted 0.9 s". */
    fun answerSteps(a: MeetingAnswer): String? {
        val zero = a.speechEndAt ?: a.segmentEndAt ?: a.createdAt
        val steps = listOf("final" to a.finalAt, "hub" to a.receivedAt, "request" to a.requestAt, "first token" to a.firstTokenAt, "painted" to a.paintedAt)
            .mapNotNull { (step, at) -> at?.let { "$step ${seconds(maxOf(0, it - zero))}" } }
        if (steps.isEmpty()) return null
        return (listOf(if (spoken(a)) "Speech end" else "Asked") + steps).joinToString(", ")
    }

    /** "Speech end to first word: p50 0.9 s, p95 1.4 s (12)", nearest rank over the answers with both times. */
    fun latencyLine(answers: List<MeetingAnswer>): String? {
        val ms = answers.mapNotNull { a -> if (a.paintedAt != null && a.speechEndAt != null) maxOf(0, a.paintedAt - a.speechEndAt) else null }.sorted()
        if (ms.isEmpty()) return null
        fun rank(p: Double) = ms[maxOf(0, Math.ceil(p * ms.size).toInt() - 1)]
        return "Speech end to first word: p50 ${seconds(rank(0.5))}, p95 ${seconds(rank(0.95))} (${ms.size})"
    }

    data class ParsedAnswer(val bullets: List<String>, val source: String?, val rest: String)

    private val SAY_THIS = Regex("^say this:?$", RegexOption.IGNORE_CASE)
    private val SOURCE = Regex("^source:\\s*(.*)$", RegexOption.IGNORE_CASE)
    private val BULLET = Regex("^[-*\u2022]\\s*")

    /** An answer's "Say this" bullets, the rest and its Source line (overlay/model.ts parseAnswer). */
    fun parseAnswer(text: String): ParsedAnswer {
        val bullets = mutableListOf<String>()
        val rest = mutableListOf<String>()
        var source: String? = null
        for (raw in text.split('\n')) {
            val line = raw.trim()
            if (line.isEmpty() || SAY_THIS.matches(line)) continue
            val src = SOURCE.find(line)
            when {
                src != null -> source = src.groupValues[1]
                BULLET.containsMatchIn(line) -> bullets += line.replaceFirst(BULLET, "")
                bullets.isNotEmpty() && source == null -> bullets[bullets.lastIndex] = bullets.last() + " $line"
                else -> rest += line
            }
        }
        return ParsedAnswer(bullets, source, rest.joinToString(" "))
    }

    /** "Add to chat": the account's recent top-level chats, newest first. */
    fun recentChats(sessions: List<Session>, limit: Int = 12): List<Session> =
        sessions.filter { (it.kind == SessionKind.CHAT || it.kind == SessionKind.AGENT || it.kind == null) && !it.archived && it.parentId == null }
            .sortedByDescending { it.updatedAt }
            .take(limit)

    // ---------------------------------------------------------------- Settings, Meetings

    data class SttChoice(val id: String, val name: String, val line: String, val free: String? = null, val signup: String? = null, val recommended: Boolean = false)

    /** Prices are per audio hour; a meeting streams two (you and them). */
    val STT_CHOICES = listOf(
        SttChoice("deepgram", "Deepgram", "Nova-3. About 0.3 s behind speech, the fastest finals. About \$0.46 per audio hour.", "\$200 free credit for a new account, no card.", "https://console.deepgram.com/signup", recommended = true),
        SttChoice("assemblyai", "AssemblyAI", "Universal-Streaming. About 0.3 s behind speech, strong on names and accents. About \$0.15 per audio hour.", "\$50 free credit for a new account, no card.", "https://www.assemblyai.com/dashboard/signup"),
        SttChoice("local", "Local", "Slower, uses your computer. Parakeet runs in the desktop app: free, private, works offline, but about 1 to 2 s behind speech, it loads your CPU during the meeting, and it is a 650 MB download before the first one. Never used unless you pick it."),
    )

    fun sttSecret(provider: String) = "stt.$provider"

    /** The hub secret names under secrets.values of GET /api/config. */
    fun secretValues(secrets: JsonElement?): Set<String> =
        ((secrets as? JsonObject)?.get("values") as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.toSet()

    /** A member's service: their own first saved key, Deepgram first. */
    fun memberStt(values: Set<String>): String = if (sttSecret("assemblyai") in values && sttSecret("deepgram") !in values) "assemblyai" else "deepgram"

    /** The service in use: the hub's meetings.stt for the owner (unset: as a member's), the member rule otherwise. */
    fun chosenStt(configured: String?, member: Boolean, values: Set<String>): String =
        if (member || configured.isNullOrBlank()) memberStt(values) else configured

    /** The "In use" line. A cloud choice with no key does not listen until one is saved. */
    fun sttInUse(chosen: String, keyed: (String) -> Boolean): String {
        if (chosen == "local") return "Local, on this computer (slower, uses your computer)."
        val name = STT_CHOICES.firstOrNull { it.id == chosen }?.name ?: chosen
        if (!keyed(chosen)) return "$name, once you save a key. Until then the overlay says no key is set; it never switches to Local by itself."
        return "$name. If it cannot connect, the overlay says why with a Retry and keeps trying; it never switches to Local by itself."
    }

    /** "console.deepgram.com" from a sign-up link. */
    fun host(url: String): String = url.removePrefix("https://").substringBefore('/')
}
