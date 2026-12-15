package dev.conclave.client.logic

import dev.conclave.client.ConclaveApiException
import dev.conclave.client.model.Meeting
import dev.conclave.client.model.Segment
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request

// Listening on this device (core meeting/wire.ts; desktop meeting/cloud.rs and upload.rs; iPad
// ConclaveKit Logic/MeetingListen.swift). The phone mic streams 16 kHz s16le audio straight to the
// provider the hub picked, with a short-lived token from POST stt-token, and posts the text as
// segments. One mic hears the room, so every segment is the "them" channel: the hub answers their questions.

/** POST /api/meetings/:id/stt-token. No toString of its own would hide [token], so never log it. */
@Serializable
data class SttToken(
    /** assemblyai or deepgram */
    val provider: String = "",
    val url: String = "",
    val token: String = "",
    val expiresAt: Double = 0.0,
) {
    override fun toString() = "SttToken($provider, $url)"

    /**
     * The socket request with the audio format (and AssemblyAI's token) added where the hub left
     * them out, and the Authorization header Deepgram wants: Bearer for a JWT, Token for a temporary key.
     * OkHttp's HttpUrl takes only http(s); its websocket call maps them back to ws(s).
     */
    fun request(): Request? {
        val http = when {
            url.startsWith("wss://", ignoreCase = true) -> "https://" + url.substring(6)
            url.startsWith("ws://", ignoreCase = true) -> "http://" + url.substring(5)
            else -> return null
        }
        val u = http.toHttpUrlOrNull() ?: return null
        val b = u.newBuilder()
        fun add(k: String, v: String) {
            if (u.queryParameter(k) == null) b.addQueryParameter(k, v)
        }
        add("sample_rate", "16000")
        var auth: String? = null
        if (provider == "deepgram") {
            add("encoding", "linear16")
            add("channels", "1")
            auth = (if (token.count { it == '.' } == 2) "Bearer " else "Token ") + token
        } else {
            add("encoding", "pcm_s16le")
            add("token", token)
        }
        val r = Request.Builder().url(b.build())
        if (auth != null) r.header("Authorization", auth)
        return r.build()
    }

    /** The message that ends the stream cleanly; Deepgram also wants a KeepAlive every 5 s of silence. */
    val closeMessage: String get() = if (provider == "deepgram") """{"type":"CloseStream"}""" else """{"type":"Terminate"}"""
    val keepAlive: String? get() = if (provider == "deepgram") """{"type":"KeepAlive"}""" else null
}

/** One view of a spoken turn: ms from the start of this socket's audio. */
data class SttTurn(val text: String, val final: Boolean, val startMs: Long, val endMs: Long)

class SttError(message: String) : Exception(message)

/**
 * Provider messages to turns (desktop cloud.rs Mapper). AssemblyAI sends whole turns; Deepgram
 * finalizes pieces (is_final) and ends the utterance (speech_final or UtteranceEnd).
 */
class SttMapper(provider: String, url: String?) {
    private val deepgram = provider == "deepgram"

    /** AssemblyAI with format_turns=true: the final is the formatted copy of the end of turn. */
    private val formatted = url?.replaceFirst(Regex("^wss?://", RegexOption.IGNORE_CASE), "https://")?.toHttpUrlOrNull()?.queryParameter("format_turns") == "true"
    private val done = mutableListOf<String>()
    private var start: Long? = null
    private var end = 0L

    fun on(text: String): SttTurn? {
        val v = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: throw SttError("unreadable message from the provider")
        val kind = v.str("type") ?: ""
        v.str("error")?.let { throw SttError("provider error: $it") }
        if (kind == "Error") throw SttError("provider error: ${v.str("description") ?: v.str("message") ?: "unknown"}")
        return if (deepgram) deepgramTurn(v, kind) else assemblyTurn(v, kind)
    }

