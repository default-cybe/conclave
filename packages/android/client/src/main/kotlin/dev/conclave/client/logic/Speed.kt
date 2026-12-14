package dev.conclave.client.logic

import dev.conclave.client.model.DeltaKind
import dev.conclave.client.model.Message
import dev.conclave.client.model.Role
import java.util.Locale

/**
 * Generation speed words, the same as the web's lib/speed.ts. Live: an
 * estimate from streamed text ([LiveRate]). After a reply: the hub's exact
 * output tokens over its stream time (Usage.ttftMs, streamMs), never an estimate.
 */
object Speed {
    /** "42 tok/s", or "" below 1 tok/s. */
    fun rateWords(rate: Double): String = if (rate.isFinite() && rate >= 1) "${Math.round(rate)} tok/s" else ""

    /** "4.2" under 10 s, "12" from there; always a '.' whatever the locale. */
    fun secs(ms: Long): String = if (ms < 10_000) String.format(Locale.ROOT, "%.1f", ms / 1000.0) else Math.round(ms / 1000.0).toString()

    /** A reply's real speed over its model calls: output tokens over the time after each call's first token. Null when nothing to say. */
    fun turn(messages: List<Message>): TurnSpeed? {
        var tokens = 0L
        var genMs = 0L
        var ttft: Long? = null
        for (m in messages) {
            val u = if (m.role == Role.ASSISTANT) m.usage else null
            val first = u?.ttftMs ?: continue
            val end = u.streamMs ?: continue
            if (u.outputTokens <= 0) continue
            tokens += u.outputTokens
            genMs += maxOf(0L, end - first)
            if (ttft == null) ttft = first
        }
        // a reply that came out all at once has no speed worth saying
        if (ttft == null || genMs < 250) return null
        return TurnSpeed(tokens / (genMs / 1000.0), tokens, genMs, ttft, "$tokens output tokens in ${secs(genMs)} s, first token after ${secs(ttft)} s")
    }
}

data class TurnSpeed(
    val rate: Double,
    val tokens: Long,
    val genMs: Long,
    val ttftMs: Long,
    /** "812 output tokens in 13 s, first token after 1.2 s" */
    val detail: String,
)

/**
 * The live rate of one session, as the web's features/home/live.ts: streamed
 * text and thinking (not tool input) at about 4 characters a token, over a
 * 5 s window, blended half and half with the last value once a second ([tick]).
 */
class LiveRate {
    private val samples = ArrayDeque<Pair<Long, Double>>()
    private var ema: Double? = null

    /** A message.delta of [kind] with [chars] characters arrived at [now]. */
    fun add(kind: DeltaKind, chars: Int, now: Long) {
        if (kind == DeltaKind.TOOL_INPUT || chars <= 0) return
        samples.addLast(now to chars / CHARS_PER_TOKEN)
    }

    /** The rate now, in tokens a second; call once a second. */
    fun tick(now: Long): Double {
        while (samples.isNotEmpty() && now - samples.first().first > WINDOW_MS) samples.removeFirst()
        val raw = samples.sumOf { it.second } / (WINDOW_MS / 1000.0)
        val next = (ema ?: raw) * 0.5 + raw * 0.5
        if (next < 0.5 && raw == 0.0) {
            ema = null
            return 0.0
        }
        ema = next
        return next
    }

    private companion object {
        const val CHARS_PER_TOKEN = 4.0
        const val WINDOW_MS = 5000L
    }
}
