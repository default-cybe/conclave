package dev.conclave.app.ui.meetings

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.errorText
import dev.conclave.client.armMeeting
import dev.conclave.client.endMeeting
import dev.conclave.client.meetingTranscript
import dev.conclave.client.logic.ListenEpoch
import dev.conclave.client.logic.ListenWords
import dev.conclave.client.logic.SegmentOutbox
import dev.conclave.client.logic.SegmentSeq
import dev.conclave.client.logic.SttError
import dev.conclave.client.logic.SttMapper
import dev.conclave.client.logic.SttToken
import dev.conclave.client.logic.SttTurn
import dev.conclave.client.model.Meeting
import dev.conclave.client.postSegments
import dev.conclave.client.setMeetingStatus
import dev.conclave.client.sttToken
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString

/**
 * Listening on this device (a port of iPad MeetingListen.swift; desktop meeting/mod.rs, upload.rs):
 * the mic to the provider's socket with the hub's token, or Android's recognizer when the hub says
 * Local; turns become "them" segments posted every 250 ms. The first post moves a ready meeting to live.
 * Everything but the audio read runs on the main thread, so the mapper and outbox need no lock.
 */
class MeetingListener(
    private val hub: HubRepository,
    private val meetingId: String,
    private val context: Context,
    private val scope: CoroutineScope,
) {
    enum class Phase { IDLE, STARTING, LISTENING, PAUSED }

    val phase = MutableStateFlow(Phase.IDLE)
    val caption = MutableStateFlow("")
    val error = MutableStateFlow<String?>(null)

    /** Android's recognizer on this device (the hub chose Local). */
    val onDevice = MutableStateFlow(false)

    private val http = OkHttpClient()
    private var socket: WebSocket? = null
    private var token: SttToken? = null
    private var mapper: SttMapper? = null
    private val seq = SegmentSeq()
    private val outbox = SegmentOutbox()
    private val epoch = ListenEpoch()
    private var t0 = 0L
    private var offset = 0L
    private var uploader: Job? = null
    private var audio: Job? = null
    private var keeper: Job? = null
    private var recognizer: SpeechRecognizer? = null
    private var turnStart: Long? = null
    private var failures = 0

    private fun now() = System.currentTimeMillis()

    /** Start or resume listening: arm a scheduled meeting first, then the mic. Nothing records before this tap. */
    suspend fun start(m: Meeting) {
        if (phase.value != Phase.IDLE && phase.value != Phase.PAUSED) return
        val resuming = phase.value == Phase.PAUSED || m.status == "paused"
        error.value = null
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return fail("Turn on Microphone for Conclave in the Settings app.")
        }
        phase.value = Phase.STARTING
        val e = epoch.next()
        try {
            if (m.status == "scheduled" || m.status == "preparing") hub.api { it.armMeeting(meetingId) }
            if (resuming) hub.api { it.setMeetingStatus(meetingId, "live") }
            // a reopened meeting goes on after its stored finals: the hub drops a final whose seq it has
            if (m.status == "live" || m.status == "paused") seq.resume(hub.api { it.meetingTranscript(meetingId) }.segments)
            if (!epoch.isCurrent(e)) return
            if (t0 == 0L) t0 = now()
            openStream(e)
        } catch (x: CancellationException) {
            throw x
        } catch (x: Exception) {
            if (!epoch.isCurrent(e)) return
            return fail(words(x))
        }
        if (!epoch.isCurrent(e)) return
        phase.value = Phase.LISTENING
        if (uploader == null) uploader = scope.launch { uploadLoop() }
    }

    /** The provider's socket, or the on-device recognizer when the hub says Local (409). */
    private suspend fun openStream(e: Long) {
        offset = now() - t0
        val t = try {
            hub.api { it.sttToken(meetingId) }
        } catch (x: CancellationException) {
            throw x
        } catch (x: Exception) {
            if (!epoch.isCurrent(e)) return
            if (ListenWords.tokenLocal(x)) return startOnDevice()
            throw x
        }
        // stopped, paused or ended while the token was on its way: the mic stays closed
        if (!epoch.isCurrent(e)) return
        val req = t.request() ?: throw SttError("The speech to text address is not a websocket.")
        onDevice.value = false
        token = t
        mapper = SttMapper(t.provider, t.url)
        val ws = http.newWebSocket(req, Reader())
        socket = ws
        startAudio(ws)
        keeper?.cancel()
        keeper = t.keepAlive?.let { k ->
            scope.launch {
                while (isActive && socket === ws) {
                    delay(5_000)
                    ws.send(k)
                }
            }
        }
    }

    /** 16 kHz mono s16le from the mic straight to the socket, off the main thread. */
    @SuppressLint("MissingPermission") // checked in start
    private fun startAudio(ws: WebSocket) {
        audio?.cancel()
        audio = scope.launch(Dispatchers.IO) {
            val min = AudioRecord.getMinBufferSize(16_000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (min <= 0) return@launch withContext(Dispatchers.Main) { fail("No microphone is available now.") }
            val rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16_000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, 6_400))
            if (rec.state != AudioRecord.STATE_INITIALIZED) {
                rec.release()
                return@launch withContext(Dispatchers.Main) { fail("No microphone is available now.") }
            }
            // 100 ms frames, as the desktop's framer sends
            val buf = ByteArray(3_200)
            try {
                rec.startRecording()
                while (isActive) {
                    val n = rec.read(buf, 0, buf.size)
                    // the socket is closing or gone: reconnect (or stop) rather than read the mic into nothing
                    if (n > 0 && !ws.send(buf.toByteString(0, n))) {
                        scope.launch(Dispatchers.Main) { dropped(ws, SttError("The speech to text connection closed.")) }
                        break
                    }
                }
            } finally {
                runCatching { rec.stop() }
                rec.release()
            }
        }
    }

    /** Local means the audio stays on the phone: only the on-device recognizer, never the default one, which may use a server. */
    private fun startOnDevice() {
        val r = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else null
        r ?: throw SttError("Speech to text on this device needs Android 12 or later with on-device recognition. Add a Deepgram or AssemblyAI key in Settings, Meetings.")
        onDevice.value = true
        recognizer = r.also { it.setRecognitionListener(OnDevice()) }
        nextTurn()
    }

    /** One recognizer turn: its final (or its own silence limit) ends it and the next starts. */
    private fun nextTurn() {
        val r = recognizer ?: return
        if (phase.value == Phase.IDLE || phase.value == Phase.PAUSED) return
        turnStart = null
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        }
        r.startListening(intent)
    }

    private fun heardOnDevice(text: String, final: Boolean) {
        if ((phase.value != Phase.LISTENING && phase.value != Phase.STARTING) || !onDevice.value) return
        val at = now() - t0
        if (text.isNotEmpty()) {
            val start = turnStart ?: at
            turnStart = start
            take(SttTurn(text, final, start, at), 0)
        }
        if (final) nextTurn()
    }

    private inner class OnDevice : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
        override fun onPartialResults(b: Bundle?) = heardOnDevice(best(b), false)
        override fun onResults(b: Bundle?) = heardOnDevice(best(b), true)

        override fun onError(code: Int) {
            when (code) {
                // silence: the next turn listens again
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> nextTurn()
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> fail("Turn on Microphone for Conclave in the Settings app.")
                // no on-device model for this language: retrying never helps
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> fail("This device has no on-device speech model for its language.")
                else -> scope.launch {
                    delay(500)
                    nextTurn()
                }
            }
        }

        private fun best(b: Bundle?) = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().trim()
    }

    /** The provider's messages, back on the main thread. */
    private inner class Reader : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) {
            scope.launch(Dispatchers.Main) {
                if (socket !== webSocket) return@launch
                try {
                    mapper?.on(text)?.let { take(it, offset) }
                    failures = 0
                } catch (e: SttError) {
                    dropped(webSocket, e)
                }
            }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            scope.launch(Dispatchers.Main) { dropped(webSocket, t) }
        }

        // our own close clears [socket] first, so any close of the active socket is the provider's, even a normal one
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            scope.launch(Dispatchers.Main) { dropped(webSocket, SttError(reason.ifBlank { "closed ($code)" })) }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            scope.launch(Dispatchers.Main) { dropped(webSocket, SttError(reason.ifBlank { "closed ($code)" })) }
        }
    }

    /** A dropped socket opens again with a new token; three in a row stop listening. */
    private suspend fun dropped(ws: WebSocket, e: Throwable) {
        if (socket !== ws || phase.value != Phase.LISTENING) return
        socket = null
        audio?.cancel()
        ws.cancel()
        failures += 1
        if (failures >= 3) return fail("Speech to text stopped. " + words(e))
        val again = epoch.next()
        delay(1_000)
        if (!epoch.isCurrent(again) || phase.value != Phase.LISTENING) return
        try {
            openStream(again)
        } catch (e: CancellationException) {
            throw e
        } catch (x: Exception) {
            fail(words(x))
        }
    }

    private fun take(t: SttTurn, offset: Long) {
        caption.value = t.text
        outbox.push(seq.segment(t, offset, now()))
    }

    private suspend fun uploadLoop() {
        var wait = 250L
        while (scope.isActive) {
            delay(wait)
            val batch = outbox.take()
            if (batch.isEmpty()) continue
            try {
                hub.api { it.postSegments(meetingId, clientId(context), t0, batch) }
                wait = 250
            } catch (e: CancellationException) {
                outbox.putBack(batch)
                throw e
            } catch (e: Exception) {
                // ended, deleted, or another app holds it: stop
                if (ListenWords.stops(e)) return fail(words(e))
                outbox.putBack(batch)
                wait = minOf(8_000, wait * 2)
            }
        }
    }

    suspend fun pause() {
        // backgrounded while starting: the late answer never opens the mic
        if (phase.value == Phase.STARTING) {
            stopAudio()
            phase.value = Phase.IDLE
            return
        }
        if (phase.value != Phase.LISTENING) return
        stopAudio()
        phase.value = Phase.PAUSED
        try {
            hub.api { it.setMeetingStatus(meetingId, "paused") }
        } catch (e: Exception) {
            error.value = words(e)
        }
    }

    /**
     * End the meeting: every waiting segment goes up first, then the hub writes the notes. A failed
     * post keeps the text and the meeting running, so End again sends it.
     */
    suspend fun end(): Meeting? {
        stopAudio()
        // the uploader puts its in-flight batch back when cancelled
        uploader?.cancelAndJoin()
        uploader = null
        try {
            outbox.drain { b -> hub.api { it.postSegments(meetingId, clientId(context), t0, b) } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // ended or deleted elsewhere: nothing more can go up
            if (!ListenWords.stops(e)) {
                closeAll()
                error.value = "The last words did not reach the hub: " + words(e) + " Tap End meeting again."
                return null
            }
        }
        closeAll()
        return try {
            hub.api { it.endMeeting(meetingId) }
        } catch (e: Exception) {
            error.value = words(e)
            null
        }
    }

    private fun stopAudio() {
        epoch.next()
        audio?.cancel()
        audio = null
        keeper?.cancel()
        keeper = null
        socket?.let { s ->
            token?.closeMessage?.let(s::send)
            s.close(1000, null)
        }
        socket = null
        recognizer?.destroy()
        recognizer = null
    }

    /** Leaving the page stops the mic: it never runs hidden. */
    fun closeAll() {
        stopAudio()
        uploader?.cancel()
        uploader = null
        phase.value = Phase.IDLE
    }

    private fun fail(why: String) {
        closeAll()
        error.value = why
    }

    companion object {
        /** Stable per install: the hub binds the meeting to the first app that posts. */
        fun clientId(context: Context): String {
            val prefs = context.getSharedPreferences("meeting", Context.MODE_PRIVATE)
            prefs.getString("client", null)?.let { return it }
            val id = "android-" + UUID.randomUUID().toString().replace("-", "").take(12)
            prefs.edit().putString("client", id).apply()
            return id
        }

        private fun words(e: Throwable) = (e as? SttError)?.message ?: errorText(e)
    }
}