    private fun assemblyTurn(v: JsonObject, kind: String): SttTurn? {
        if (kind != "Turn") return null
        val endOfTurn = v.bool("end_of_turn")
        val final = endOfTurn && (v.bool("turn_is_formatted") || !formatted)
        val words = (v["words"] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
        val t = v.str("transcript").orEmpty().trim()
        // a partial's transcript has only its finished words; the words list has the newest too
        val w = words.mapNotNull { it.str("text") }
        val text = if (final && t.isNotEmpty()) t else if (w.isEmpty()) t else w.joinToString(" ")
        if (text.isBlank()) return null
        val s = words.firstOrNull()?.num("start")?.toLong() ?: 0L
        val e = words.lastOrNull()?.num("end")?.toLong() ?: s
        return SttTurn(text, final, s, e)
    }

    private fun deepgramTurn(v: JsonObject, kind: String): SttTurn? {
        if (kind == "UtteranceEnd") return take()
        if (kind != "Results") return null
        val alt = ((v["channel"] as? JsonObject)?.get("alternatives") as? JsonArray)?.firstOrNull() as? JsonObject
        val t = alt?.str("transcript").orEmpty().trim()
        val s = sec(v.num("start"))
        val e = s + sec(v.num("duration"))
        if (v.bool("is_final")) {
            if (t.isNotEmpty()) {
                done += t
                if (start == null) start = s
                end = e
            }
            if (v.bool("speech_final")) return take()
            if (done.isEmpty()) return null
            return SttTurn(done.joinToString(" "), false, start ?: s, end)
        }
        if (t.isEmpty() && done.isEmpty()) return null
        return SttTurn((done + listOfNotNull(t.ifEmpty { null })).joinToString(" "), false, start ?: s, e)
    }

    private fun take(): SttTurn? {
        if (done.isEmpty()) return null
        val t = SttTurn(done.joinToString(" "), true, start ?: 0, end)
        done.clear()
        start = null
        return t
    }

    private companion object {
        fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
        fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull ?: false
        fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.let { it.longOrNull?.toDouble() ?: it.doubleOrNull }
        fun sec(d: Double?) = maxOf(0L, ((d ?: 0.0) * 1000).toLong())
    }
}

/** One segment of POST /api/meetings/:id/segments; nulls are left out of the JSON. */
@Serializable
data class MeetingSegment(
    val seq: Int,
    val channel: String = "them",
    val startMs: Long,
    val endMs: Long,
    val text: String,
    val final: Boolean,
    val speechEndAt: Long? = null,
    val finalAt: Long? = null,
) {
    companion object {
        fun of(seq: Int, startMs: Long, endMs: Long, text: String, final: Boolean, speechEndAt: Long? = null, finalAt: Long? = null) =
            MeetingSegment(seq, "them", startMs, maxOf(startMs, endMs), text.take(2000), final, speechEndAt, finalAt)
    }
}

/** Turns to segments: a partial keeps its seq until its final, then the next turn takes seq + 1. */
class SegmentSeq {
    var next = 0
        private set

    fun segment(t: SttTurn, offsetMs: Long, now: Long): MeetingSegment {
        val s = MeetingSegment.of(next, t.startMs + offsetMs, t.endMs + offsetMs, t.text, t.final, if (t.final) now else null, if (t.final) now else null)
        if (t.final) next += 1
        return s
    }

    /** Reopened on a meeting that has text: go on after its last "them" final, as the hub ignores a stored final's seq. */
    fun resume(stored: List<Segment>) {
        val last = stored.filter { it.final && it.channel == "them" }.maxOfOrNull { it.seq } ?: return
        next = maxOf(next, last + 1)
    }
}

/**
 * The waiting segments (desktop upload.rs Outbox): a newer view of a seq replaces the waiting
 * partial; past 256 the oldest partial goes first, then the oldest final.
 */
class SegmentOutbox {
    private val list = ArrayList<MeetingSegment>()
    val items: List<MeetingSegment> get() = list.toList()
    var dropped = 0
        private set

    @Synchronized
    fun push(s: MeetingSegment) {
        list.removeAll { !it.final && it.channel == s.channel && it.seq == s.seq }
        list += s
        while (list.size > CAPACITY) {
            val i = list.indexOfFirst { !it.final }
            list.removeAt(if (i >= 0) i else 0)
            dropped += 1
        }
    }

    /** 1 to 32 segments under 48 KB, off the front. */
    @Synchronized
    fun take(): List<MeetingSegment> {
        val out = ArrayList<MeetingSegment>()
        var bytes = 0
        while (list.isNotEmpty()) {
            val size = list[0].text.toByteArray().size * 2 + 120
            if (out.size == 32 || (out.isNotEmpty() && bytes + size > 48 * 1024)) break
            bytes += size
            out += list.removeAt(0)
        }
        return out
    }

    /** Post every waiting segment, batch by batch; a failed post puts its batch back and throws, so nothing is lost. */
    suspend fun drain(post: suspend (List<MeetingSegment>) -> Unit) {
        while (true) {
            val batch = take()
            if (batch.isEmpty()) return
            try {
                post(batch)
            } catch (e: Throwable) {
                putBack(batch)
                throw e
            }
        }
    }

    /** A failed post puts its batch back in front. */
    @Synchronized
    fun putBack(batch: List<MeetingSegment>) {
        for (s in batch.asReversed()) if (list.none { it.seq == s.seq && it.channel == s.channel }) list.add(0, s)
    }

    companion object {
        const val CAPACITY = 256
    }
}

/**
 * Which start or reconnect is current. Stop, pause and end move it on, so a token or arm
 * that answers after them sees it is stale and never opens the mic.
 */
class ListenEpoch {
    private var n = 0L

    fun next(): Long = ++n

    fun isCurrent(e: Long) = e == n
}

object ListenWords {
    /** A meeting past listening (ended elsewhere, or failed): the mic must close. */
    fun over(status: String) = status == "ending" || status == "ended" || status == "failed"

    /** Whether this device can start or join listening: another app holds a live meeting. */
    fun canListen(m: Meeting, holder: String?, me: String): Boolean = when (m.status) {
        "scheduled", "preparing", "ready" -> true
        "live", "paused" -> holder == null || holder == me
        else -> false
    }

    /** What a failed stt-token means: 409 is Local (no provider key), else the hub's words. */
    fun tokenLocal(e: Throwable) = (e as? ConclaveApiException)?.status == 409

    /** A segment post that means stop: the meeting ended (409) or was deleted (404). */
    fun stops(e: Throwable) = (e as? ConclaveApiException)?.status in setOf(404, 409, 410)
}
