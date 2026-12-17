package dev.conclave.client

import dev.conclave.client.model.Meeting
import dev.conclave.client.model.Session
import dev.conclave.client.model.MeetingFolder
import dev.conclave.client.model.MeetingFolders
import dev.conclave.client.model.MeetingInput
import dev.conclave.client.model.MeetingList
import dev.conclave.client.model.MeetingNotes
import dev.conclave.client.model.MeetingCalendar
import dev.conclave.client.model.MeetingCalendarEvent
import dev.conclave.client.model.MeetingTranscript
import dev.conclave.client.model.SttTestResult
import dev.conclave.client.logic.MeetingSegment
import dev.conclave.client.logic.SttToken
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.putJsonArray
import dev.conclave.client.model.PrepView
import dev.conclave.client.model.SteeringPreset
import dev.conclave.client.model.SteeringPresets
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Meetings and their prep (docs/design/MEETING-MODE.md 11.6), the routes of
// packages/server/src/routes-meetings.ts. Listen on this device posts "them"
// segments (logic/MeetingListen.kt); the rest reads and steers.

/** [view]: upcoming, now, past or all. [before] pages Past. A 0.4.51 hub ignores both and answers every meeting. */
suspend fun ConclaveClient.meetings(view: String? = null, limit: Int? = null, before: Long? = null): List<Meeting> =
    get(p("api", "meetings"), MeetingList.serializer(), mapOf("view" to view, "limit" to limit, "before" to before)).meetings

/** One meeting; the detail's transcript and answers are left out of [Meeting]. */
suspend fun ConclaveClient.meeting(id: String): Meeting = get(p("api", "meetings", id), Meeting.serializer())

/** 201: scheduled with a [MeetingInput.scheduledAt], else preparing now. */
suspend fun ConclaveClient.createMeeting(input: MeetingInput): Meeting =
    send("POST", p("api", "meetings"), MeetingInput.serializer(), input, Meeting.serializer())

/** 409 when the schedule moves after it started. */
suspend fun ConclaveClient.updateMeeting(id: String, patch: MeetingInput): Meeting =
    send("PATCH", p("api", "meetings", id), MeetingInput.serializer(), patch, Meeting.serializer())

suspend fun ConclaveClient.deleteMeeting(id: String) = sendUnit("DELETE", p("api", "meetings", id))

/** The detail's final transcript lines and answers (the same GET as [meeting]). */
suspend fun ConclaveClient.meetingTranscript(id: String): MeetingTranscript = get(p("api", "meetings", id), MeetingTranscript.serializer())

/** [meeting] and [meetingTranscript] from one GET: the live view reads both every few seconds. */
suspend fun ConclaveClient.meetingDetail(id: String): Pair<Meeting, MeetingTranscript> {
    val body = get(p("api", "meetings", id), JsonElement.serializer())
    return json.decodeFromJsonElement(Meeting.serializer(), body) to json.decodeFromJsonElement(MeetingTranscript.serializer(), body)
}

/** An ended meeting's notes; 404 before wrap-up. */
suspend fun ConclaveClient.meetingNotes(id: String): MeetingNotes = get(p("api", "meetings", id, "notes"), MeetingNotes.serializer())

/** "Start now" on a scheduled meeting: ready for the desktop app to listen (11.5). */
suspend fun ConclaveClient.armMeeting(id: String): Meeting = sendJson("POST", p("api", "meetings", id, "arm"), null, Meeting.serializer())

/** "End meeting": listening stops and the hub writes the notes. */
suspend fun ConclaveClient.endMeeting(id: String): Meeting = sendJson("POST", p("api", "meetings", id, "end"), null, Meeting.serializer())

/** The calendar's events from [from] to [to]: the moved-event prompt finds the linked one here. */
suspend fun ConclaveClient.meetingCalendar(from: Long, to: Long): List<MeetingCalendarEvent> =
    get(p("api", "meetings", "calendar"), MeetingCalendar.serializer(), mapOf("from" to from, "to" to to)).events

/** "Also include chats": the whole ticked list each time. */
suspend fun ConclaveClient.prepExtra(id: String, sessionIds: List<String>) =
    sendUnit("PUT", p("api", "meetings", id, "prep", "extra"), buildJsonObject { putJsonArray("sessionIds") { sessionIds.forEach { add(it) } } })

/** Settings, Meetings "Test": the hub tries the saved key ([provider] deepgram or assemblyai). */
suspend fun ConclaveClient.sttTest(provider: String): SttTestResult =
    sendJson("POST", p("api", "meetings", "stt-test"), buildJsonObject { put("provider", provider) }, SttTestResult.serializer())

/** A hub secret of [kind] ("values" for stt.deepgram): saved, or removed with null. */
suspend fun ConclaveClient.setSecret(kind: String, key: String, value: String?) =
    sendUnit("PUT", p("api", "secrets"), buildJsonObject {
        put("kind", kind)
        put("key", key)
        put("value", value?.let(::JsonPrimitive) ?: JsonNull)
    })

/** "Save to memory": the notes as one memory; the meeting comes back with its memoryId. 409 before wrap-up. */
suspend fun ConclaveClient.saveMeetingToMemory(id: String): Meeting = sendJson("POST", p("api", "meetings", id, "memory"), null, Meeting.serializer())

/** "Open in chat": a new chat ([to] chat) or Code session ([to] code), or with [sessionId] a message in that chat, holding the meeting's prep, notes and transcript. */
suspend fun ConclaveClient.meetingToChat(id: String, to: String = "chat", sessionId: String? = null): Session =
    sendJson("POST", p("api", "meetings", id, "chat"), buildJsonObject { if (sessionId != null) put("sessionId", sessionId) else put("to", to) }, Session.serializer())

/** The account's known device and folder pairs, newest first. */
suspend fun ConclaveClient.meetingFolders(q: String? = null): List<MeetingFolder> =
    get(p("api", "meetings", "folders"), MeetingFolders.serializer(), mapOf("q" to q)).folders

/** The steering presets, the same text as the web's. */
suspend fun ConclaveClient.steeringPresets(): List<SteeringPreset> = get(p("api", "meetings", "presets"), SteeringPresets.serializer()).presets

suspend fun ConclaveClient.meetingPrep(id: String): PrepView = get(p("api", "meetings", id, "prep"), PrepView.serializer())

/** Prepare, or Prepare again; [approve] answers the 500k-token pause. 409 while it runs. */
suspend fun ConclaveClient.startPrep(id: String, approve: Boolean = false) =
    sendUnit("POST", p("api", "meetings", id, "prep"), if (approve) buildJsonObject { put("approve", true) } else null)

/** Stops the calls running; the chats read so far stay read. */
suspend fun ConclaveClient.cancelPrep(id: String) = sendUnit("POST", p("api", "meetings", id, "prep", "cancel"))

/** The owner's version of the prep, at most 60,000 characters. */
suspend fun ConclaveClient.savePrep(id: String, markdown: String): PrepView =
    sendJson("PUT", p("api", "meetings", id, "prep"), buildJsonObject { put("markdown", markdown) }, PrepView.serializer())

/** POST stt-token for Listen on this device; 409 means Local (speech to text on this device). */
suspend fun ConclaveClient.sttToken(id: String): SttToken = sendJson("POST", p("api", "meetings", id, "stt-token"), null, SttToken.serializer())

/** The first batch binds this device and moves a ready meeting to live. */
suspend fun ConclaveClient.postSegments(id: String, clientId: String, t0: Long, segments: List<MeetingSegment>) =
    sendUnit("POST", p("api", "meetings", id, "segments"), buildJsonObject {
        put("clientId", clientId)
        put("t0", t0)
        put("segments", json.encodeToJsonElement(ListSerializer(MeetingSegment.serializer()), segments))
        put("sentAt", System.currentTimeMillis())
    })

/** Answer now, on what was said last (or a typed [question]). */
suspend fun ConclaveClient.answerNow(id: String, question: String? = null) =
    sendUnit("POST", p("api", "meetings", id, "answer"), buildJsonObject {
        put("reason", "button")
        question?.trim()?.takeIf { it.isNotEmpty() }?.let { put("question", it) }
    })

suspend fun ConclaveClient.cancelAnswer(id: String, answerId: String) = sendUnit("POST", p("api", "meetings", id, "answers", answerId, "cancel"))

/** [status] live or paused. */
suspend fun ConclaveClient.setMeetingStatus(id: String, status: String) =
    sendUnit("PATCH", p("api", "meetings", id), buildJsonObject { put("status", status) })

/** Back to the generated draft: the owner's edits go. */
suspend fun ConclaveClient.revertPrep(id: String) = sendUnit("DELETE", p("api", "meetings", id, "prep", "edit"))
